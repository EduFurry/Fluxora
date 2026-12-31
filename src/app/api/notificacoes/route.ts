import type { NovidadeNotificacao } from '@/components/notificacoes/tipos';
import { verificarSessao } from '@/lib/dal';
import { listarNotificacao, resumirNotificacao } from '@/lib/notificacoes';
import { parseId } from '@/lib/schemas/comum';
import type { NextRequest } from 'next/server';

/** Novidades mostradas na hora; as outras só entram na contagem. */
const MAXIMO_NOVA = 3;

/**
 * O que a pessoa ainda não viu, para os contadores do menu e dos cartões, e as que chegaram depois de
 * `depois` (a mais recente que a tela conhece). A tela pergunta de tempos em tempos: a hospedagem não
 * aceita conexões que ficam abertas.
 */
export async function GET(request: NextRequest) {
  const usuario = await verificarSessao();

  if (!usuario) return Response.json({ erro: 'Sua sessão expirou. Entre novamente.' }, { status: 401 });

  const depois = parseId(request.nextUrl.searchParams.get('depois'));
  const resumo = await resumirNotificacao(usuario.id);
  const { lista_notificacao, proxima } =
    BigInt(resumo.ultima) > (depois ?? 0)
      ? await listarNotificacao(usuario.id, { soNova: true, depois }, MAXIMO_NOVA)
      : { lista_notificacao: [], proxima: null };
  const novidade: NovidadeNotificacao = { resumo, lista_nova: lista_notificacao, mais: proxima !== null };

  return Response.json(novidade, { headers: { 'Cache-Control': 'no-store' } });
}
