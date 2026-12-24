import { hoje, mesDe } from '@/lib/datas';
import { dataValida, lerNumero } from '@/lib/formatos';
import { ehData, ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import { z } from 'zod';

/**
 * Filtros da tabela de registros. Ficam na URL (parâmetro {@link PARAMETRO_FILTROS}) e são
 * aplicados no banco. Sem o parâmetro vale o padrão: registros cadastrados no mês atual.
 */

/** Colunas de data do próprio registro, que podem ser usadas no período. */
export const COLUNAS_SISTEMA = { criado_em: 'Cadastrado em', atualizado_em: 'Atualizado em' } as const;

export type ColunaSistema = keyof typeof COLUNAS_SISTEMA;

export const ehColunaSistema = (coluna: string): coluna is ColunaSistema => coluna in COLUNAS_SISTEMA;

export const OPERADORES_FILTRO = ['contem', 'nao_contem', 'igual', 'entre', 'sim', 'nao', 'algum_de', 'vazio', 'preenchido'] as const;

export type OperadorFiltro = (typeof OPERADORES_FILTRO)[number];

export const ROTULOS_OPERADOR_FILTRO: Record<OperadorFiltro, string> = {
  contem: 'contém',
  nao_contem: 'não contém',
  igual: 'é igual a',
  entre: 'entre',
  sim: 'é Sim',
  nao: 'é Não',
  algum_de: 'é um de',
  vazio: 'está vazio',
  preenchido: 'está preenchido',
};

export const OPERADORES_FILTRO_POR_TIPO: Record<TipoCampo, OperadorFiltro[]> = {
  texto: ['contem', 'nao_contem', 'igual', 'vazio', 'preenchido'],
  texto_longo: ['contem', 'nao_contem', 'vazio', 'preenchido'],
  numero: ['entre', 'igual', 'vazio', 'preenchido'],
  moeda: ['entre', 'igual', 'vazio', 'preenchido'],
  percentual: ['entre', 'igual', 'vazio', 'preenchido'],
  data: ['entre', 'igual', 'vazio', 'preenchido'],
  data_hora: ['entre', 'igual', 'vazio', 'preenchido'],
  booleano: ['sim', 'nao'],
  relacionamento: ['algum_de', 'vazio', 'preenchido'],
};

/** Máximo de registros escolhidos num filtro "é um de". */
export const MAXIMO_IDS_FILTRO = 50;

const condicaoSchema = z.object({
  chave: z.string().max(36),
  op: z.enum(OPERADORES_FILTRO),
  valor: z.string().max(255).optional(),
  valor2: z.string().max(255).optional(),
  ids: z
    .array(z.string().regex(/^[1-9]\d{0,18}$/))
    .max(MAXIMO_IDS_FILTRO)
    .optional(),
});

export type CondicaoFiltro = z.infer<typeof condicaoSchema>;

const dataSchema = z.string().refine(dataValida);

const periodoSchema = z.object({ coluna: z.string().max(36), de: dataSchema.nullable(), ate: dataSchema.nullable() });

export type PeriodoFiltro = z.infer<typeof periodoSchema>;

export const filtrosSchema = z.object({
  periodo: periodoSchema.nullable(),
  condicoes: z.array(condicaoSchema).max(20),
  /** Só registros em desacordo com as regras deste formulário (ID, ou `padrao` sem formulário). */
  pendencias: z.string().max(20).nullable().default(null),
});

export type Filtros = z.infer<typeof filtrosSchema>;

export const PARAMETRO_FILTROS = 'filtros';

/** Período padrão: o mês atual pela data de cadastro. */
export const filtrosPadrao = (dia = hoje()): Filtros => ({ periodo: { coluna: 'criado_em', ...mesDe(dia) }, condicoes: [], pendencias: null });

/** Todas as pendências de um formulário, de qualquer período. */
export const filtrosDePendencias = (formulario: string): Filtros => ({ periodo: null, condicoes: [], pendencias: formulario });

/** Lê os filtros da URL; `null` se ausentes ou inválidos (vale o padrão). */
export function decodificarFiltros(texto: string | undefined): Filtros | null {
  if (!texto) return null;

  try {
    const resultado = filtrosSchema.safeParse(JSON.parse(texto));

    return resultado.success ? resultado.data : null;
  } catch {
    return null;
  }
}

/** Condição com o que precisa para ser aplicada (ex.: "entre" com ao menos um limite válido). */
export function condicaoCompleta(condicao: CondicaoFiltro, tipo: TipoCampo) {
  const preenchido = (valor?: string) => !!valor?.trim();
  const valido = (valor?: string) => (ehNumerico(tipo) ? lerNumero(valor ?? '', tipo) !== null : ehData(tipo) ? dataValida(valor ?? '') : preenchido(valor));

  switch (condicao.op) {
    case 'entre':
      return (
        (preenchido(condicao.valor) || preenchido(condicao.valor2)) && [condicao.valor, condicao.valor2].every((valor) => !preenchido(valor) || valido(valor))
      );
    case 'igual':
    case 'contem':
    case 'nao_contem':
      return valido(condicao.valor);
    case 'algum_de':
      return !!condicao.ids?.length;
    default:
      return true;
  }
}

/**
 * Mantém só o que pode ser aplicado: colunas visíveis, operadores do tipo da coluna e
 * condições completas. Usado no servidor (nunca confiar na URL) e na tela.
 */
export function sanitizarFiltros(filtros: Filtros, colunas: { chave: string; tipo: TipoCampo }[]): Filtros {
  const tipoPorChave = new Map(colunas.map((coluna) => [coluna.chave, coluna.tipo]));
  const { periodo } = filtros;
  const periodoValido =
    periodo && (periodo.de || periodo.ate) && (ehColunaSistema(periodo.coluna) || ehData(tipoPorChave.get(periodo.coluna) ?? 'texto')) ? periodo : null;

  return {
    periodo: periodoValido,
    condicoes: filtros.condicoes.filter((condicao) => {
      const tipo = tipoPorChave.get(condicao.chave);

      return !!tipo && OPERADORES_FILTRO_POR_TIPO[tipo].includes(condicao.op) && condicaoCompleta(condicao, tipo);
    }),
    pendencias: filtros.pendencias,
  };
}

/** Os mesmos filtros (para saber se há algo a aplicar). */
export const mesmosFiltros = (a: Filtros, b: Filtros) => JSON.stringify(a) === JSON.stringify(b);
