import 'server-only';

import { prisma } from '@/lib/prisma';
import { lerIp } from '@/lib/requisicao';
import { SignJWT, jwtVerify } from 'jose';
import { cookies, headers } from 'next/headers';
import { randomUUID } from 'node:crypto';

const segredo = process.env.SESSION_SECRET;
const NOME_COOKIE = process.env.COOKIE_NAME;
const DURACAO_SESSAO = Number(process.env.SESSION_DURATION);

if (!segredo) throw new Error('SESSION_SECRET não foi configurada.');
if (!NOME_COOKIE) throw new Error('COOKIE_NAME não foi configurada.');
if (!Number.isInteger(DURACAO_SESSAO) || DURACAO_SESSAO <= 0) throw new Error('SESSION_DURATION deve ser um número inteiro positivo, em milissegundos.');

const chave = new TextEncoder().encode(segredo);

/**
 * Assina um JWT (HS256) com o `sessionId` no payload.
 *
 * @param sessaoId - ID da sessão a ser embutido no token.
 * @param expiraEm - Momento de expiração do token (o mesmo da sessão e do cookie).
 * @returns JWT assinado.
 */
async function assinarToken(sessaoId: string, expiraEm: Date) {
  return new SignJWT({ sessionId: sessaoId }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(expiraEm).sign(chave);
}

/**
 * Valida e decodifica um JWT, retornando o `sessionId` do payload.
 *
 * @param token - JWT a ser verificado.
 * @returns O `sessionId` ou `null` se o token for inválido/expirado.
 */
async function lerToken(token: string) {
  try {
    const { payload } = await jwtVerify(token, chave, { algorithms: ['HS256'] });

    if (typeof payload.sessionId !== 'string') return null;

    return payload.sessionId;
  } catch {
    return null;
  }
}

/**
 * Cria uma sessão para o usuário: persiste no banco, gera o JWT e
 * grava o cookie `httpOnly` no cliente. Banco, token e cookie usam
 * a mesma expiração, definida por `SESSION_DURATION`. Guarda de onde
 * veio o login e aproveita para apagar as sessões vencidas de todos.
 *
 * @param usuarioId - ID do usuário dono da sessão.
 */
export async function criarSessao(usuarioId: bigint) {
  const expiraEm = new Date(Date.now() + DURACAO_SESSAO);
  const sessaoId = randomUUID();
  const cabecalho = await headers();
  const origem = { ip: lerIp(cabecalho), user_agent: cabecalho.get('user-agent')?.slice(0, 500) };

  await prisma.sessao.deleteMany({ where: { expira_em: { lt: new Date() } } });
  await prisma.sessao.create({ data: { id: sessaoId, Usuario_id: usuarioId, expira_em: expiraEm, ...origem } });

  const token = await assinarToken(sessaoId, expiraEm);
  const cookieStore = await cookies();

  cookieStore.set(NOME_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', expires: expiraEm, sameSite: 'lax', path: '/' });
}

/**
 * Lê o cookie de sessão, valida o JWT e busca a sessão no banco.
 *
 * @returns A sessão (`{ id, Usuario_id, expira_em }`) ou `null` se
 *          não houver cookie, token inválido ou sessão expirada.
 */
export async function lerSessao() {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOME_COOKIE)?.value;

  if (!token) return null;

  const sessaoId = await lerToken(token);

  if (!sessaoId) return null;

  const sessao = await prisma.sessao.findFirst({
    where: { id: sessaoId, expira_em: { gt: new Date() } },
    select: { id: true, Usuario_id: true, expira_em: true },
  });

  return sessao ?? null;
}

/**
 * Remove a sessão atual: apaga o registro no banco (se houver token válido)
 * e limpa o cookie de sessão.
 */
export async function excluirSessao() {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOME_COOKIE)?.value;

  if (token) {
    const sessaoId = await lerToken(token);

    if (sessaoId) await prisma.sessao.deleteMany({ where: { id: sessaoId } });
  }

  cookieStore.delete(NOME_COOKIE);
}
