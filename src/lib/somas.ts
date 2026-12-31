import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import type { FonteSoma } from '@/components/entidades/editor-calculo';
import { type Banco, caminhoCampo, ErroIntegridade } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import type { Calculo } from '@/lib/schemas/calculos';
import { ehNumerico, LISTA_TIPO_NUMERICO, type TipoCampo } from '@/lib/schemas/entidades';
import { fechaCirculo, type ParFluxo } from '@/lib/schemas/fluxos';

/**
 * Somas entre entidades: a coluna "Total pago", em Devendo, soma o "Valor" dos pagamentos que apontam
 * para cada dívida. O total é sempre refeito a partir dos registros somados, nunca acrescentado ao
 * anterior: um engano não se acumula.
 *
 * Quem regrava os totais, e quando, é `src/lib/fluxos.ts`.
 */
export type Soma = {
  /** Entidade somada (Pagamento), o objeto dela que aponta para o destino e a coluna que entra na conta. */
  origemId: bigint;
  campoId: bigint;
  campo: string;
  valor: string;
  /** Entidade e coluna onde o total fica (Devendo, "Total pago"). */
  destinoId: bigint;
  destinoNome: string;
  chave: string;
  nome: string;
};

/** Somas alimentadas pelos registros de uma entidade (`origemId`), guardadas nela (`destinoId`) ou nas entidades de alguém (`donoId`). */
export async function listarSoma(db: Banco, { origemId, destinoId, donoId }: { origemId?: bigint; destinoId?: bigint; donoId?: bigint } = {}): Promise<Soma[]> {
  const lista_linha = await db.$queryRaw<Soma[]>`
    SELECT objeto.Entidade_id AS origemId, objeto.id AS campoId, objeto.chave AS campo, JSON_VALUE(total.configuracao, '$.calculo.valor') AS valor,
      total.Entidade_id AS destinoId, destino.nome AS destinoNome, total.chave, total.nome
    FROM campo_entidade objeto
    JOIN campo_entidade total ON total.Entidade_id = objeto.Entidade_destino_id AND JSON_VALUE(total.configuracao, '$.calculo.campo') = objeto.chave
    JOIN entidade destino ON destino.id = total.Entidade_id
    WHERE objeto.excluido_em IS NULL AND total.excluido_em IS NULL
      ${origemId ? Prisma.sql`AND objeto.Entidade_id = ${origemId}` : Prisma.empty}
      ${destinoId ? Prisma.sql`AND total.Entidade_id = ${destinoId}` : Prisma.empty}
      ${donoId ? Prisma.sql`AND destino.Espaco_trabalho_id IN (SELECT id FROM espaco_trabalho WHERE Usuario_criador_id = ${donoId})` : Prisma.empty}
    ORDER BY total.Entidade_id, total.id`;

  return lista_linha.map((linha) => ({ ...linha, origemId: BigInt(linha.origemId), campoId: BigInt(linha.campoId), destinoId: BigInt(linha.destinoId) }));
}

export const paraPar = ({ origemId, destinoId }: Pick<Soma, 'origemId' | 'destinoId'>): ParFluxo => ({
  origem: origemId.toString(),
  destino: destinoId.toString(),
});

/** Total de cada soma em cada registro, pela chave da coluna. Quem não tem o que somar fica com 0. */
export async function somarRegistro(db: Banco, lista_soma: Soma[], lista_id: bigint[]): Promise<Map<bigint, Record<string, number>>> {
  const totalPorRegistro = new Map(lista_id.map((id) => [id, Object.fromEntries(lista_soma.map((soma) => [soma.chave, 0]))]));

  if (!lista_id.length) return totalPorRegistro;

  for (const { chave, campoId, valor } of lista_soma) {
    // Em DECIMAL, e lido como texto: 0,1 + 0,2 dá 0,3, igual ao número que alguém digita.
    const lista_linha = await db.$queryRaw<{ id: bigint; total: string | null }[]>`
      SELECT vinculo.Registro_destino_id AS id, CAST(SUM(CAST(JSON_VALUE(somado.dados, ${caminhoCampo(valor)}) AS DECIMAL(40, 12))) AS CHAR) AS total
      FROM registro_relacionamento vinculo
      JOIN registro somado ON somado.id = vinculo.Registro_origem_id
      WHERE vinculo.Campo_entidade_id = ${campoId} AND vinculo.Registro_destino_id IN (${Prisma.join(lista_id)})
      GROUP BY vinculo.Registro_destino_id`;

    for (const { id, total } of lista_linha) totalPorRegistro.get(BigInt(id))![chave] = Number(total);
  }

  return totalPorRegistro;
}

const doDono = (donoId: bigint) => ({ entidade: { espaco_trabalho: { Usuario_criador_id: donoId } } });

/** O que uma coluna desta entidade pode somar: os objetos de outras entidades do dono que apontam para ela, com as colunas numéricas de lá. */
export async function listarFonteSoma(entidadeId: bigint, donoId: bigint): Promise<FonteSoma[]> {
  const lista_objeto = await prisma.campo_entidade.findMany({
    where: { Entidade_destino_id: entidadeId, Entidade_id: { not: entidadeId }, tipo: 'relacionamento', excluido_em: null, ...doDono(donoId) },
    orderBy: [{ entidade: { nome: 'asc' } }, { ordem: 'asc' }, { id: 'asc' }],
    select: {
      chave: true,
      nome: true,
      entidade: {
        select: {
          nome: true,
          espaco_trabalho: { select: { nome: true } },
          lista_campo: {
            where: { excluido_em: null, tipo: { in: LISTA_TIPO_NUMERICO } },
            orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
            select: { chave: true, nome: true },
          },
        },
      },
    },
  });

  return lista_objeto.map(({ chave, nome, entidade }) => ({
    campo: chave,
    nome: `${entidade.nome} › ${nome} (${entidade.espaco_trabalho.nome})`,
    entidade: entidade.nome,
    lista_valor: entidade.lista_campo,
  }));
}

/** Entidades somadas por estes cálculos. Quem os salva precisa travá-las antes, em modo exclusivo: um pagamento em andamento ficaria fora do total. */
export async function listarEntidadeSomada(db: Banco, donoId: bigint, lista_calculo: (Calculo | null)[]): Promise<bigint[]> {
  const lista_chave = lista_calculo.flatMap((calculo) => (calculo?.tipo === 'soma' ? [calculo.campo] : []));

  if (!lista_chave.length) return [];

  const lista_campo = await db.campo_entidade.findMany({
    where: { chave: { in: lista_chave }, ...doDono(donoId) },
    orderBy: { Entidade_id: 'asc' },
    select: { Entidade_id: true },
  });

  return [...new Set(lista_campo.map((campo) => campo.Entidade_id))];
}

/**
 * Confere as somas que uma entidade vai ter com as colunas atuais das entidades somadas, todas do
 * mesmo dono.
 *
 * @throws ErroIntegridade se uma coluna escolhida não serve mais, ou se a soma fecharia um círculo.
 */
export async function conferirSoma(db: Banco, entidadeId: bigint, donoId: bigint, lista_campo: { nome: string; calculo: Calculo | null }[]) {
  const lista_soma = lista_campo.flatMap(({ nome, calculo }) => (calculo?.tipo === 'soma' ? [{ nome, ...calculo }] : []));

  if (!lista_soma.length) return;

  const lista_coluna = await db.campo_entidade.findMany({
    where: { chave: { in: lista_soma.flatMap(({ campo, valor }) => [campo, valor]) }, excluido_em: null, ...doDono(donoId) },
    select: { chave: true, tipo: true, Entidade_id: true, Entidade_destino_id: true },
  });
  const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));
  const lista_fluxo = await db.fluxo.findMany({ select: { Entidade_origem_id: true, Entidade_destino_id: true } });
  const lista_par = [
    ...lista_fluxo.map((fluxo) => paraPar({ origemId: fluxo.Entidade_origem_id, destinoId: fluxo.Entidade_destino_id })),
    ...(await listarSoma(db)).map(paraPar),
  ];

  for (const { nome, campo, valor } of lista_soma) {
    const objeto = colunaPorChave.get(campo);
    const somada = colunaPorChave.get(valor);

    if (
      objeto?.tipo !== 'relacionamento' ||
      objeto.Entidade_destino_id !== entidadeId ||
      objeto.Entidade_id === entidadeId ||
      somada?.Entidade_id !== objeto.Entidade_id ||
      !ehNumerico(somada.tipo as TipoCampo)
    )
      throw new ErroIntegridade(`Escolha de novo o que a coluna "${nome}" soma: a entidade ou a coluna escolhida mudou.`);

    if (fechaCirculo(lista_par, paraPar({ origemId: objeto.Entidade_id, destinoId: entidadeId })))
      throw new ErroIntegridade(
        `A coluna "${nome}" não pode somar esta entidade: um fluxo ou outra soma já leva mudanças daqui para lá, e uma levaria à outra sem fim.`
      );
  }
}
