import { papelNaEntidade } from '@/lib/acesso';
import { idsDaSelecao, regrasDaEntidade } from '@/lib/consulta-registros';
import { verifySession } from '@/lib/dal';
import { type ColunaExportada, exportar, nomeDoArquivo, TIPOS_CONTEUDO } from '@/lib/exportacao';
import { prisma } from '@/lib/prisma';
import { camposDaEntidade } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { exportacaoSchema } from '@/lib/schemas/selecao';

type Contexto = { params: Promise<{ entidadeId: string }> };

const erro = (mensagem: string, status: number) => Response.json({ erro: mensagem }, { status });

/**
 * Exporta registros selecionados da entidade (JSON, CSV ou Excel). Quem pode ver os registros
 * pode exportá-los. Só saem campos visíveis, nas colunas e com os rótulos da tabela.
 */
export async function POST(request: Request, { params }: Contexto) {
  const usuario = await verifySession();

  if (!usuario) return erro('Sua sessão expirou. Entre novamente.', 401);

  const entidadeId = parseId((await params).entidadeId);
  const entidade = entidadeId ? await prisma.entidades.findUnique({ where: { id: entidadeId }, select: { nome: true } }) : null;

  // Inexistente e sem acesso respondem igual.
  if (!entidadeId || !entidade || !(await papelNaEntidade(entidadeId, usuario.id))) return erro('Entidade não encontrada.', 404);

  const corpo = exportacaoSchema.safeParse(await request.json().catch(() => null));

  if (!corpo.success) return erro(corpo.error.issues[0]?.message ?? 'Pedido de exportação inválido.', 400);

  const { formato, divisor, selecao } = corpo.data;
  const campos = await camposDaEntidade(entidadeId);
  const campoPorChave = new Map(campos.map((campo) => [campo.chave, campo]));
  // Chaves conferidas: só campos visíveis da entidade; sem colunas informadas, todas.
  const pedidas = corpo.data.colunas.flatMap((coluna): ColunaExportada[] => {
    const campo = campoPorChave.get(coluna.chave);

    return campo ? [{ chave: campo.chave, nome: coluna.nome, tipo: campo.tipo, formato: campo.formato }] : [];
  });
  const colunas = pedidas.length ? pedidas : campos.map((campo) => ({ chave: campo.chave, nome: campo.nome, tipo: campo.tipo, formato: campo.formato }));
  const { ids } = await idsDaSelecao(prisma, entidadeId, campos, selecao);

  if (!ids.length) return erro('Nenhum dos registros selecionados existe mais.', 404);

  const arquivo = nomeDoArquivo(entidade.nome, formato);
  const corpoArquivo = exportar({
    formato,
    divisor,
    nomeEntidade: entidade.nome,
    colunas,
    campos,
    ids,
    regras: formato === 'xlsx' ? await regrasDaEntidade(entidadeId) : [],
  });

  return new Response(corpoArquivo, {
    headers: {
      'Content-Type': TIPOS_CONTEUDO[formato],
      'Content-Disposition': `attachment; filename="${arquivo}"; filename*=UTF-8''${encodeURIComponent(arquivo)}`,
      'Cache-Control': 'no-store',
      'X-Total-Registros': String(ids.length),
    },
  });
}
