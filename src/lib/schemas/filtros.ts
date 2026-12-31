import { hoje, mesDe } from '@/lib/datas';
import { dataValida, lerNumero } from '@/lib/formatos';
import { CHAVE_OPCAO, ehData, ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import { z } from 'zod';

/**
 * Filtros da tabela de registros. Ficam na URL (parâmetro {@link PARAMETRO_FILTRO}) e são
 * aplicados no banco. Sem o parâmetro vale o padrão: registros cadastrados no mês atual.
 */

/** Colunas de data do próprio registro, que podem ser usadas no período. */
export const COLUNA_SISTEMA = { criado_em: 'Cadastrado em', atualizado_em: 'Atualizado em' } as const;

export type ColunaSistema = keyof typeof COLUNA_SISTEMA;

export const ehColunaSistema = (coluna: string): coluna is ColunaSistema => Object.hasOwn(COLUNA_SISTEMA, coluna);

export const LISTA_OPERADOR_FILTRO = ['contem', 'nao_contem', 'igual', 'entre', 'algum_de', 'nenhum_de', 'vazio', 'preenchido'] as const;

export type OperadorFiltro = (typeof LISTA_OPERADOR_FILTRO)[number];

export const ROTULO_OPERADOR_FILTRO: Record<OperadorFiltro, string> = {
  contem: 'contém',
  nao_contem: 'não contém',
  igual: 'é igual a',
  entre: 'entre',
  algum_de: 'é um de',
  nenhum_de: 'não é nenhum de',
  vazio: 'está vazio',
  preenchido: 'está preenchido',
};

export const OPERADOR_FILTRO_POR_TIPO: Record<TipoCampo, OperadorFiltro[]> = {
  texto: ['contem', 'nao_contem', 'igual', 'vazio', 'preenchido'],
  texto_longo: ['contem', 'nao_contem', 'vazio', 'preenchido'],
  numero: ['entre', 'igual', 'vazio', 'preenchido'],
  moeda: ['entre', 'igual', 'vazio', 'preenchido'],
  percentual: ['entre', 'igual', 'vazio', 'preenchido'],
  data: ['entre', 'igual', 'vazio', 'preenchido'],
  data_hora: ['entre', 'igual', 'vazio', 'preenchido'],
  opcao: ['algum_de', 'nenhum_de', 'vazio', 'preenchido'],
  relacionamento: ['algum_de', 'vazio', 'preenchido'],
};

/** Máximo de registros (ou opções) escolhidos num filtro "é um de". */
export const MAXIMO_ID_FILTRO = 50;

const ID_REGISTRO = /^[1-9]\d{0,18}$/;

export const condicaoSchema = z.object({
  chave: z.string().max(36),
  op: z.enum(LISTA_OPERADOR_FILTRO),
  valor: z.string().max(255).optional(),
  valor2: z.string().max(255).optional(),
  /** IDs dos registros, nos objetos; chaves das opções, nas listas de opções. */
  ids: z.array(z.string().max(36)).max(MAXIMO_ID_FILTRO).optional(),
});

export type CondicaoFiltro = z.infer<typeof condicaoSchema>;

const dataSchema = z.string().refine(dataValida);

const periodoSchema = z.object({ coluna: z.string().max(36), de: dataSchema.nullable(), ate: dataSchema.nullable() });

export type PeriodoFiltro = z.infer<typeof periodoSchema>;

export const filtroSchema = z.object({
  periodo: periodoSchema.nullable(),
  condicoes: z.array(condicaoSchema).max(20),
  /** Só registros em desacordo com as regras deste formulário (ID, ou `padrao` sem formulário). */
  pendencias: z.string().max(20).nullable().default(null),
  /**
   * Só estes registros, os de uma notificação: `12.45.78`. Um texto, e não uma lista, porque a URL
   * inteira volta nos cabeçalhos das requisições: aspas e vírgulas ocupariam o triplo.
   */
  registros: z
    .string()
    .regex(/^[1-9]\d{0,18}(\.[1-9]\d{0,18})*$/)
    .max(4_000)
    .nullable()
    .default(null),
});

export type Filtro = z.infer<typeof filtroSchema>;

export const PARAMETRO_FILTRO = 'filtros';

/** Só estas condições, em qualquer período. */
export const filtroCondicao = (condicoes: CondicaoFiltro[]): Filtro => ({ periodo: null, condicoes, pendencias: null, registros: null });

/** Período padrão: o mês atual pela data de cadastro. */
export const filtroPadrao = (dia = hoje()): Filtro => ({ ...filtroCondicao([]), periodo: { coluna: 'criado_em', ...mesDe(dia) } });

/** Todas as pendências de um formulário, de qualquer período. */
export const filtroPendencia = (formulario: string): Filtro => ({ ...filtroCondicao([]), pendencias: formulario });

/** Máximo de registros num filtro, para a URL não passar do que os servidores aceitam. */
export const MAXIMO_REGISTRO_FILTRO = 200;

/** Só estes registros, de qualquer período. */
export const filtroRegistro = (lista_id: string[]): Filtro => ({
  ...filtroCondicao([]),
  registros: lista_id.slice(0, MAXIMO_REGISTRO_FILTRO).join('.') || null,
});

export const listarIdFiltro = ({ registros }: Filtro) => registros?.split('.') ?? [];

/** Lê os filtros da URL; `null` se ausentes ou inválidos (vale o padrão). */
export function decodificarFiltro(texto: string | undefined): Filtro | null {
  if (!texto) return null;

  try {
    const resultado = filtroSchema.safeParse(JSON.parse(texto));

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
    case 'nenhum_de':
      return !!condicao.ids?.length && condicao.ids.every((id) => (tipo === 'opcao' ? CHAVE_OPCAO : ID_REGISTRO).test(id));
    default:
      return true;
  }
}

/**
 * Mantém só o que pode ser aplicado: colunas visíveis, operadores do tipo da coluna e
 * condições completas. Usado no servidor (nunca confiar na URL) e na tela.
 */
export function sanitizarFiltro(filtro: Filtro, lista_coluna: { chave: string; tipo: TipoCampo }[]): Filtro {
  const tipoPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna.tipo]));
  const { periodo } = filtro;
  const periodoValido =
    periodo && (periodo.de || periodo.ate) && (ehColunaSistema(periodo.coluna) || ehData(tipoPorChave.get(periodo.coluna) ?? 'texto')) ? periodo : null;

  return {
    periodo: periodoValido,
    condicoes: filtro.condicoes.filter((condicao) => {
      const tipo = tipoPorChave.get(condicao.chave);

      return !!tipo && OPERADOR_FILTRO_POR_TIPO[tipo].includes(condicao.op) && condicaoCompleta(condicao, tipo);
    }),
    pendencias: filtro.pendencias,
    registros: filtro.registros,
  };
}

/** Os mesmos filtros (para saber se há algo a aplicar). */
export const mesmoFiltro = (a: Filtro, b: Filtro) => JSON.stringify(a) === JSON.stringify(b);
