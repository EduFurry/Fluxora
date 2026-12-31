import { acessoEntidade, filtrarCampo } from '@/lib/acesso';
import { listarRegraFormatacao, resolverSelecao } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { type ColunaExportada, exportar, nomeArquivo, TIPO_CONTEUDO } from '@/lib/exportacao';
import { listarFluxoEntidade } from '@/lib/fluxos';
import { prisma } from '@/lib/prisma';
import { listarCampo } from '@/lib/registros';
import { lerJson } from '@/lib/requisicao';
import { parseId } from '@/lib/schemas/comum';
import { exportacaoSchema } from '@/lib/schemas/selecao';

type Contexto = { params: Promise<{ entidadeId: string }> };

/** Cabe a maior seleção aceita (50 mil IDs), com folga para colunas e filtros. */
const TAMANHO_MAXIMO = 2 * 1024 * 1024;

const erro = (mensagem: string, status: number) => Response.json({ erro: mensagem }, { status });

/**
 * Exporta registros selecionados da entidade (JSON, CSV ou Excel). Quem pode ver os registros
 * pode exportá-los. Só saem campos visíveis, nas colunas e com os rótulos da tabela.
 */
export async function POST(request: Request, { params }: Contexto) {
  const usuario = await verificarSessao();

  if (!usuario) return erro('Sua sessão expirou. Entre novamente.', 401);

  const entidadeId = parseId((await params).entidadeId);
  const entidade = entidadeId ? await prisma.entidade.findUnique({ where: { id: entidadeId }, select: { nome: true } }) : null;

  const acesso = entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  // Inexistente e sem acesso respondem igual.
  if (!entidadeId || !entidade || !acesso) return erro('Entidade não encontrada.', 404);

  const corpo = exportacaoSchema.safeParse(await lerJson(request, TAMANHO_MAXIMO));

  if (!corpo.success) return erro(corpo.error.issues[0]?.message ?? 'Pedido de exportação inválido.', 400);

  const { formato, divisor, selecao } = corpo.data;
  const lista_campo = filtrarCampo(acesso, await listarCampo(entidadeId));
  const campoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo]));
  // Chaves conferidas: só campos que a pessoa pode ver; sem colunas informadas, todas.
  const lista_coluna_pedida = corpo.data.lista_coluna.flatMap((coluna): ColunaExportada[] => {
    const campo = campoPorChave.get(coluna.chave);

    return campo ? [{ chave: campo.chave, nome: coluna.nome, tipo: campo.tipo, formato: campo.formato }] : [];
  });
  const lista_coluna = lista_coluna_pedida.length
    ? lista_coluna_pedida
    : lista_campo.map((campo) => ({ chave: campo.chave, nome: campo.nome, tipo: campo.tipo, formato: campo.formato }));
  const { lista_id } = await resolverSelecao(prisma, entidadeId, lista_campo, selecao);

  if (!lista_id.length) return erro('Nenhum dos registros selecionados existe mais.', 404);

  const arquivo = nomeArquivo(entidade.nome, formato);
  const corpoArquivo = exportar({
    formato,
    divisor,
    nomeEntidade: entidade.nome,
    lista_coluna,
    lista_campo,
    lista_id,
    lista_regra: formato === 'xlsx' ? await listarRegraFormatacao(entidadeId) : [],
    fluxo: await listarFluxoEntidade(entidadeId),
  });

  return new Response(corpoArquivo, {
    headers: {
      'Content-Type': TIPO_CONTEUDO[formato],
      'Content-Disposition': `attachment; filename="${arquivo}"; filename*=UTF-8''${encodeURIComponent(arquivo)}`,
      'Cache-Control': 'no-store',
      'X-Total-Registros': String(lista_id.length),
    },
  });
}
