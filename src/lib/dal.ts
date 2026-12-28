import 'server-only';

import { prisma } from '@/lib/prisma';
import { lerSessao } from '@/lib/session';
import { redirect } from 'next/navigation';
import { cache } from 'react';

/**
 * Verifica a sessão atual e retorna o usuário autenticado.
 *
 * Memoizado por requisição via `cache` do React, evitando consultas
 * repetidas ao banco no mesmo render.
 *
 * @returns O usuário (`{ id, nome, email }`) ou `null` se não houver
 *          sessão válida ou o usuário não existir ou estiver desativado.
 */
export const verificarSessao = cache(async () => {
  const sessao = await lerSessao();

  if (!sessao) return null;

  const usuario = await prisma.usuario.findUnique({ where: { id: sessao.Usuario_id, desativado_em: null }, select: { id: true, nome: true, email: true } });

  if (!usuario) return null;
  else return usuario;
});

/**
 * Garante que há um usuário autenticado; caso contrário, redireciona
 * para `/login`.
 *
 * @returns O usuário autenticado (`{ id, nome, email }`).
 */
export async function exigirSessao() {
  const sessao = await verificarSessao();

  if (!sessao) redirect('/login');

  return sessao;
}
