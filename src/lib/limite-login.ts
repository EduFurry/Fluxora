import 'server-only';

import { prisma } from '@/lib/prisma';
import { createHash } from 'node:crypto';

/**
 * Proteção do login contra adivinhação de senha e sobrecarga.
 *
 * - **Tentativas:** as recusas ficam no banco, então valem para todos os processos e continuam
 *   depois de reiniciar. Passado o limite, novas tentativas são recusadas sem conferir a senha.
 * - **Fila:** poucas senhas são conferidas ao mesmo tempo (cada uma ocupa 128 MiB).
 */

/** Tempo em que uma recusa conta. Também é a espera máxima de quem passou do limite. */
export const JANELA_TENTATIVA = 15 * 60_000;

/**
 * Recusas aceitas na janela, por:
 * - `contaIp`: mesma conta e mesmo IP. É o menor: quem erra não bloqueia a conta para os outros;
 * - `conta`: qualquer IP. Vale mesmo para quem troca ou forja o IP;
 * - `ip`: qualquer conta. É o maior: um escritório inteiro costuma sair pelo mesmo IP.
 */
const MAXIMO = { contaIp: 5, conta: 20, ip: 50 };

/** O e-mail já chega normalizado pelo `loginSchema`. */
const hashEmail = (email: string) => createHash('sha256').update(email).digest('hex');

/** A conta ou o IP passou do limite? Conta igual para e-mails que não existem, para não revelar quais existem. */
export async function loginBloqueado(email: string, ip: string | null) {
  const email_hash = hashEmail(email);
  const lista_tentativa = await prisma.tentativa_login.findMany({
    where: { criado_em: { gt: new Date(Date.now() - JANELA_TENTATIVA) }, OR: [{ email_hash }, ...(ip ? [{ ip }] : [])] },
    select: { email_hash: true, ip: true },
  });
  const daConta = (tentativa: { email_hash: string }) => tentativa.email_hash === email_hash;
  // Sem IP não há como separar as pessoas, e contar todas juntas bloquearia a empresa: vale só o limite da conta.
  const lista_ip = ip ? lista_tentativa.filter((tentativa) => tentativa.ip === ip) : [];

  return lista_tentativa.filter(daConta).length >= MAXIMO.conta || lista_ip.length >= MAXIMO.ip || lista_ip.filter(daConta).length >= MAXIMO.contaIp;
}

export async function registrarRecusa(email: string, ip: string | null) {
  await prisma.tentativa_login.create({ data: { email_hash: hashEmail(email), ip } });
}

/**
 * Depois de um login certo, esquece os erros da pessoa e apaga os que já não contam. Os erros do
 * mesmo IP em outras contas ficam: senão, quem tem uma conta zeraria o limite entrando nela.
 */
export async function esquecerRecusa(email: string, ip: string | null) {
  await prisma.tentativa_login.deleteMany({
    where: { OR: [{ email_hash: hashEmail(email), ip }, { criado_em: { lt: new Date(Date.now() - JANELA_TENTATIVA) } }] },
  });
}

const MAXIMO_SIMULTANEO = 2;
const MAXIMO_ESPERA = 20;

let emAndamento = 0;
const lista_espera: (() => void)[] = [];

/**
 * Executa a tarefa quando houver vaga. Protege só este processo, que é onde a memória é gasta.
 *
 * @returns O resultado da tarefa, ou `null` se a fila já estiver cheia.
 */
export async function naFila<T>(tarefa: () => Promise<T>): Promise<T | null> {
  if (emAndamento < MAXIMO_SIMULTANEO) emAndamento++;
  else {
    if (lista_espera.length >= MAXIMO_ESPERA) return null;

    // Quem termina passa a própria vaga adiante: `emAndamento` não muda.
    await new Promise<void>((liberar) => lista_espera.push(liberar));
  }

  try {
    return await tarefa();
  } finally {
    const proximo = lista_espera.shift();

    if (proximo) proximo();
    else emAndamento--;
  }
}
