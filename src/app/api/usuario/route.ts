import { gerarHash, verificarSenha } from '@/lib/argon';
import { esquecerRecusa, JANELA_TENTATIVA, loginBloqueado, naFila, registrarRecusa } from '@/lib/limite-login';
import { limparNotificacao } from '@/lib/notificacoes';
import { prisma } from '@/lib/prisma';
import { lerIp, lerJson } from '@/lib/requisicao';
import { type LoginInput, loginSchema } from '@/lib/schemas/auth';
import { criarSessao } from '@/lib/session';
import { after } from 'next/server';

/** Cabem o maior e-mail e a maior senha aceitos, mesmo com cada caractere escapado (`\u00e1`). */
const TAMANHO_MAXIMO = 16 * 1024;

/**
 * Hash fictício usado quando o e-mail não existe, para que o tempo de
 * resposta seja semelhante ao de uma senha incorreta e não revele quais
 * e-mails estão cadastrados. Calculado uma única vez por processo.
 */
let hashFicticio: Promise<string> | undefined;

const recusar = (erro: string, status: number, esperaSegundo?: number) =>
  Response.json({ erro }, { status, headers: esperaSegundo ? { 'Retry-After': String(esperaSegundo) } : {} });

const recusarBloqueio = () => recusar('Muitas tentativas. Aguarde 15 minutos e tente de novo.', 429, JANELA_TENTATIVA / 1000);

/** Confere a senha e abre a sessão. Conta inexistente, desativada e senha errada respondem igual. */
async function entrar({ email, senha }: LoginInput, ip: string | null) {
  // De novo, já na vez: tentativas enviadas ao mesmo tempo não passam do limite juntas.
  if (await loginBloqueado(email, ip)) return recusarBloqueio();

  const usuario = await prisma.usuario.findUnique({ where: { email, desativado_em: null }, select: { id: true, senha_hash: true } });
  const senhaHash = usuario?.senha_hash ?? (await (hashFicticio ??= gerarHash('senha-ficticia-para-tempo-constante')));
  const senhaCorreta = await verificarSenha(senha, senhaHash);

  if (!usuario || !senhaCorreta) {
    await registrarRecusa(email, ip);

    return recusar('E-mail ou senha inválidos.', 401);
  }

  await esquecerRecusa(email, ip);
  await criarSessao(usuario.id);
  // Depois da resposta: quem entra não espera pela limpeza.
  after(limparNotificacao);

  return Response.json({ msg: 'Login realizado com sucesso.' });
}

/** Login. */
export async function POST(request: Request) {
  // O navegador não deixa outro site enviar JSON para cá. Sem esta checagem, um formulário de fora
  // conseguiria colocar a pessoa, sem ela perceber, na conta de quem o criou.
  if (!request.headers.get('content-type')?.startsWith('application/json')) return recusar('Requisição inválida.', 415);

  const resultado = loginSchema.safeParse(await lerJson(request, TAMANHO_MAXIMO));

  if (!resultado.success) return recusar(resultado.error.issues[0]?.message ?? 'Requisição inválida.', 400);

  const ip = lerIp(request.headers);

  try {
    // Fora da fila: quem já passou do limite não ocupa a vez dos outros.
    if (await loginBloqueado(resultado.data.email, ip)) return recusarBloqueio();

    return (await naFila(() => entrar(resultado.data, ip))) ?? recusar('Muita gente entrando ao mesmo tempo. Tente de novo em alguns segundos.', 503, 5);
  } catch (erro) {
    console.error('Falha no login:', erro);

    return recusar('Não foi possível entrar agora. Tente novamente.', 500);
  }
}
