import { gerarHash, verificarSenha } from '@/lib/argon';
import { serializarJson } from '@/lib/helpers';
import { prisma } from '@/lib/prisma';
import { loginSchema } from '@/lib/schemas/auth';
import { criarSessao } from '@/lib/session';

const ERRO_CREDENCIAL = 'E-mail ou senha inválidos.';

/**
 * Hash fictício usado quando o e-mail não existe, para que o tempo de
 * resposta seja semelhante ao de uma senha incorreta e não revele quais
 * e-mails estão cadastrados. Calculado uma única vez por processo.
 */
let hashFicticio: Promise<string> | undefined;

export async function GET() {
  // Rota apenas para criar usuário de teste. Desativada em produção.
  if (process.env.NODE_ENV === 'production') return new Response(null, { status: 404 });

  const usuario = await prisma.usuario.create({ data: { nome: 'Eduardo', email: 'edu@gmail.com', senha_hash: await gerarHash('Edu') } });
  await prisma.usuario.create({ data: { nome: 'Nathalia', email: 'nati@gmail.com', senha_hash: await gerarHash('Nati') } });

  return Response.json({ message: 'deu certo', usuario: serializarJson({ id: usuario.id, nome: usuario.nome, email: usuario.email }) });
}

export async function POST(request: Request) {
  const corpo = await request.json().catch(() => null);
  const resultado = loginSchema.safeParse(corpo);

  if (!resultado.success) return Response.json({ erro: resultado.error.issues[0]?.message ?? 'Requisição inválida.' }, { status: 400 });

  const { email, senha } = resultado.data;

  try {
    const usuario = await prisma.usuario.findUnique({ where: { email }, select: { id: true, senha_hash: true } });

    if (!usuario) {
      hashFicticio ??= gerarHash('senha-ficticia-para-tempo-constante');
      await verificarSenha(senha, await hashFicticio);
      return Response.json({ erro: ERRO_CREDENCIAL }, { status: 401 });
    }

    if (!(await verificarSenha(senha, usuario.senha_hash))) return Response.json({ erro: ERRO_CREDENCIAL }, { status: 401 });

    await criarSessao(usuario.id);

    return Response.json({ msg: 'Login realizado com sucesso.' }, { status: 200 });
  } catch {
    return Response.json({ erro: 'Não foi possível entrar agora. Tente novamente.' }, { status: 500 });
  }
}
