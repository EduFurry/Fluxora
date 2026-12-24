import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import type { RegistroTabela } from '@/components/registros/tipos';
import { inicioDoDiaUtc, somarDias } from '@/lib/datas';
import { formatarDataHora } from '@/lib/helpers';
import { type Banco, caminhoDoCampo } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type CampoEntidade, chavesDeExibicao, lerDados, rotuloDoRegistro } from '@/lib/registros';
import { type CondicaoFiltro, ehColunaSistema, type Filtros, type PeriodoFiltro, sanitizarFiltros } from '@/lib/schemas/filtros';
import type { RegraFormatacao } from '@/lib/schemas/formatacao';
import { lerNumero } from '@/lib/schemas/registros';
import type { Selecao } from '@/lib/schemas/selecao';

/**
 * Consulta da tabela de registros, com dois níveis de paginação:
 *
 * - **No banco, por lotes:** os filtros são aplicados em SQL e cada carga traz no máximo
 *   ~{@link LIMITE_LOTE_BYTES} de dados (os mais recentes primeiro). Se o resultado passar disso,
 *   a tela navega entre lotes ou pede tudo de uma vez (`tudo`).
 * - **Na tela:** o lote carregado é paginado no navegador (linhas por página à escolha), e os
 *   resumos (soma, média...) são calculados sobre a página e sobre o lote inteiro.
 */

/** Trava de segurança: tamanho aproximado de cada carga. */
export const LIMITE_LOTE_BYTES = 1_000_000;

/** Estimativa do que cada linha ocupa além de `dados` (ID, datas, nomes de vínculos...). */
const BYTES_POR_LINHA = 150;

/** Registros buscados por consulta ao montar a tabela (evita listas `IN` enormes). */
const PEDACO = 5_000;

export type ResultadoConsulta = {
  registros: RegistroTabela[];
  /** Registros que atendem aos filtros (em todos os lotes). */
  total: number;
  /** Tamanho aproximado, em bytes, de todos os registros filtrados. */
  bytes: number;
  lote: number;
  totalLotes: number;
  tudo: boolean;
};

const valorJson = (chave: string) => Prisma.sql`JSON_VALUE(r.dados, ${caminhoDoCampo(chave)})`;

/**
 * Valor de texto para comparar sem diferenciar maiúsculas nem acentos. A coluna `dados` (JSON)
 * usa colação binária, que diferenciaria "joão" de "João".
 */
const textoJson = (chave: string) => Prisma.sql`JSON_VALUE(r.dados, ${caminhoDoCampo(chave)}) COLLATE utf8mb4_uca1400_ai_ci`;

const numeroJson = (chave: string) => Prisma.sql`CAST(${valorJson(chave)} AS DOUBLE)`;

/** Escapa `%`, `_` e `\` para usar o texto dentro de um LIKE. */
export const escaparLike = (texto: string) => texto.replace(/[\\%_]/g, (caractere) => `\\${caractere}`);

/** Data/hora UTC no formato do MariaDB (o banco guarda as datas do sistema em UTC). */
const dataHoraUtc = (data: Date) => data.toISOString().replace('T', ' ').slice(0, 23);

/** Registros que têm, no campo de relacionamento, um vínculo (com um dos destinos, se informados). */
function comVinculo(campoId: bigint, destinos?: bigint[]) {
  const filtroDestino = destinos ? Prisma.sql`AND rr.Registro_destino_id IN (${Prisma.join(destinos)})` : Prisma.empty;

  return Prisma.sql`r.id IN (SELECT rr.Registro_origem_id FROM registros_relacionamentos rr WHERE rr.Campo_entidade_id = ${campoId} ${filtroDestino})`;
}

function sqlDaCondicao(condicao: CondicaoFiltro, campo: CampoEntidade): Prisma.Sql {
  const { chave, tipo } = campo;
  const texto = (condicao.valor ?? '').trim();
  const texto2 = (condicao.valor2 ?? '').trim();

  switch (condicao.op) {
    case 'vazio':
      return tipo === 'relacionamento' ? Prisma.sql`NOT ${comVinculo(campo.id)}` : Prisma.sql`${valorJson(chave)} IS NULL`;
    case 'preenchido':
      return tipo === 'relacionamento' ? comVinculo(campo.id) : Prisma.sql`${valorJson(chave)} IS NOT NULL`;
    case 'algum_de':
      return comVinculo(campo.id, (condicao.ids ?? []).map(BigInt));
    case 'sim':
      return Prisma.sql`JSON_EXTRACT(r.dados, ${caminhoDoCampo(chave)}) = 'true'`;
    case 'nao':
      return Prisma.sql`JSON_EXTRACT(r.dados, ${caminhoDoCampo(chave)}) = 'false'`;
    case 'contem':
      return Prisma.sql`${textoJson(chave)} LIKE ${`%${escaparLike(texto)}%`}`;
    case 'nao_contem':
      // COALESCE: registro sem valor também "não contém" (e o JSON é lido uma vez só).
      return Prisma.sql`COALESCE(${textoJson(chave)}, '') NOT LIKE ${`%${escaparLike(texto)}%`}`;
    case 'igual':
      if (tipo === 'numero') return Prisma.sql`${numeroJson(chave)} = ${lerNumero(texto)}`;

      return tipo === 'data' ? Prisma.sql`${valorJson(chave)} = ${texto}` : Prisma.sql`${textoJson(chave)} = ${texto}`;
    case 'entre':
      return tipo === 'numero' ? intervalo(numeroJson(chave), lerNumero(texto), lerNumero(texto2)) : intervalo(valorJson(chave), texto || null, texto2 || null);
  }
}

/**
 * `valor BETWEEN de AND ate` (o JSON é lido uma vez por linha), ou só um dos limites.
 * Datas ficam como AAAA-MM-DD: a ordem do texto é a ordem das datas. Valor ausente (NULL) nunca entra.
 */
function intervalo(valor: Prisma.Sql, de: number | string | null, ate: number | string | null) {
  // Limites digitados ao contrário ("de 500 até 100") valem como o intervalo certo.
  if (de !== null && ate !== null) return de <= ate ? Prisma.sql`${valor} BETWEEN ${de} AND ${ate}` : Prisma.sql`${valor} BETWEEN ${ate} AND ${de}`;

  return de !== null ? Prisma.sql`${valor} >= ${de}` : Prisma.sql`${valor} <= ${ate}`;
}

function sqlDoPeriodo({ coluna, de, ate }: PeriodoFiltro): Prisma.Sql[] {
  const limites: Prisma.Sql[] = [];

  if (ehColunaSistema(coluna)) {
    // Nome da coluna vem de uma lista fixa; os limites são o começo dos dias no fuso da empresa.
    const sql = Prisma.raw(`r.${coluna}`);

    if (de) limites.push(Prisma.sql`${sql} >= ${dataHoraUtc(inicioDoDiaUtc(de))}`);
    if (ate) limites.push(Prisma.sql`${sql} < ${dataHoraUtc(inicioDoDiaUtc(somarDias(ate, 1)))}`);
  } else limites.push(intervalo(valorJson(coluna), de, ate));

  return limites;
}

/** WHERE da consulta. Os filtros já devem ter passado por `sanitizarFiltros` com os campos visíveis. */
function sqlDosFiltros(entidadeId: bigint, filtros: Filtros, campos: CampoEntidade[]) {
  const campoPorChave = new Map(campos.map((campo) => [campo.chave, campo]));
  const partes = [Prisma.sql`r.Entidade_id = ${entidadeId}`, ...(filtros.periodo ? sqlDoPeriodo(filtros.periodo) : [])];

  for (const condicao of filtros.condicoes) {
    const campo = campoPorChave.get(condicao.chave);

    if (campo) partes.push(sqlDaCondicao(condicao, campo));
  }

  return Prisma.join(partes, ' AND ');
}

/**
 * Carrega um lote de registros que atendem aos filtros, do mais recente ao mais antigo.
 *
 * Uma única consulta aplica os filtros e devolve só ID e tamanho de cada registro (o JSON é
 * lido uma vez); os lotes são montados aqui, em ordem, até ~{@link LIMITE_LOTE_BYTES} cada.
 * Depois, só os registros do lote escolhido são buscados por inteiro.
 */
export async function carregarRegistros(
  entidadeId: bigint,
  campos: CampoEntidade[],
  filtros: Filtros,
  opcoes: { lote: number; tudo: boolean }
): Promise<ResultadoConsulta> {
  const encontrados = await encontrarRegistros(prisma, entidadeId, campos, filtros);
  const lotes: bigint[][] = [[]];
  let ocupado = 0;
  let bytes = 0;

  for (const { id, tamanho } of encontrados) {
    const linha = tamanho + BYTES_POR_LINHA;

    // Lote cheio: o registro abre o próximo (um registro sozinho nunca fica sem lote).
    if (!opcoes.tudo && ocupado + linha > LIMITE_LOTE_BYTES && lotes[lotes.length - 1].length) {
      lotes.push([]);
      ocupado = 0;
    }

    lotes[lotes.length - 1].push(id);
    ocupado += linha;
    bytes += linha;
  }

  const lote = Math.min(Math.max(1, opcoes.lote), lotes.length);

  return { registros: await montarLinhas(lotes[lote - 1], campos), total: encontrados.length, bytes, lote, totalLotes: lotes.length, tudo: opcoes.tudo };
}

/**
 * Registros da entidade que atendem aos filtros (do mais recente ao mais antigo), só com ID e
 * tamanho de `dados`. Os filtros já devem ter passado por `sanitizarFiltros`.
 */
export async function encontrarRegistros(db: Banco, entidadeId: bigint, campos: CampoEntidade[], filtros: Filtros) {
  const linhas = await db.$queryRaw<{ id: bigint; tamanho: unknown }[]>`
    SELECT r.id, LENGTH(r.dados) AS tamanho FROM registros r WHERE ${sqlDosFiltros(entidadeId, filtros, campos)} ORDER BY r.id DESC`;

  return linhas.map((linha) => ({ id: BigInt(linha.id), tamanho: Number(linha.tamanho) }));
}

/** Registro com os valores dos campos visíveis e o registro escolhido em cada relacionamento. */
export type RegistroCompleto = {
  id: bigint;
  valores: Record<string, unknown>;
  relacionamentos: RegistroTabela['relacionamentos'];
  criado_em: Date;
  atualizado_em: Date;
};

/**
 * Busca os registros por inteiro, na ordem dos IDs, em pedaços de {@link PEDACO} (para não
 * montar listas `IN` enormes nem segurar tudo de uma vez ao exportar).
 */
export async function* registrosCompletos(ids: bigint[], campos: CampoEntidade[]): AsyncGenerator<RegistroCompleto[]> {
  const chavesSimples = campos.filter((campo) => campo.tipo !== 'relacionamento').map((campo) => campo.chave);
  const chavePorCampo = new Map(campos.map((campo) => [campo.id, campo.chave]));
  const destinos = [...new Set(campos.flatMap((campo) => (campo.Entidade_destino_id ? [campo.Entidade_destino_id] : [])))];
  const exibicao = await chavesDeExibicao(destinos);

  for (let inicio = 0; inicio < ids.length; inicio += PEDACO) {
    const pedaco = ids.slice(inicio, inicio + PEDACO);
    const registros = await prisma.registros.findMany({
      where: { id: { in: pedaco } },
      select: {
        id: true,
        dados: true,
        criado_em: true,
        atualizado_em: true,
        registros_relacionamentos_registros_relacionamentos_Registro_origem_idToregistros: {
          where: { Campo_entidade_id: { in: [...chavePorCampo.keys()] } },
          orderBy: { ordem: 'asc' },
          select: {
            Campo_entidade_id: true,
            Registro_destino_id: true,
            registros_registros_relacionamentos_Registro_destino_idToregistros: { select: { Entidade_id: true, dados: true } },
          },
        },
      },
    });
    const porId = new Map(registros.map((registro) => [registro.id, registro]));

    // Na ordem pedida; um registro apagado no meio do caminho simplesmente não aparece.
    yield pedaco.flatMap((id) => {
      const registro = porId.get(id);

      if (!registro) return [];

      const dados = lerDados(registro.dados);
      const relacionamentos: RegistroTabela['relacionamentos'] = {};

      for (const vinculo of registro.registros_relacionamentos_registros_relacionamentos_Registro_origem_idToregistros) {
        const chave = chavePorCampo.get(vinculo.Campo_entidade_id)!;
        const destino = vinculo.registros_registros_relacionamentos_Registro_destino_idToregistros;

        relacionamentos[chave] ??= {
          id: vinculo.Registro_destino_id.toString(),
          rotulo: rotuloDoRegistro(vinculo.Registro_destino_id, destino.dados, exibicao.get(destino.Entidade_id)),
        };
      }

      return [
        {
          id: registro.id,
          // Só campos visíveis: valores de campos ocultos não saem do servidor.
          valores: Object.fromEntries(chavesSimples.filter((chave) => chave in dados).map((chave) => [chave, dados[chave]])),
          relacionamentos,
          criado_em: registro.criado_em,
          atualizado_em: registro.atualizado_em,
        },
      ];
    });
  }
}

/** Monta as linhas da tabela (na ordem dos IDs), com os nomes dos registros relacionados. */
async function montarLinhas(ids: bigint[], campos: CampoEntidade[]): Promise<RegistroTabela[]> {
  const linhas: RegistroTabela[] = [];

  for await (const pedaco of registrosCompletos(ids, campos))
    for (const registro of pedaco)
      linhas.push({
        id: registro.id.toString(),
        valores: registro.valores,
        relacionamentos: registro.relacionamentos,
        criadoEm: formatarDataHora(registro.criado_em),
        atualizadoEm: formatarDataHora(registro.atualizado_em),
      });

  return linhas;
}

/** Nomes dos registros escolhidos nos filtros "é um de", para exibir na tela (por ID). */
export async function rotulosDosFiltros(filtros: Filtros, campos: CampoEntidade[]): Promise<Record<string, string>> {
  const campoPorChave = new Map(campos.map((campo) => [campo.chave, campo]));
  const pedidos = filtros.condicoes.flatMap((condicao) => {
    const destino = campoPorChave.get(condicao.chave)?.Entidade_destino_id;

    return condicao.op === 'algum_de' && destino ? (condicao.ids ?? []).map((id) => ({ id: BigInt(id), destino })) : [];
  });

  if (!pedidos.length) return {};

  const exibicao = await chavesDeExibicao([...new Set(pedidos.map((pedido) => pedido.destino))]);
  const registros = await prisma.registros.findMany({
    // Só registros das entidades de destino dos campos: um ID qualquer na URL não revela nada.
    where: { OR: pedidos.map((pedido) => ({ id: pedido.id, Entidade_id: pedido.destino })) },
    select: { id: true, Entidade_id: true, dados: true },
  });

  return Object.fromEntries(
    registros.map((registro) => [registro.id.toString(), rotuloDoRegistro(registro.id, registro.dados, exibicao.get(registro.Entidade_id))])
  );
}

/** Regras de formatação das colunas visíveis da entidade, na ordem de aplicação. */
export async function regrasDaEntidade(entidadeId: bigint): Promise<RegraFormatacao[]> {
  const regras = await prisma.regras_formatacao.findMany({
    where: { campos_entidade: { Entidade_id: entidadeId, excluido_em: null } },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    select: { operador: true, valor: true, valor2: true, cor: true, negrito: true, campos_entidade: { select: { chave: true } } },
  });

  return regras.map(({ campos_entidade, ...regra }) => ({ ...regra, chave: campos_entidade.chave }) as RegraFormatacao);
}

/**
 * IDs dos registros de uma seleção em massa, do mais recente ao mais antigo, sempre da
 * própria entidade (IDs de outras entidades são descartados). Na seleção por filtros,
 * `mudou` indica que o número de registros não é mais o que a pessoa viu.
 */
export async function idsDaSelecao(db: Banco, entidadeId: bigint, campos: CampoEntidade[], selecao: Selecao) {
  if ('filtros' in selecao) {
    const ids = (await encontrarRegistros(db, entidadeId, campos, sanitizarFiltros(selecao.filtros, campos))).map((linha) => linha.id);

    return { ids, mudou: ids.length !== selecao.esperado };
  }

  const pedidos = [...new Set(selecao.ids)].map(BigInt);
  const ids: bigint[] = [];

  for (let inicio = 0; inicio < pedidos.length; inicio += PEDACO) {
    const linhas = await db.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM registros WHERE Entidade_id = ${entidadeId} AND id IN (${Prisma.join(pedidos.slice(inicio, inicio + PEDACO))})`;

    ids.push(...linhas.map((linha) => BigInt(linha.id)));
  }

  return { ids: ids.sort((a, b) => (a < b ? 1 : -1)), mudou: false };
}
