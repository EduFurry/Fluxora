import { idSchema } from '@/lib/schemas/comum';
import { z } from 'zod';

export const LISTA_PERMISSAO = ['leitura', 'edicao'] as const;

export type Permissao = (typeof LISTA_PERMISSAO)[number];

export const ROTULO_PERMISSAO: Record<Permissao, string> = { leitura: 'Pode ver', edicao: 'Pode editar' };

/** O que está sendo compartilhado. A área tem permissão à escolha; entidade é sempre leitura e formulário, sempre edição. */
export const alvoSchema = z.object({ tipo: z.enum(['area', 'entidade', 'formulario']), id: idSchema });

export type AlvoCompartilhamento = z.input<typeof alvoSchema>;

export const compartilharSchema = z.object({ alvo: alvoSchema, Usuario_id: idSchema, permissao: z.enum(LISTA_PERMISSAO).default('leitura') });

export const removerCompartilhamentoSchema = compartilharSchema.omit({ permissao: true });

export const TAMANHO_MINIMO_BUSCA = 2;

export const buscaUsuarioSchema = z.string().trim().min(TAMANHO_MINIMO_BUSCA).max(100);
