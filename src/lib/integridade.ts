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
 * P2034 (ou 1213) = deadlock, que o Prisma informa com código próprio; 1205 = tempo de espera por trava esgotado.
 */
export function conflitoConcorrencia(erro: unknown) {
  if (typeof erro !== 'object' || erro === null) return false;

  const { code, message, meta } = erro as { code?: unknown; message?: unknown; meta?: { code?: unknown } };

  return code === 'P2034' || ['1020', '1213', '1205'].includes(String(meta?.code)) || /Code: `(1020|1213|1205)`/.test(String(message));
}

/** Registros que cada transação disputa com outras, com a vez em que ela os travou: quem foi travado junto tem a mesma (ver {@link disputar}). */
const vezPorTransacao = new WeakMap<Prisma.TransactionClient, Map<bigint, number>>();

/**
 * Avisa que a transação vai travar estes registros para mudá-los, e que outras gravações podem querer os
 * mesmos: vários pagamentos da mesma dívida, por exemplo. Se ela perder a disputa, a repetição os trava
 * logo no começo: espera a vez na fila, em vez de refazer tudo e perder de novo para a próxima que chegar.
 */
export function disputar(tx: Prisma.TransactionClient, lista_id: bigint[]) {
  const vezPorRegistro = vezPorTransacao.get(tx);
  const vez = vezPorRegistro?.size ?? 0;

  for (const id of lista_id) if (!vezPorRegistro?.has(id)) vezPorRegistro?.set(id, vez);
}

/**
 * Executa uma transação interativa, repetindo-a (até 5 vezes ao todo) quando o banco a aborta por
 * conflito com outra gravação simultânea. Na repetição, as verificações enxergam o estado novo.
 */
export async function emTransacao<T>(
  operacao: (tx: Prisma.TransactionClient) => Promise<T>,
  { tentativas = 5, tempoLimite }: { tentativas?: number; /** ms; o padrão do Prisma é 5 s. */ tempoLimite?: number } = {}
): Promise<T> {
  /** O que as tentativas anteriores disputaram. */
  const vezPorRegistro = new Map<bigint, number>();

  async function executar(tx: Prisma.TransactionClient) {
    // Antes de qualquer leitura: o que a operação ler depois já é o atual. E na mesma ordem de antes, que é a de quem
    // está na primeira tentativa: travando ao contrário (o cliente antes da dívida), um esperaria pelo outro.
    for (const lista_id of Map.groupBy(vezPorRegistro.keys(), (id) => vezPorRegistro.get(id)).values())
      for (const pedaco of emPedaco(lista_id)) await tx.$queryRaw`SELECT id FROM registro WHERE id IN (${Prisma.join(pedaco)}) ORDER BY id FOR UPDATE`;

    vezPorTransacao.set(tx, vezPorRegistro);

    return operacao(tx);
  }

  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(executar, tempoLimite ? { timeout: tempoLimite } : undefined);
    } catch (erro) {
      if (tentativa >= tentativas || !conflitoConcorrencia(erro)) throw erro;

      // Um instante ao acaso: quem colidiu não volta junto, e a outra gravação tem tempo de terminar.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 30 * tentativa));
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
  const lista_linha =
    modo === 'exclusiva'
      ? await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM entidade WHERE id = ${entidadeId} FOR UPDATE`
      : await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM entidade WHERE id = ${entidadeId} LOCK IN SHARE MODE`;

  return lista_linha.length > 0;
}

/** Itens por comando ao gravar, conferir ou apagar muitos registros (evita listas `IN` enormes). */
const PEDACO = 2_000;

export function* emPedaco<T>(lista: T[], tamanho = PEDACO) {
  for (let inicio = 0; inicio < lista.length; inicio += tamanho) yield lista.slice(inicio, inicio + tamanho);
}

/**
 * Caracteres por comando ao gravar o conteúdo de muitos registros. O banco recusa um comando acima de
 * 16 MB (`max_allowed_packet`); a folga é para acentos, aspas e barras, que ocupam mais no envio.
 */
const PEDACO_TEXTO = 2_000_000;

/** Como {@link emPedaco}, sem passar também de {@link PEDACO_TEXTO}. */
export function* emPedacoTexto<T extends { texto: string }>(lista: T[]) {
  let pedaco: T[] = [];
  let total = 0;

  for (const item of lista) {
    if (pedaco.length === PEDACO || (pedaco.length && total + item.texto.length > PEDACO_TEXTO)) {
      yield pedaco;
      pedaco = [];
      total = 0;
    }

    pedaco.push(item);
    total += item.texto.length;
  }

  if (pedaco.length) yield pedaco;
}

type CampoVerificado = { id: bigint; chave: string; tipo: string };

/** Caminho JSON do valor de um campo em `registro.dados` (a chave é um UUID vindo do banco). Vai sempre como parâmetro da consulta. */
export const caminhoCampo = (chave: string) => `$."${chave}"`;

/**
 * Quantos registros têm valor em cada campo da entidade, pelo ID do campo — inclusive
 * campos ocultos. Campos simples: chave presente em `registro.dados`. Relacionamentos:
 * vínculos em `registro_relacionamento`.
 *
 * Os campos simples são contados numa única passada pelos registros, com `JSON_EXISTS`
 * (bem mais barato que listar as chaves de cada registro com `JSON_KEYS`). Ainda percorre
 * todos os registros da entidade: use só onde a contagem é exibida. Para decidir se algo
 * pode mudar, use {@link listarCampoPreenchido}.
 */
export async function contarValorCampo(db: Banco, entidadeId: bigint): Promise<Map<bigint, number>> {
  const lista_campo = await db.campo_entidade.findMany({ where: { Entidade_id: entidadeId }, select: { id: true, chave: true, tipo: true } });
  const lista_campo_simples = lista_campo.filter((campo) => campo.tipo !== 'relacionamento');
  const lista_campo_relacionamento = lista_campo.filter((campo) => campo.tipo === 'relacionamento');

  const [lista_soma, lista_vinculo] = await Promise.all([
    lista_campo_simples.length
      ? db.$queryRaw<Record<string, unknown>[]>`
          SELECT ${Prisma.join(lista_campo_simples.map((campo, i) => Prisma.sql`SUM(JSON_EXISTS(dados, ${caminhoCampo(campo.chave)})) AS ${Prisma.raw(`c${i}`)}`))}
          FROM registro
          WHERE Entidade_id = ${entidadeId}`
      : [],
    lista_campo_relacionamento.length
      ? db.registro_relacionamento.groupBy({
          by: ['Campo_entidade_id'],
          where: { Campo_entidade_id: { in: lista_campo_relacionamento.map((campo) => campo.id) } },
          _count: { _all: true },
        })
      : [],
  ]);

  const totalPorCampo = new Map<bigint, number>(lista_campo.map((campo) => [campo.id, 0]));

  // SUM volta como DECIMAL (ou NULL sem registros); String() cobre número, bigint e Decimal.
  lista_campo_simples.forEach((campo, i) => totalPorCampo.set(campo.id, Number(String(lista_soma[0]?.[`c${i}`] ?? 0))));
  for (const linha of lista_vinculo) totalPorCampo.set(linha.Campo_entidade_id, linha._count._all);

  return totalPorCampo;
}

/**
 * Quais destes campos têm pelo menos um valor (campos simples) ou vínculo (relacionamentos).
 * Cada verificação para no primeiro registro encontrado, então é rápida mesmo em entidades
 * grandes — importante porque roda com a entidade travada.
 */
export async function listarCampoPreenchido(db: Banco, entidadeId: bigint, lista_campo: CampoVerificado[]): Promise<Set<bigint>> {
  if (!lista_campo.length) return new Set();

  const lista_verificacao = lista_campo.map((campo, i) => {
    const consulta =
      campo.tipo === 'relacionamento'
        ? Prisma.sql`SELECT 1 FROM registro_relacionamento WHERE Campo_entidade_id = ${campo.id}`
        : Prisma.sql`SELECT 1 FROM registro WHERE Entidade_id = ${entidadeId} AND JSON_EXISTS(dados, ${caminhoCampo(campo.chave)})`;

    return Prisma.sql`EXISTS(${consulta}) AS ${Prisma.raw(`c${i}`)}`;
  });
  const [linha] = await db.$queryRaw<Record<string, unknown>[]>`SELECT ${Prisma.join(lista_verificacao)}`;

  return new Set(lista_campo.filter((_, i) => Number(linha[`c${i}`]) === 1).map((campo) => campo.id));
}

/** Quais destas opções de um campo estão em uso, e em quantos registros. */
export async function listarUsoOpcao(db: Banco, entidadeId: bigint, chaveCampo: string, lista_opcao: string[]) {
  if (!lista_opcao.length) return [];

  const lista_linha = await db.$queryRaw<{ opcao: string; total: bigint }[]>`
    SELECT JSON_VALUE(dados, ${caminhoCampo(chaveCampo)}) AS opcao, COUNT(*) AS total
    FROM registro
    WHERE Entidade_id = ${entidadeId} AND JSON_VALUE(dados, ${caminhoCampo(chaveCampo)}) IN (${Prisma.join(lista_opcao)})
    GROUP BY opcao`;

  return lista_linha.map((linha) => ({ opcao: linha.opcao, total: Number(linha.total) }));
}

export type Referencia = { entidade: string; total: number };

/**
 * Registros de OUTRAS entidades que apontam para registros desta entidade (todos os vínculos,
 * inclusive de campos ocultos). Se houver algum, a entidade não pode ser excluída.
 */
export async function listarReferenciaEntidade(db: Banco, entidadeId: bigint): Promise<Referencia[]> {
  const lista_linha = await db.$queryRaw<{ entidade: string; total: bigint }[]>`
    SELECT e.nome AS entidade, COUNT(*) AS total
    FROM registro_relacionamento rr
    JOIN registro destino ON destino.id = rr.Registro_destino_id
    JOIN campo_entidade c ON c.id = rr.Campo_entidade_id
    JOIN entidade e ON e.id = c.Entidade_id
    WHERE destino.Entidade_id = ${entidadeId} AND c.Entidade_id <> ${entidadeId}
    GROUP BY e.id, e.nome
    ORDER BY e.nome`;

  return lista_linha.map((linha) => ({ entidade: linha.entidade, total: Number(linha.total) }));
}

/** Registros de OUTRAS entidades que apontam para este registro. Se houver algum, ele não pode ser excluído. */
export async function listarReferenciaRegistro(db: Banco, registroId: bigint, entidadeId: bigint): Promise<Referencia[]> {
  const lista_linha = await db.$queryRaw<{ entidade: string; total: bigint }[]>`
    SELECT e.nome AS entidade, COUNT(*) AS total
    FROM registro_relacionamento rr
    JOIN campo_entidade c ON c.id = rr.Campo_entidade_id
    JOIN entidade e ON e.id = c.Entidade_id
    WHERE rr.Registro_destino_id = ${registroId} AND c.Entidade_id <> ${entidadeId}
    GROUP BY e.id, e.nome
    ORDER BY e.nome`;

  return lista_linha.map((linha) => ({ entidade: linha.entidade, total: Number(linha.total) }));
}

/** Vínculos vindos de OUTRAS entidades para estes registros (inclusive de campos ocultos): quem é apontado não pode ser excluído. */
export async function listarVinculoRecebido(tx: Prisma.TransactionClient, entidadeId: bigint, lista_id: bigint[]) {
  const lista_vinculo: { origem: bigint; destino: bigint; entidade: string }[] = [];

  for (const pedaco of emPedaco(lista_id)) {
    const lista_linha = await tx.$queryRaw<typeof lista_vinculo>`
      SELECT rr.Registro_origem_id AS origem, rr.Registro_destino_id AS destino, e.nome AS entidade
      FROM registro_relacionamento rr
      JOIN campo_entidade c ON c.id = rr.Campo_entidade_id
      JOIN entidade e ON e.id = c.Entidade_id
      WHERE rr.Registro_destino_id IN (${Prisma.join(pedaco)}) AND c.Entidade_id <> ${entidadeId}`;

    lista_vinculo.push(...lista_linha.map((linha) => ({ ...linha, origem: BigInt(linha.origem), destino: BigInt(linha.destino) })));
  }

  return lista_vinculo;
}

/** "1 registro de Venda aponta" / "3 registros de Venda e 1 registro de Pedido apontam". */
export function descreverReferencia(lista_referencia: Referencia[]) {
  const total = lista_referencia.reduce((soma, referencia) => soma + referencia.total, 0);
  const descricao = lista_referencia.map(({ entidade, total }) => `${total} ${total === 1 ? 'registro' : 'registros'} de ${entidade}`).join(' e ');

  return `${descricao} ${total === 1 ? 'aponta' : 'apontam'}`;
}

/** Campos de outras entidades que apontam para esta (inclusive ocultos), com a entidade de cada um. */
export async function listarCampoReferencia(db: Banco, entidadeId: bigint) {
  return db.campo_entidade.findMany({
    where: { Entidade_destino_id: entidadeId, Entidade_id: { not: entidadeId } },
    orderBy: [{ entidade: { nome: 'asc' } }, { nome: 'asc' }],
    select: {
      id: true,
      chave: true,
      nome: true,
      tipo: true,
      unico: true,
      configuracao: true,
      Entidade_id: true,
      Entidade_destino_id: true,
      excluido_em: true,
      entidade: { select: { nome: true } },
    },
  });
}
