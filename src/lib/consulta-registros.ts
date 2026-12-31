import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import { chaveLayout, type FluxoEntidade, type LayoutPreenchimento, type RegistroTabela } from '@/components/registros/tipos';
import { hoje, inicioDiaUtc, somarDia } from '@/lib/datas';
import { listarFluxoEntidade } from '@/lib/fluxos';
import { lerNumero } from '@/lib/formatos';
import { formatarDataHora } from '@/lib/helpers';
import { peloIndice, temIndice } from '@/lib/indices';
import { type Banco, caminhoCampo } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type CampoEntidade, chaveExibicao, lerDados, listarLayout, rotuloRegistro } from '@/lib/registros';
import { ehData, ehNumerico } from '@/lib/schemas/entidades';
import { type CondicaoFiltro, ehColunaSistema, type Filtro, filtroCondicao, listarIdFiltro, type PeriodoFiltro, sanitizarFiltro } from '@/lib/schemas/filtros';
import type { RegraFormatacao } from '@/lib/schemas/formatacao';
import { pendenciaRegistro } from '@/lib/schemas/registros';
import type { Selecao } from '@/lib/schemas/selecao';

/**
 * Consulta da tabela de registros, com dois níveis de paginação:
 *
 * - **No banco, por lotes:** os filtros são aplicados em SQL e cada carga traz no máximo
 *   ~{@link LIMITE_LOTE} de dados (os mais recentes primeiro). Se o resultado passar disso,
 *   a tela navega entre lotes ou pede tudo de uma vez (`tudo`).
 * - **Na tela:** o lote carregado é paginado no navegador (linhas por página à escolha), e os
 *   resumos (soma, média...) são calculados sobre a página e sobre o lote inteiro.
 */

/** Trava de segurança: tamanho aproximado de cada carga. */
export const LIMITE_LOTE = 1_000_000;

/** Estimativa do que cada linha ocupa além de `dados` (ID, datas, nomes de vínculos...). */
const TAMANHO_LINHA = 150;

/** Registros buscados por consulta ao montar a tabela (evita listas `IN` enormes). */
const PEDACO = 5_000;

export type ResultadoConsulta = {
  lista_registro: RegistroTabela[];
  /** Registros que atendem aos filtros (em todos os lotes). */
  total: number;
  /** Tamanho aproximado, em bytes, de todos os registros filtrados. */
  bytes: number;
  lote: number;
  totalLote: number;
  tudo: boolean;
  /** Tempo que o banco levou, em milissegundos. */
  ms: number;
};

const valorJson = (chave: string) => Prisma.sql`JSON_VALUE(r.dados, ${caminhoCampo(chave)})`;

/**
 * Valor de texto para comparar sem diferenciar maiúsculas nem acentos. A coluna `dados` (JSON)
 * usa colação binária, que diferenciaria "joão" de "João".
 */
const textoJson = (chave: string) => Prisma.sql`JSON_VALUE(r.dados, ${caminhoCampo(chave)}) COLLATE utf8mb4_uca1400_ai_ci`;

const numeroJson = (chave: string) => Prisma.sql`CAST(${valorJson(chave)} AS DOUBLE)`;

/** Escapa `%`, `_` e `\` para usar o texto dentro de um LIKE. */
export const escaparLike = (texto: string) => texto.replace(/[\\%_]/g, (caractere) => `\\${caractere}`);

/** Data/hora UTC no formato do MariaDB (o banco guarda as datas do sistema em UTC). */
const dataHoraUtc = (data: Date) => data.toISOString().replace('T', ' ').slice(0, 23);

/** Registros que têm, no campo de relacionamento, um vínculo (com um dos destinos, se informados). */
function comVinculo(campoId: bigint, lista_destino?: bigint[]) {
  const filtroDestino = lista_destino ? Prisma.sql`AND rr.Registro_destino_id IN (${Prisma.join(lista_destino)})` : Prisma.empty;

  return Prisma.sql`r.id IN (SELECT rr.Registro_origem_id FROM registro_relacionamento rr WHERE rr.Campo_entidade_id = ${campoId} ${filtroDestino})`;
}

function sqlCondicao(condicao: CondicaoFiltro, campo: CampoEntidade): Prisma.Sql {
  const { chave, tipo } = campo;
  const texto = (condicao.valor ?? '').trim();
  const texto2 = (condicao.valor2 ?? '').trim();

  switch (condicao.op) {
    case 'vazio':
      return tipo === 'relacionamento' ? Prisma.sql`NOT ${comVinculo(campo.id)}` : Prisma.sql`${valorJson(chave)} IS NULL`;
    case 'preenchido':
      return tipo === 'relacionamento' ? comVinculo(campo.id) : Prisma.sql`${valorJson(chave)} IS NOT NULL`;
    case 'algum_de':
      return tipo === 'relacionamento'
        ? comVinculo(campo.id, (condicao.ids ?? []).map(BigInt))
        : Prisma.sql`${valorJson(chave)} IN (${Prisma.join(condicao.ids ?? [])})`;
    case 'nenhum_de':
      // COALESCE: quem nunca foi preenchido (a chave nem está no JSON) também "não é nenhum de".
      return Prisma.sql`COALESCE(${valorJson(chave)}, '') NOT IN (${Prisma.join(condicao.ids ?? [])})`;
    case 'contem':
      return Prisma.sql`${textoJson(chave)} LIKE ${`%${escaparLike(texto)}%`}`;
    case 'nao_contem':
      // COALESCE: registro sem valor também "não contém" (e o JSON é lido uma vez só).
      return Prisma.sql`COALESCE(${textoJson(chave)}, '') NOT LIKE ${`%${escaparLike(texto)}%`}`;
    case 'igual':
      if (ehNumerico(tipo)) return comparar(campo, (valor) => Prisma.sql`${valor} = ${lerNumero(texto, tipo)}`);
      if (ehData(tipo)) return comparar(campo, (valor) => intervaloDia(valor, texto, texto));

      // O índice acha os candidatos; o JSON confirma, porque a colação da coluna difere em casos raros (emojis).
      return temIndice(campo)
        ? Prisma.sql`(${peloIndice(campo.id, Prisma.sql`i.valor_texto = ${texto}`)} AND ${textoJson(chave)} = ${texto})`
        : Prisma.sql`${textoJson(chave)} = ${texto}`;
    case 'entre':
      return comparar(campo, (valor) =>
        ehNumerico(tipo) ? intervalo(valor, lerNumero(texto, tipo), lerNumero(texto2, tipo)) : intervaloDia(valor, texto || null, texto2 || null)
      );
  }
}

/** Compara um número ou uma data: pela tabela de índices, se o campo tiver, ou lendo o JSON de cada registro. */
function comparar(campo: CampoEntidade, condicao: (valor: Prisma.Sql) => Prisma.Sql) {
  const numerico = ehNumerico(campo.tipo);

  if (temIndice(campo)) return peloIndice(campo.id, condicao(numerico ? Prisma.sql`i.valor_numero` : Prisma.sql`i.valor_texto`));

  return condicao(numerico ? numeroJson(campo.chave) : valorJson(campo.chave));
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

/** Intervalo de dias inteiros: o fim vai até 23:59, para incluir os campos de data e hora (`AAAA-MM-DDTHH:MM`). */
function intervaloDia(valor: Prisma.Sql, de: string | null, ate: string | null) {
  const [inicio, fim] = de && ate && de > ate ? [ate, de] : [de, ate];

  return intervalo(valor, inicio, fim && `${fim}T23:59`);
}

function sqlPeriodo({ coluna, de, ate }: PeriodoFiltro, campoPorChave: Map<string, CampoEntidade>): Prisma.Sql[] {
  const lista_limite: Prisma.Sql[] = [];

  if (ehColunaSistema(coluna)) {
    // Nome da coluna vem de uma lista fixa; os limites são o começo dos dias no fuso da empresa.
    const sql = Prisma.raw(`r.${coluna}`);

    if (de) lista_limite.push(Prisma.sql`${sql} >= ${dataHoraUtc(inicioDiaUtc(de))}`);
    if (ate) lista_limite.push(Prisma.sql`${sql} < ${dataHoraUtc(inicioDiaUtc(somarDia(ate, 1)))}`);
  } else {
    const campo = campoPorChave.get(coluna);

    if (campo) lista_limite.push(comparar(campo, (valor) => intervaloDia(valor, de, ate)));
  }

  return lista_limite;
}

/** WHERE da consulta. Os filtros já devem ter passado por `sanitizarFiltro` com os campos visíveis. */
function sqlFiltro(entidadeId: bigint, filtro: Filtro, lista_campo: CampoEntidade[]) {
  const campoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo]));
  const lista_parte = [Prisma.sql`r.Entidade_id = ${entidadeId}`, ...(filtro.periodo ? sqlPeriodo(filtro.periodo, campoPorChave) : [])];

  for (const condicao of filtro.condicoes) {
    const campo = campoPorChave.get(condicao.chave);

    if (campo) lista_parte.push(sqlCondicao(condicao, campo));
  }

  if (filtro.registros) lista_parte.push(Prisma.sql`r.id IN (${Prisma.join(listarIdFiltro(filtro).map(BigInt))})`);

  return Prisma.join(lista_parte, ' AND ');
}

/**
 * Carrega um lote de registros que atendem aos filtros, do mais recente ao mais antigo.
 *
 * Uma única consulta aplica os filtros e devolve só ID e tamanho de cada registro (o JSON é
 * lido uma vez); os lotes são montados aqui, em ordem, até ~{@link LIMITE_LOTE} cada.
 * Depois, só os registros do lote escolhido são buscados por inteiro.
 */
export async function carregarLote(
  entidadeId: bigint,
  lista_campo: CampoEntidade[],
  filtro: Filtro,
  lista_layout: LayoutPreenchimento[],
  fluxo: FluxoEntidade,
  opcao: { lote: number; tudo: boolean }
): Promise<ResultadoConsulta> {
  const inicio = performance.now();
  const lista_encontrado = await listarRegistroFiltrado(prisma, entidadeId, lista_campo, filtro);
  const lista_lote: bigint[][] = [[]];
  let ocupado = 0;
  let bytes = 0;

  for (const { id, tamanho } of lista_encontrado) {
    const linha = tamanho + TAMANHO_LINHA;

    // Lote cheio: o registro abre o próximo (um registro sozinho nunca fica sem lote).
    if (!opcao.tudo && ocupado + linha > LIMITE_LOTE && lista_lote[lista_lote.length - 1].length) {
      lista_lote.push([]);
      ocupado = 0;
    }

    lista_lote[lista_lote.length - 1].push(id);
    ocupado += linha;
    bytes += linha;
  }

  const lote = Math.min(Math.max(1, opcao.lote), lista_lote.length);

  const lista_registro = await montarLinha(lista_lote[lote - 1], lista_campo, lista_layout, fluxo);

  return { lista_registro, total: lista_encontrado.length, bytes, lote, totalLote: lista_lote.length, tudo: opcao.tudo, ms: performance.now() - inicio };
}

/**
 * Registros da entidade que atendem aos filtros (do mais recente ao mais antigo), só com ID e
 * tamanho de `dados`. Os filtros já devem ter passado por `sanitizarFiltro`.
 *
 * @param desde Só os registros a partir deste ID (a amostra de {@link estimarFiltro}).
 */
export async function listarRegistroFiltrado(db: Banco, entidadeId: bigint, lista_campo: CampoEntidade[], filtro: Filtro, desde: bigint | null = null) {
  const amostra = desde ? Prisma.sql`AND r.id >= ${desde}` : Prisma.empty;
  const lista_linha = await db.$queryRaw<{ id: bigint; tamanho: unknown }[]>`
    SELECT r.id, LENGTH(r.dados) AS tamanho FROM registro r WHERE ${sqlFiltro(entidadeId, filtro, lista_campo)} ${amostra} ORDER BY r.id DESC`;

  const lista_encontrado = lista_linha.map((linha) => ({ id: BigInt(linha.id), tamanho: Number(linha.tamanho) }));

  if (!filtro.pendencias) return lista_encontrado;

  const layout = (await listarLayout(entidadeId, lista_campo, db)).find((item) => chaveLayout(item) === filtro.pendencias);

  // Formulário excluído no meio do caminho: sem regras para conferir, nada está pendente.
  if (!layout) return [];

  const lista_id_pendente = new Set(
    await listarIdPendente(
      db,
      lista_encontrado.map((linha) => linha.id),
      lista_campo,
      layout,
      await listarFluxoEntidade(entidadeId, db)
    )
  );

  return lista_encontrado.filter((linha) => lista_id_pendente.has(linha.id));
}

/** Registros usados para estimar o tempo de um filtro, e quantos deles são carregados por inteiro. */
const AMOSTRA = 2_000;
const AMOSTRA_LINHA = 200;

/** A condição é resolvida pela tabela de índices, sem ler o JSON de cada registro? */
const usaIndice = (campo: CampoEntidade | undefined, op: CondicaoFiltro['op']) => !!campo && temIndice(campo) && (op === 'igual' || op === 'entre');

/**
 * Quanto o banco deve demorar para aplicar os filtros e trazer o primeiro lote. O filtro roda de
 * verdade nos {@link AMOSTRA} registros mais recentes, e o tempo é projetado para o total. É uma
 * aproximação: varia com o uso do servidor e com o que já está na memória do banco.
 *
 * Os filtros já devem ter passado por `sanitizarFiltro`.
 *
 * @returns `total`: registros que o banco precisa examinar; `ms`: tempo estimado.
 */
export async function estimarFiltro(entidadeId: bigint, lista_campo: CampoEntidade[], filtro: Filtro, lista_layout: LayoutPreenchimento[]) {
  // O período de cadastro tem índice: os registros fora dele nem são lidos.
  const periodo = filtro.periodo?.coluna === 'criado_em' ? filtro.periodo : null;
  const where = sqlFiltro(entidadeId, { ...filtroCondicao([]), periodo, registros: filtro.registros }, lista_campo);
  const [contagem] = await prisma.$queryRaw<{ total: unknown }[]>`SELECT COUNT(*) AS total FROM registro r WHERE ${where}`;
  const total = Number(String(contagem?.total ?? 0));

  if (!total) return { total: 0, ms: 0 };

  const inicio = performance.now();
  const [corte] = await prisma.$queryRaw<{ id: bigint }[]>`
    SELECT r.id FROM registro r WHERE ${where} ORDER BY r.id DESC LIMIT 1 OFFSET ${Math.min(total, AMOSTRA) - 1}`;
  /** Tempo de ir ao banco e voltar, que não cresce com a quantidade de registros. */
  const fixo = performance.now() - inicio;

  const inicioFiltro = performance.now();
  const lista_encontrado = await listarRegistroFiltrado(prisma, entidadeId, lista_campo, filtro, corte ? BigInt(corte.id) : null);
  const amostra = performance.now() - inicioFiltro;

  const inicioLinha = performance.now();
  const lista_linha = await montarLinha(
    lista_encontrado.slice(0, AMOSTRA_LINHA).map((linha) => linha.id),
    lista_campo,
    lista_layout,
    SEM_FLUXO
  );
  const carga = performance.now() - inicioLinha;

  const campoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo]));
  const peloIndice =
    (!!filtro.periodo && usaIndice(campoPorChave.get(filtro.periodo.coluna), 'entre')) ||
    filtro.condicoes.some((condicao) => usaIndice(campoPorChave.get(condicao.chave), condicao.op));
  // Pelo índice, o custo já é quase o mesmo com ou sem a amostra: não se multiplica.
  const proporcao = peloIndice ? 1 : Math.max(1, total / AMOSTRA);
  const tamanhoLinha = lista_encontrado.reduce((soma, linha) => soma + linha.tamanho + TAMANHO_LINHA, 0) / (lista_encontrado.length || 1);
  /** Linhas do primeiro lote: o que for encontrado, até a trava de tamanho. */
  const totalLinha = Math.min(lista_encontrado.length * Math.max(1, total / AMOSTRA), LIMITE_LOTE / tamanhoLinha);

  return {
    total,
    ms: fixo + Math.max(0, amostra - fixo) * proporcao + (lista_linha.length ? fixo + Math.max(0, carga - fixo) * (totalLinha / lista_linha.length) : 0),
  };
}

/** Alguma coisa no formulário pode deixar um registro salvo em desacordo? */
const temRegra = (layout: LayoutPreenchimento) => layout.lista_linha.flat().some((campo) => campo.obrigatorio || campo.lista_regra.length);

/** Pendências do registro neste formulário, pela chave do campo. O que veio de um fluxo só se corrige na origem: não conta aqui. */
const pendenciaLayout = (registro: RegistroCompleto, layout: LayoutPreenchimento) =>
  pendenciaRegistro(
    layout.lista_linha.flat().filter((campo) => !registro.lista_chave_travada.includes(campo.chave)),
    registro.valorPorChave,
    registro.objetoPorChave,
    [hoje(), ...registro.lista_dia]
  );

/**
 * Registros em desacordo com o formulário. A conferência usa as mesmas funções da validação
 * (não é traduzida para SQL): o que o filtro mostra é exatamente o que o formulário recusaria.
 */
async function listarIdPendente(db: Banco, lista_id: bigint[], lista_campo: CampoEntidade[], layout: LayoutPreenchimento, fluxo: FluxoEntidade) {
  const lista_id_pendente: bigint[] = [];

  if (!temRegra(layout)) return lista_id_pendente;

  for await (const pedaco of lerRegistroCompleto(lista_id, lista_campo, db, fluxo))
    for (const registro of pedaco) if (Object.keys(pendenciaLayout(registro, layout)).length) lista_id_pendente.push(registro.id);

  return lista_id_pendente;
}

/** Até este tamanho, as pendências da entidade inteira são contadas a cada abertura da tela. */
const LIMITE_CONTAGEM_PENDENCIA = 5_000;

/**
 * Quantos registros da entidade (de qualquer período) têm pendências em cada formulário.
 *
 * @returns `null` em entidades grandes, onde contar a cada abertura custaria caro; o filtro continua funcionando.
 */
export async function contarPendencia(
  entidadeId: bigint,
  lista_campo: CampoEntidade[],
  lista_layout: LayoutPreenchimento[],
  fluxo: FluxoEntidade
): Promise<Record<string, number> | null> {
  const totalPorLayout = Object.fromEntries(lista_layout.map((layout) => [chaveLayout(layout), 0]));
  const lista_layout_regra = lista_layout.filter(temRegra);

  if (!lista_layout_regra.length) return totalPorLayout;

  const lista_registro = await prisma.registro.findMany({ where: { Entidade_id: entidadeId }, select: { id: true }, take: LIMITE_CONTAGEM_PENDENCIA + 1 });

  if (lista_registro.length > LIMITE_CONTAGEM_PENDENCIA) return null;

  for await (const pedaco of lerRegistroCompleto(
    lista_registro.map((registro) => registro.id),
    lista_campo,
    prisma,
    fluxo
  ))
    for (const registro of pedaco)
      for (const layout of lista_layout_regra) if (Object.keys(pendenciaLayout(registro, layout)).length) totalPorLayout[chaveLayout(layout)]++;

  return totalPorLayout;
}

/** Registro com os valores dos campos visíveis e o registro escolhido em cada relacionamento. */
export type RegistroCompleto = {
  id: bigint;
  valorPorChave: Record<string, unknown>;
  relacionamentoPorChave: RegistroTabela['relacionamentoPorChave'];
  /** Valores do registro escolhido em cada relacionamento, para conferir regras. Não vai para a tela. */
  objetoPorChave: Record<string, Record<string, unknown>>;
  criado_em: Date;
  atualizado_em: Date;
  /** Nome da última pessoa que cadastrou ou alterou o registro. */
  atualizado_por: string;
  /** Dias em que foi cadastrado e alterado pela última vez. */
  lista_dia: string[];
  /** Fluxo que criou o registro e as colunas que ele preenche; e as entidades para onde ele foi enviado. */
  fluxo: string | null;
  lista_chave_travada: string[];
  enviadoPara: string;
};

const SEM_FLUXO: FluxoEntidade = { lista_entrada: [], lista_saida: [] };

/**
 * Busca os registros por inteiro, na ordem dos IDs, em pedaços de {@link PEDACO} (para não
 * montar listas `IN` enormes nem segurar tudo de uma vez ao exportar).
 *
 * @param fluxo Fluxos da entidade; sem eles, a ligação dos registros com outras entidades não é lida.
 */
export async function* lerRegistroCompleto(
  lista_id: bigint[],
  lista_campo: CampoEntidade[],
  db: Banco = prisma,
  { lista_entrada, lista_saida }: FluxoEntidade = SEM_FLUXO
): AsyncGenerator<RegistroCompleto[]> {
  const lista_chave_simples = lista_campo.filter((campo) => campo.tipo !== 'relacionamento').map((campo) => campo.chave);
  const chavePorCampo = new Map(lista_campo.map((campo) => [campo.id, campo.chave]));
  const lista_destino = [...new Set(lista_campo.flatMap((campo) => (campo.Entidade_destino_id ? [campo.Entidade_destino_id] : [])))];
  const exibicao = await chaveExibicao(lista_destino, db);
  const travadaPorFluxo = new Map(lista_entrada.map((fluxo) => [fluxo.id, fluxo.lista_chave]));
  const destinoPorFluxo = new Map(lista_saida.map((fluxo) => [fluxo.id, fluxo.nome]));

  for (let inicio = 0; inicio < lista_id.length; inicio += PEDACO) {
    const pedaco = lista_id.slice(inicio, inicio + PEDACO);
    const lista_registro = await db.registro.findMany({
      where: { id: { in: pedaco } },
      select: {
        id: true,
        dados: true,
        criado_em: true,
        atualizado_em: true,
        atualizador: { select: { nome: true } },
        lista_relacionamento: {
          where: { Campo_entidade_id: { in: [...chavePorCampo.keys()] } },
          orderBy: { ordem: 'asc' },
          select: { Campo_entidade_id: true, Registro_destino_id: true, destino: { select: { Entidade_id: true, dados: true } } },
        },
        recebimento: lista_entrada.length ? { select: { Fluxo_id: true } } : false,
        lista_envio: lista_saida.length ? { orderBy: { Fluxo_id: 'asc' }, select: { Fluxo_id: true } } : false,
      },
    });
    const porId = new Map(lista_registro.map((registro) => [registro.id, registro]));

    // Na ordem pedida; um registro apagado no meio do caminho simplesmente não aparece.
    yield pedaco.flatMap((id) => {
      const registro = porId.get(id);

      if (!registro) return [];

      const dados = lerDados(registro.dados);
      const relacionamentoPorChave: RegistroTabela['relacionamentoPorChave'] = {};
      const objetoPorChave: RegistroCompleto['objetoPorChave'] = {};

      for (const vinculo of registro.lista_relacionamento) {
        const chave = chavePorCampo.get(vinculo.Campo_entidade_id)!;
        const destino = vinculo.destino;

        // Campo com um registro só: vale o primeiro vínculo.
        if (relacionamentoPorChave[chave]) continue;

        objetoPorChave[chave] = lerDados(destino.dados);
        relacionamentoPorChave[chave] = {
          id: vinculo.Registro_destino_id.toString(),
          rotulo: rotuloRegistro(vinculo.Registro_destino_id, destino.dados, exibicao.get(destino.Entidade_id)),
        };
      }

      const fluxo = registro.recebimento?.Fluxo_id.toString() ?? null;

      return [
        {
          id: registro.id,
          // Só campos visíveis: valores de campos ocultos não saem do servidor.
          valorPorChave: Object.fromEntries(lista_chave_simples.filter((chave) => chave in dados).map((chave) => [chave, dados[chave]])),
          relacionamentoPorChave,
          objetoPorChave,
          criado_em: registro.criado_em,
          atualizado_em: registro.atualizado_em,
          atualizado_por: registro.atualizador.nome,
          lista_dia: [...new Set([hoje(registro.criado_em), hoje(registro.atualizado_em)])],
          fluxo,
          lista_chave_travada: (fluxo && travadaPorFluxo.get(fluxo)) || [],
          enviadoPara: (registro.lista_envio ?? []).map((envio) => destinoPorFluxo.get(envio.Fluxo_id.toString()) ?? '').join(', '),
        },
      ];
    });
  }
}

/** Monta as linhas da tabela (na ordem dos IDs), com os nomes dos registros relacionados e as pendências em cada formulário. */
async function montarLinha(
  lista_id: bigint[],
  lista_campo: CampoEntidade[],
  lista_layout: LayoutPreenchimento[],
  fluxo: FluxoEntidade
): Promise<RegistroTabela[]> {
  const lista_linha: RegistroTabela[] = [];
  const lista_layout_regra = lista_layout.filter(temRegra);

  for await (const pedaco of lerRegistroCompleto(lista_id, lista_campo, prisma, fluxo))
    for (const registro of pedaco)
      lista_linha.push({
        id: registro.id.toString(),
        valorPorChave: registro.valorPorChave,
        relacionamentoPorChave: registro.relacionamentoPorChave,
        criadoEm: formatarDataHora(registro.criado_em),
        atualizadoEm: formatarDataHora(registro.atualizado_em),
        instanteCriacao: registro.criado_em.getTime(),
        instanteAtualizacao: registro.atualizado_em.getTime(),
        atualizadoPor: registro.atualizado_por,
        lista_dia: registro.lista_dia,
        pendenciaPorLayout: Object.fromEntries(
          lista_layout_regra
            .map((layout) => [chaveLayout(layout), pendenciaLayout(registro, layout)] as const)
            .filter(([, pendencia]) => Object.keys(pendencia).length)
        ),
        fluxo: registro.fluxo,
        enviadoPara: registro.enviadoPara,
      });

  return lista_linha;
}

/** Uma linha da tabela com os valores e as pendências de agora, ou `null` se o registro não existe mais. */
export async function carregarRegistro(
  entidadeId: bigint,
  registroId: bigint,
  lista_campo: CampoEntidade[],
  lista_layout: LayoutPreenchimento[]
): Promise<RegistroTabela | null> {
  const [registro] = await montarLinha([registroId], lista_campo, lista_layout, await listarFluxoEntidade(entidadeId));

  return registro ?? null;
}

/** Nomes dos registros escolhidos nos filtros "é um de", para exibir na tela (por ID). */
export async function rotularFiltro(filtro: Filtro, lista_campo: CampoEntidade[]): Promise<Record<string, string>> {
  const campoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo]));
  const lista_pedido = filtro.condicoes.flatMap((condicao) => {
    const destino = campoPorChave.get(condicao.chave)?.Entidade_destino_id;

    return condicao.op === 'algum_de' && destino ? (condicao.ids ?? []).map((id) => ({ id: BigInt(id), destino })) : [];
  });

  if (!lista_pedido.length) return {};

  const exibicao = await chaveExibicao([...new Set(lista_pedido.map((pedido) => pedido.destino))]);
  const lista_registro = await prisma.registro.findMany({
    // Só registros das entidades de destino dos campos: um ID qualquer na URL não revela nada.
    where: { OR: lista_pedido.map((pedido) => ({ id: pedido.id, Entidade_id: pedido.destino })) },
    select: { id: true, Entidade_id: true, dados: true },
  });

  return Object.fromEntries(
    lista_registro.map((registro) => [registro.id.toString(), rotuloRegistro(registro.id, registro.dados, exibicao.get(registro.Entidade_id))])
  );
}

/** Regras de formatação das colunas visíveis da entidade, na ordem de aplicação. */
export async function listarRegraFormatacao(entidadeId: bigint): Promise<RegraFormatacao[]> {
  const lista_regra = await prisma.regra_formatacao.findMany({
    where: { campo_entidade: { Entidade_id: entidadeId, excluido_em: null } },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    select: { operador: true, valor: true, valor2: true, cor: true, negrito: true, campo_entidade: { select: { chave: true } } },
  });

  return lista_regra.map(({ campo_entidade, ...regra }) => ({ ...regra, chave: campo_entidade.chave }) as RegraFormatacao);
}

/**
 * IDs dos registros de uma seleção em massa, do mais recente ao mais antigo, sempre da
 * própria entidade (IDs de outras entidades são descartados). Na seleção por filtros,
 * `mudou` indica que o número de registros não é mais o que a pessoa viu.
 */
export async function resolverSelecao(db: Banco, entidadeId: bigint, lista_campo: CampoEntidade[], selecao: Selecao) {
  if ('filtro' in selecao) {
    const lista_id = (await listarRegistroFiltrado(db, entidadeId, lista_campo, sanitizarFiltro(selecao.filtro, lista_campo))).map((linha) => linha.id);

    return { lista_id, mudou: lista_id.length !== selecao.esperado };
  }

  const lista_pedido = [...new Set(selecao.lista_id)].map(BigInt);
  const lista_id: bigint[] = [];

  for (let inicio = 0; inicio < lista_pedido.length; inicio += PEDACO) {
    const lista_linha = await db.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM registro WHERE Entidade_id = ${entidadeId} AND id IN (${Prisma.join(lista_pedido.slice(inicio, inicio + PEDACO))})`;

    lista_id.push(...lista_linha.map((linha) => BigInt(linha.id)));
  }

  return { lista_id: lista_id.sort((a, b) => (a < b ? 1 : -1)), mudou: false };
}
