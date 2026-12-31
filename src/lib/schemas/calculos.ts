import { z } from 'zod';

/**
 * Como o valor de uma coluna é calculado. Fica em `campo_entidade.configuracao`, junto com o formato;
 * ausente = as pessoas preenchem a coluna. As contas estão em `src/lib/calculos.ts`.
 *
 * - **soma** (tipos numéricos): total de uma coluna dos registros de outra entidade que apontam para
 *   este por um objeto. Numa dívida, a soma dos pagamentos dela.
 * - **condições** (lista de opções): a opção do primeiro caso que o registro cumpre por inteiro.
 *
 * Este arquivo não importa outros schemas: `entidades.ts` depende dele, e os demais dependem de `entidades.ts`.
 */

const chaveSchema = z.string().max(40);
const valorSchema = z.string().trim().max(255, 'Valor de condição muito longo (máx. 255).').nullish();

const condicaoSchema = z.object({
  /** Coluna da própria entidade. */
  chave: chaveSchema,
  /** Conferido com o tipo da coluna ao salvar (`normalizarCondicao`). */
  operador: z.string().max(20),
  valor: valorSchema,
  valor2: valorSchema,
  /** Compara com o valor desta outra coluna, em vez de com `valor`. */
  coluna: chaveSchema.nullish(),
});

export const MAXIMO_CONDICAO_CASO = 10;

const casoSchema = z.object({
  opcao: chaveSchema,
  lista_condicao: z.array(condicaoSchema).max(MAXIMO_CONDICAO_CASO, `Máximo de ${MAXIMO_CONDICAO_CASO} condições por opção.`),
});

export const calculoSchema = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('soma'),
    /** Objeto da outra entidade que aponta para esta. */
    campo: chaveSchema,
    /** Coluna somada, da mesma entidade do objeto. */
    valor: chaveSchema,
  }),
  z.object({
    tipo: z.literal('condicao'),
    lista_caso: z.array(casoSchema).max(50),
    /** Opção de quem não cumpre nenhum caso; `null` = fica vazio. */
    senao: chaveSchema.nullable(),
  }),
]);

export type Calculo = z.infer<typeof calculoSchema>;

export type CalculoCondicao = Extract<Calculo, { tipo: 'condicao' }>;

export type CondicaoCalculo = z.infer<typeof condicaoSchema>;

/** Lê o cálculo guardado em `campo_entidade.configuracao`; `null` = coluna preenchida pelas pessoas. */
export function lerCalculo(configuracao: string | null): Calculo | null {
  try {
    return calculoSchema.parse(JSON.parse(configuracao ?? '{}').calculo);
  } catch {
    return null;
  }
}
