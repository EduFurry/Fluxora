import { idSchema, textoOpcional } from '@/lib/schemas/comum';
import { z } from 'zod';

/** Cores da pasta. As classes de cada uma ficam em `PastaIcone`. */
export const LISTA_COR_AREA = ['amarelo', 'laranja', 'vermelho', 'rosa', 'roxo', 'azul', 'verde', 'cinza'] as const;

export type CorArea = (typeof LISTA_COR_AREA)[number];

export const ehCorArea = (valor: string): valor is CorArea => (LISTA_COR_AREA as readonly string[]).includes(valor);

export const novaAreaSchema = z.object({
  nome: z.string('Informe o nome da área.').trim().min(1, 'Informe o nome da área.').max(150, 'Nome muito longo (máx. 150 caracteres).'),
  descricao: textoOpcional(2000, 'Descrição muito longa (máx. 2000 caracteres).'),
});

export const edicaoAreaSchema = novaAreaSchema.extend({ cor: z.enum(LISTA_COR_AREA, 'Cor inválida.') });

export const favoritarAreaSchema = z.object({ Espaco_trabalho_id: idSchema, favorita: z.boolean() });
