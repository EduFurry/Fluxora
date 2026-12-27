import { filtroSchema } from '@/lib/schemas/filtros';
import { z } from 'zod';

/**
 * Registros escolhidos na tabela para uma ação em massa:
 * - `lista_id`: marcados um a um, a página ou o lote carregado;
 * - `filtro`: todos os que atendem aos filtros no banco (inclusive os não carregados).
 *   `esperado` é quantos a pessoa viu: na exclusão, se o número mudou, nada é feito.
 */
export const MAXIMO_ID_SELECAO = 50_000;

export const selecaoSchema = z.union([
  z.object({
    lista_id: z
      .array(z.string().regex(/^[1-9]\d{0,18}$/))
      .min(1, 'Nenhum registro selecionado.')
      .max(MAXIMO_ID_SELECAO, 'Seleção grande demais.'),
  }),
  z.object({ filtro: filtroSchema, esperado: z.number().int().min(0) }),
]);

export type Selecao = z.infer<typeof selecaoSchema>;

export const LISTA_FORMATO = ['xlsx', 'csv', 'json'] as const;

export type FormatoExportacao = (typeof LISTA_FORMATO)[number];

export const ROTULO_FORMATO: Record<FormatoExportacao, string> = { xlsx: 'Excel (.xlsx)', csv: 'CSV', json: 'JSON' };

/** Divisores comuns do CSV; também se aceita qualquer outro caractere. */
export const LISTA_DIVISOR = [
  { valor: ';', rotulo: 'Ponto e vírgula ( ; ) — Excel em português' },
  { valor: ',', rotulo: 'Vírgula ( , )' },
  { valor: '\t', rotulo: 'Tabulação' },
  { valor: '|', rotulo: 'Barra vertical ( | )' },
] as const;

export const exportacaoSchema = z.object({
  formato: z.enum(LISTA_FORMATO, 'Formato inválido.'),
  divisor: z
    .string()
    .length(1, 'O divisor precisa ser um único caractere.')
    .refine((divisor) => !/["\r\n]/.test(divisor), 'Aspas e quebras de linha não podem ser divisor.')
    .default(';'),
  /** Colunas na ordem e com os rótulos da tabela (o servidor confere as chaves). */
  lista_coluna: z.array(z.object({ chave: z.string().max(36), nome: z.string().trim().min(1).max(150) })).max(200),
  selecao: selecaoSchema,
});

export type Exportacao = z.input<typeof exportacaoSchema>;
