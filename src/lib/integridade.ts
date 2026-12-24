import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * Regras de integridade e concorrência:
 *
 * - **Travas por entidade.** Toda gravação de registro (e de layout de formulário) trava a
 *   linha da entidade em modo compartilhado; toda mudança de estrutura (editar ou excluir a
 *   entidade) trava em modo exclusivo. Assim, uma mudança de estrutura espera as gravações em
 *   andamento terminarem, e novas gravações esperam a estrutura mudar — nunca se misturam.
 * - **O banco é a última palavra.** As chaves estrangeiras de vínculos e de destino de
 *   relacionamento são RESTRICT: mesmo que uma verificação da aplicação perca uma corrida,
 *   o MariaDB recusa apagar o que ainda é referenciado (erro P2003).
 */

export type Banco = Prisma.TransactionClient | typeof prisma;

/** Erro de regra de negócio lançado dentro de uma transação: desfaz tudo e vira mensagem ao usuário. */
export class ErroIntegridade extends Error {}

/** Mensagem para quando as tentativas se esgotam por conflito com outra gravação simultânea. */
export const MENSAGEM_CONFLITO = 'Outra pessoa alterou estes dados ao mesmo tempo. Tente novamente.';

/**
 * Conflito de concorrência no MariaDB: a transação foi abortada e pode ser repetida.
 * 1020 = a linha mudou depois do início da transação (snapshot isolation, padrão desde o 11.8);
 * 1213 = deadlock; 1205 = tempo de espera por trava esgotado.
 */
export function conflitoDeConcorrencia(erro: unknown) {
  if (typeof erro !== 'object' || erro === null) return false;

  const { message, meta } = erro as { message?: unknown; meta?: { code?: unknown } };

  return ['1020', '1213', '1205'].includes(String(meta?.code)) || /Code: `(1020|1213|1205)`/.test(String(message));
}

/**
 * Executa uma transação interativa, repetindo-a (até 3 vezes) quando o banco a aborta por
 * conflito com outra gravação simultânea. Na repetição, as verificações enxergam o estado novo.
 */
export async function emTransacao<T>(
  operacao: (tx: Prisma.TransactionClient) => Promise<T>,
  { tentativas = 3, tempoLimite }: { tentativas?: number; /** ms; o padrão do Prisma é 5 s. */ tempoLimite?: number } = {}
): Promise<T> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(operacao, tempoLimite ? { timeout: tempoLimite } : undefined);
    } catch (erro) {
      if (tentativa >= tentativas || !conflitoDeConcorrencia(erro)) throw erro;
    }
  }
}

/** O banco recusou a operação por chave estrangeira (algo ainda é referenciado ou deixou de existir). */
export function violouChaveEstrangeira(erro: unknown) {
  return typeof erro === 'object' && erro !== null && 'code' in erro && erro.code === 'P2003';
}

/** O banco recusou a gravação por chave única (outro registro já tem o valor). */
export function violouUnicidade(erro: unknown) {
  return typeof erro === 'object' && erro !== null && 'code' in erro && erro.code === 'P2002';
}

/**
 * Trava a linha da entidade até o fim da transação.
 * `compartilhada` para gravar registros; `exclusiva` para mudar a estrutura.
 *
 * @returns `false` se a entidade não existir.
 */
export async function travarEntidade(tx: Prisma.TransactionClient, entidadeId: bigint, modo: 'compartilhada' | 'exclusiva') {
  const linhas =
    modo === 'exclusiva'
      ? await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM entidades WHERE id = ${entidadeId} FOR UPDATE`
      : await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM entidades WHERE id = ${entidadeId} LOCK IN SHARE MODE`;

  return linhas.length > 0;
}

type CampoVerificado = { id: bigint; chave: string; tipo: string };

/** Caminho JSON do valor de um campo em `registros.dados` (a chave é um UUID vindo do banco). Vai sempre como parâmetro da consulta. */
export const caminhoDoCampo = (chave: string) => `$."${chave}"`;

/**
 * Quantos registros têm valor em cada campo da entidade, pelo ID do campo — inclusive
 * campos ocultos. Campos simples: chave presente em `registros.dados`. Relacionamentos:
 * vínculos em `registros_relacionamentos`.
 *
 * Os campos simples são contados numa única passada pelos registros, com `JSON_EXISTS`
 * (bem mais barato que listar as chaves de cada registro com `JSON_KEYS`). Ainda percorre
 * todos os registros da entidade: use só onde a contagem é exibida. Para decidir se algo
 * pode mudar, use {@link camposComValores}.
 */
export async function valoresPorCampo(db: Banco, entidadeId: bigint): Promise<Map<bigint, number>> {
  const campos = await db.campos_entidade.findMany({ where: { Entidade_id: entidadeId }, select: { id: true, chave: true, tipo: true } });
  const simples = campos.filter((campo) => campo.tipo !== 'relacionamento');
  const relacionamentos = campos.filter((campo) => campo.tipo === 'relacionamento');

  const [somas, vinculos] = await Promise.all([
    simples.length
      ? db.$queryRaw<Record<string, unknown>[]>`
          SELECT ${Prisma.join(simples.map((campo, i) => Prisma.sql`SUM(JSON_EXISTS(dados, ${caminhoDoCampo(campo.chave)})) AS ${Prisma.raw(`c${i}`)}`))}
          FROM registros
          WHERE Entidade_id = ${entidadeId}`
      : [],
    relacionamentos.length
      ? db.registros_relacionamentos.groupBy({
          by: ['Campo_entidade_id'],
          where: { Campo_entidade_id: { in: relacionamentos.map((campo) => campo.id) } },
          _count: { _all: true },
        })
      : [],
  ]);

  const totais = new Map<bigint, number>(campos.map((campo) => [campo.id, 0]));

  // SUM volta como DECIMAL (ou NULL sem registros); String() cobre número, bigint e Decimal.
  simples.forEach((campo, i) => totais.set(campo.id, Number(String(somas[0]?.[`c${i}`] ?? 0))));
  for (const linha of vinculos) totais.set(linha.Campo_entidade_id, linha._count._all);

  return totais;
}

/**
 * Quais destes campos têm pelo menos um valor (campos simples) ou vínculo (relacionamentos).
 * Cada verificação para no primeiro registro encontrado, então é rápida mesmo em entidades
 * grandes — importante porque roda com a entidade travada.
 */
export async function camposComValores(db: Banco, entidadeId: bigint, campos: CampoVerificado[]): Promise<Set<bigint>> {
  if (!campos.length) return new Set();

  const verificacoes = campos.map((campo, i) => {
    const consulta =
      campo.tipo === 'relacionamento'
        ? Prisma.sql`SELECT 1 FROM registros_relacionamentos WHERE Campo_entidade_id = ${campo.id}`
        : Prisma.sql`SELECT 1 FROM registros WHERE Entidade_id = ${entidadeId} AND JSON_EXISTS(dados, ${caminhoDoCampo(campo.chave)})`;

    return Prisma.sql`EXISTS(${consulta}) AS ${Prisma.raw(`c${i}`)}`;
  });
  const [linha] = await db.$queryRaw<Record<string, unknown>[]>`SELECT ${Prisma.join(verificacoes)}`;

  return new Set(campos.filter((_, i) => Number(linha[`c${i}`]) === 1).map((campo) => campo.id));
}

export type Referencia = { entidade: string; total: number };

/**
 * Registros de OUTRAS entidades que apontam para registros desta entidade (todos os vínculos,
 * inclusive de campos ocultos). Se houver algum, a entidade não pode ser excluída.
 */
export async function referenciasExternasAEntidade(db: Banco, entidadeId: bigint): Promise<Referencia[]> {
  const linhas = await db.$queryRaw<{ entidade: string; total: bigint }[]>`
    SELECT e.nome AS entidade, COUNT(*) AS total
    FROM registros_relacionamentos rr
    JOIN registros destino ON destino.id = rr.Registro_destino_id
    JOIN campos_entidade c ON c.id = rr.Campo_entidade_id
    JOIN entidades e ON e.id = c.Entidade_id
    WHERE destino.Entidade_id = ${entidadeId} AND c.Entidade_id <> ${entidadeId}
    GROUP BY e.id, e.nome
    ORDER BY e.nome`;

  return linhas.map((linha) => ({ entidade: linha.entidade, total: Number(linha.total) }));
}

/** Registros de OUTRAS entidades que apontam para este registro. Se houver algum, ele não pode ser excluído. */
export async function referenciasExternasAoRegistro(db: Banco, registroId: bigint, entidadeId: bigint): Promise<Referencia[]> {
  const linhas = await db.$queryRaw<{ entidade: string; total: bigint }[]>`
    SELECT e.nome AS entidade, COUNT(*) AS total
    FROM registros_relacionamentos rr
    JOIN campos_entidade c ON c.id = rr.Campo_entidade_id
    JOIN entidades e ON e.id = c.Entidade_id
    WHERE rr.Registro_destino_id = ${registroId} AND c.Entidade_id <> ${entidadeId}
    GROUP BY e.id, e.nome
    ORDER BY e.nome`;

  return linhas.map((linha) => ({ entidade: linha.entidade, total: Number(linha.total) }));
}

/** "1 registro de Venda aponta" / "3 registros de Venda e 1 registro de Pedido apontam". */
export function descreverReferencias(referencias: Referencia[]) {
  const total = referencias.reduce((soma, referencia) => soma + referencia.total, 0);
  const partes = referencias.map(({ entidade, total }) => `${total} ${total === 1 ? 'registro' : 'registros'} de ${entidade}`).join(' e ');

  return `${partes} ${total === 1 ? 'aponta' : 'apontam'}`;
}

/** Campos de outras entidades que apontam para esta (inclusive ocultos), com a entidade de cada um. */
export async function camposQueApontamPara(db: Banco, entidadeId: bigint) {
  return db.campos_entidade.findMany({
    where: { Entidade_destino_id: entidadeId, Entidade_id: { not: entidadeId } },
    orderBy: [{ entidade: { nome: 'asc' } }, { nome: 'asc' }],
    select: { id: true, nome: true, excluido_em: true, entidade: { select: { nome: true } } },
  });
}
