import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import { formatarValor } from '@/lib/formatos';
import { ErroIntegridade } from '@/lib/integridade';
import { lerDados } from '@/lib/registros';
import { ehNumerico, lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { createHash } from 'node:crypto';

/**
 * Índices dos valores dos registros (`registros_indices`), para os campos marcados como
 * `unico` ou `indexado`. A tabela é derivada de `registros.dados`: toda gravação de registro
 * chama {@link indexarRegistro} e toda mudança desses flags chama {@link refazerIndices}, sempre
 * na mesma transação. Campos ocultos não têm índice.
 */

export type CampoIndexavel = { id: bigint; chave: string; nome: string; tipo: TipoCampo; unico: boolean; indexado: boolean; configuracao?: string | null };

/** O campo tem linhas em `registros_indices`? Os únicos sempre têm. */
export const temIndice = (campo: Pick<CampoIndexavel, 'unico' | 'indexado'>) => campo.unico || campo.indexado;

/** Registros (alias `r`) achados pelo índice do campo. A condição usa as colunas de `registros_indices` (alias `i`). */
export const peloIndice = (campoId: bigint, condicao: Prisma.Sql) =>
  Prisma.sql`r.id IN (SELECT i.Registro_id FROM registros_indices i WHERE i.Campo_entidade_id = ${campoId} AND ${condicao})`;

/**
 * Identidade do valor em campos únicos. Maiúsculas e espaços a mais não diferenciam ("ANA@x.com" =
 * "ana@x.com"); acentos diferenciam, porque mudam a palavra ("maca" e "maçã").
 */
function chaveUnica(valor: string | number) {
  const normalizado = typeof valor === 'number' ? String(valor) : valor.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

  return createHash('sha256').update(normalizado).digest('hex');
}

/** Linhas de índice de um registro: uma por campo indexado com valor. */
function linhasDoRegistro(registroId: bigint, campos: CampoIndexavel[], dados: Record<string, unknown>) {
  return campos.filter(temIndice).flatMap((campo): Prisma.registros_indicesCreateManyInput[] => {
    const valor = dados[campo.chave];
    const numerico = ehNumerico(campo.tipo);

    if (numerico ? typeof valor !== 'number' : typeof valor !== 'string' || !valor) return [];

    return [
      {
        Campo_entidade_id: campo.id,
        Registro_id: registroId,
        valor_texto: numerico ? null : (valor as string),
        valor_numero: numerico ? (valor as number) : null,
        valor_unico: campo.unico ? chaveUnica(valor as string | number) : null,
      },
    ];
  });
}

/**
 * Atualiza os índices de um registro com os valores que acabaram de ser gravados.
 *
 * @returns Os campos únicos cujo valor já está em outro registro. Se houver algum, nada é
 * indexado e a transação deve ser desfeita. Se dois registros iguais forem salvos ao mesmo
 * tempo, a chave única do banco recusa o segundo (`violouUnicidade`).
 */
export async function indexarRegistro<C extends CampoIndexavel>(
  tx: Prisma.TransactionClient,
  registroId: bigint,
  campos: C[],
  dados: Record<string, unknown>
): Promise<C[]> {
  if (!campos.some(temIndice)) return [];

  const linhas = linhasDoRegistro(registroId, campos, dados);
  const unicas = linhas.filter((linha) => linha.valor_unico);
  const repetidas = unicas.length
    ? await tx.registros_indices.findMany({
        where: { Registro_id: { not: registroId }, OR: unicas.map(({ Campo_entidade_id, valor_unico }) => ({ Campo_entidade_id, valor_unico })) },
        select: { Campo_entidade_id: true },
      })
    : [];

  if (repetidas.length) {
    const ids = new Set(repetidas.map((linha) => linha.Campo_entidade_id));

    return campos.filter((campo) => ids.has(campo.id));
  }

  await tx.registros_indices.deleteMany({ where: { Registro_id: registroId } });
  if (linhas.length) await tx.registros_indices.createMany({ data: linhas });

  return [];
}

export async function apagarIndices(tx: Prisma.TransactionClient, camposIds: bigint[]) {
  if (camposIds.length) await tx.registros_indices.deleteMany({ where: { Campo_entidade_id: { in: camposIds } } });
}

/** Registros lidos (e linhas gravadas) por vez ao refazer os índices. */
const PEDACO = 5_000;

/** Valores repetidos citados na mensagem de erro. */
const MAXIMO_EXEMPLOS = 3;

/**
 * Refaz os índices dos campos cujos flags mudaram, com os valores já cadastrados. Precisa da
 * entidade travada em modo exclusivo: nenhum registro muda durante a leitura.
 *
 * @throws ErroIntegridade se um campo que passa a ser único tiver valores repetidos.
 */
export async function refazerIndices(tx: Prisma.TransactionClient, entidadeId: bigint, campos: CampoIndexavel[]) {
  await apagarIndices(
    tx,
    campos.map((campo) => campo.id)
  );

  const indexados = campos.filter(temIndice);

  if (!indexados.length) return;

  const vistos = new Map(indexados.filter((campo) => campo.unico).map((campo) => [campo.id, new Set<string>()]));
  /** Valores repetidos de cada campo: chave única → valor como a pessoa o vê. */
  const repetidos = new Map<bigint, Map<string, string>>();
  const campoPorId = new Map(indexados.map((campo) => [campo.id, campo]));

  for (let ultimo = BigInt(0); ;) {
    const registros = await tx.registros.findMany({
      where: { Entidade_id: entidadeId, id: { gt: ultimo } },
      orderBy: { id: 'asc' },
      take: PEDACO,
      select: { id: true, dados: true },
    });

    if (!registros.length) break;

    ultimo = registros[registros.length - 1].id;

    const linhas = registros.flatMap((registro) => linhasDoRegistro(registro.id, indexados, lerDados(registro.dados)));

    for (const linha of linhas) {
      if (!linha.valor_unico) continue;

      const campo = campoPorId.get(linha.Campo_entidade_id as bigint)!;
      const chaves = vistos.get(campo.id)!;

      if (chaves.has(linha.valor_unico)) {
        const doCampo = repetidos.get(campo.id) ?? new Map<string, string>();

        doCampo.set(linha.valor_unico, formatarValor(campo.tipo, linha.valor_numero ?? linha.valor_texto, lerFormato(campo.configuracao ?? null)));
        repetidos.set(campo.id, doCampo);
      } else chaves.add(linha.valor_unico);
    }

    // Já se sabe que a operação será recusada: continua só para contar os repetidos.
    if (!repetidos.size)
      for (let inicio = 0; inicio < linhas.length; inicio += PEDACO) await tx.registros_indices.createMany({ data: linhas.slice(inicio, inicio + PEDACO) });
  }

  const [primeiro] = repetidos;

  if (!primeiro) return;

  const [campoId, valores] = primeiro;
  const exemplos = [...valores.values()].slice(0, MAXIMO_EXEMPLOS).map((valor) => `"${valor.length > 40 ? `${valor.slice(0, 40)}…` : valor}"`);

  throw new ErroIntegridade(
    `O campo "${campoPorId.get(campoId)!.nome}" não pode ser único: ${valores.size === 1 ? 'um valor se repete' : `${valores.size} valores se repetem`} nos registros (${exemplos.join(', ')}${valores.size > exemplos.length ? '…' : ''}). Corrija e tente de novo.`
  );
}
