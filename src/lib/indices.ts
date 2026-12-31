import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import { formatarValor } from '@/lib/formatos';
import { emPedaco, ErroIntegridade } from '@/lib/integridade';
import { lerDados } from '@/lib/registros';
import { ehNumerico, lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { createHash } from 'node:crypto';

/**
 * Índices dos valores dos registros (`registro_indice`), para os campos marcados como
 * `unico` ou `indexado`. A tabela é derivada de `registro.dados`: toda gravação de registro
 * chama {@link indexarRegistro} e toda mudança desses flags chama {@link refazerIndice}, sempre
 * na mesma transação. Campos ocultos não têm índice.
 */

/** Registros lidos (e linhas gravadas) por vez. */
const PEDACO = 5_000;

export type CampoIndexavel = { id: bigint; chave: string; nome: string; tipo: TipoCampo; unico: boolean; indexado: boolean; configuracao?: string | null };

/** O campo tem linhas em `registro_indice`? Os únicos sempre têm. */
export const temIndice = (campo: Pick<CampoIndexavel, 'unico' | 'indexado'>) => campo.unico || campo.indexado;

/** Registros (alias `r`) achados pelo índice do campo. A condição usa as colunas de `registro_indice` (alias `i`). */
export const peloIndice = (campoId: bigint, condicao: Prisma.Sql) =>
  Prisma.sql`r.id IN (SELECT i.Registro_id FROM registro_indice i WHERE i.Campo_entidade_id = ${campoId} AND ${condicao})`;

/**
 * Identidade do valor em campos únicos. Maiúsculas e espaços a mais não diferenciam ("ANA@x.com" =
 * "ana@x.com"); acentos diferenciam, porque mudam a palavra ("maca" e "maçã").
 */
function chaveUnica(valor: string | number) {
  const normalizado = typeof valor === 'number' ? String(valor) : valor.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

  return createHash('sha256').update(normalizado).digest('hex');
}

/** Linhas de índice de um registro: uma por campo indexado com valor. */
function listarLinhaIndice(registroId: bigint, lista_campo: CampoIndexavel[], dados: Record<string, unknown>) {
  return lista_campo.filter(temIndice).flatMap((campo): Prisma.registro_indiceCreateManyInput[] => {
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
 *
 * @param novo Registro recém-criado: não há índice anterior a apagar. Procurar um travaria o fim
 * da tabela, e dois cadastros ao mesmo tempo ficariam esperando um pelo outro (deadlock).
 */
export async function indexarRegistro<C extends CampoIndexavel>(
  tx: Prisma.TransactionClient,
  registroId: bigint,
  lista_campo: C[],
  dados: Record<string, unknown>,
  novo = false
): Promise<C[]> {
  if (!lista_campo.some(temIndice)) return [];

  const lista_linha = listarLinhaIndice(registroId, lista_campo, dados);
  const lista_unica = lista_linha.filter((linha) => linha.valor_unico);
  const lista_repetida = lista_unica.length
    ? await tx.registro_indice.findMany({
        where: { Registro_id: { not: registroId }, OR: lista_unica.map(({ Campo_entidade_id, valor_unico }) => ({ Campo_entidade_id, valor_unico })) },
        select: { Campo_entidade_id: true },
      })
    : [];

  if (lista_repetida.length) {
    const lista_id = new Set(lista_repetida.map((linha) => linha.Campo_entidade_id));

    return lista_campo.filter((campo) => lista_id.has(campo.id));
  }

  if (!novo) await tx.registro_indice.deleteMany({ where: { Registro_id: registroId } });
  if (lista_linha.length) await tx.registro_indice.createMany({ data: lista_linha });

  return [];
}

async function gravarLinha(tx: Prisma.TransactionClient, lista_linha: Prisma.registro_indiceCreateManyInput[]) {
  for (const pedaco of emPedaco(lista_linha, PEDACO)) await tx.registro_indice.createMany({ data: pedaco });
}

/** Índices de registros que acabaram de ser criados por um fluxo. Ele não preenche campos únicos: não há repetidos a conferir. */
export async function indexarNovo(
  tx: Prisma.TransactionClient,
  lista_campo: CampoIndexavel[],
  lista_registro: { id: bigint; dados: Record<string, unknown> }[]
) {
  await gravarLinha(
    tx,
    lista_registro.flatMap((registro) => listarLinhaIndice(registro.id, lista_campo, registro.dados))
  );
}

/** Atualiza os índices das colunas calculadas nestes registros. Uma soma sempre tem valor, e por isso sempre tem o que apagar aqui. */
export async function reindexarCalculo(
  tx: Prisma.TransactionClient,
  lista_campo: (CampoIndexavel & { calculo: unknown })[],
  lista_registro: { id: bigint; dados: Record<string, unknown> }[]
) {
  const lista_indexado = lista_campo.filter((campo) => campo.calculo && temIndice(campo));

  if (!lista_indexado.length || !lista_registro.length) return;

  await tx.registro_indice.deleteMany({
    where: { Campo_entidade_id: { in: lista_indexado.map((campo) => campo.id) }, Registro_id: { in: lista_registro.map((registro) => registro.id) } },
  });
  await indexarNovo(tx, lista_indexado, lista_registro);
}

export async function apagarIndice(tx: Prisma.TransactionClient, lista_id_campo: bigint[]) {
  if (lista_id_campo.length) await tx.registro_indice.deleteMany({ where: { Campo_entidade_id: { in: lista_id_campo } } });
}

/** Valores repetidos citados na mensagem de erro. */
const MAXIMO_EXEMPLO = 3;

/**
 * Refaz os índices dos campos cujos flags mudaram, com os valores já cadastrados. Precisa da
 * entidade travada em modo exclusivo: nenhum registro muda durante a leitura.
 *
 * @throws ErroIntegridade se um campo que passa a ser único tiver valores repetidos.
 */
export async function refazerIndice(tx: Prisma.TransactionClient, entidadeId: bigint, lista_campo: CampoIndexavel[]) {
  await apagarIndice(
    tx,
    lista_campo.map((campo) => campo.id)
  );

  const lista_campo_indexado = lista_campo.filter(temIndice);

  if (!lista_campo_indexado.length) return;

  const vistoPorCampo = new Map(lista_campo_indexado.filter((campo) => campo.unico).map((campo) => [campo.id, new Set<string>()]));
  /** Valores repetidos de cada campo: chave única → valor como a pessoa o vê. */
  const repetidoPorCampo = new Map<bigint, Map<string, string>>();
  const campoPorId = new Map(lista_campo_indexado.map((campo) => [campo.id, campo]));

  for (let ultimo = BigInt(0); ;) {
    const lista_registro = await tx.registro.findMany({
      where: { Entidade_id: entidadeId, id: { gt: ultimo } },
      orderBy: { id: 'asc' },
      take: PEDACO,
      select: { id: true, dados: true },
    });

    if (!lista_registro.length) break;

    ultimo = lista_registro[lista_registro.length - 1].id;

    const lista_linha = lista_registro.flatMap((registro) => listarLinhaIndice(registro.id, lista_campo_indexado, lerDados(registro.dados)));

    for (const linha of lista_linha) {
      if (!linha.valor_unico) continue;

      const campo = campoPorId.get(linha.Campo_entidade_id as bigint)!;
      const lista_chave = vistoPorCampo.get(campo.id)!;

      if (lista_chave.has(linha.valor_unico)) {
        const valorRepetido = repetidoPorCampo.get(campo.id) ?? new Map<string, string>();

        valorRepetido.set(linha.valor_unico, formatarValor(campo.tipo, linha.valor_numero ?? linha.valor_texto, lerFormato(campo.configuracao ?? null)));
        repetidoPorCampo.set(campo.id, valorRepetido);
      } else lista_chave.add(linha.valor_unico);
    }

    // Já se sabe que a operação será recusada: continua só para contar os repetidos.
    if (!repetidoPorCampo.size) await gravarLinha(tx, lista_linha);
  }

  const [primeiro] = repetidoPorCampo;

  if (!primeiro) return;

  const [campoId, valorRepetido] = primeiro;
  const lista_exemplo = [...valorRepetido.values()].slice(0, MAXIMO_EXEMPLO).map((valor) => `"${valor.length > 40 ? `${valor.slice(0, 40)}…` : valor}"`);

  throw new ErroIntegridade(
    `O campo "${campoPorId.get(campoId)!.nome}" não pode ser único: ${valorRepetido.size === 1 ? 'um valor se repete' : `${valorRepetido.size} valores se repetem`} nos registros (${lista_exemplo.join(', ')}${valorRepetido.size > lista_exemplo.length ? '…' : ''}). Corrija e tente de novo.`
  );
}
