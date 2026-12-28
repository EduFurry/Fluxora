import { z } from 'zod';

/**
 * E-mail em minúsculas e só com ASCII. O banco compara sem diferenciar maiúsculas nem acentos: sem
 * esta regra, "á" no lugar de "a" acharia a mesma conta e escaparia do limite de tentativas.
 */
export const emailSchema = z
  .string('Informe o e-mail.')
  .trim()
  .toLowerCase()
  .min(1, 'Informe o e-mail.')
  .max(255, 'E-mail muito longo.')
  .pipe(z.email('E-mail inválido.'));

const TAMANHO_MAXIMO_SENHA = 1024;

export const loginSchema = z.object(
  { email: emailSchema, senha: z.string('Informe a senha.').min(1, 'Informe a senha.').max(TAMANHO_MAXIMO_SENHA, 'Senha muito longa.') },
  'Requisição inválida.'
);

export type LoginInput = z.infer<typeof loginSchema>;

/** Regras de quem cadastra usuários (`scripts/usuario.mjs`). O login não confere o tamanho mínimo: senhas antigas continuam valendo. */
export const nomeSchema = z.string('Informe o nome.').trim().min(1, 'Informe o nome.').max(150, 'O nome pode ter no máximo 150 caracteres.');

export const senhaNovaSchema = z.string().min(12, 'A senha precisa ter ao menos 12 caracteres.').max(TAMANHO_MAXIMO_SENHA, 'Senha muito longa.');
