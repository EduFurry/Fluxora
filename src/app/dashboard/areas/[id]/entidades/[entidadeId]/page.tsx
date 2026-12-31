import { CompartilharDialog } from '@/components/compartilhamento/compartilhar-dialog';
import { PageHeader } from '@/components/page-header';
import { TelaRegistros } from '@/components/registros/tela-registros';
import { chaveLayout } from '@/components/registros/tipos';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { acessoEntidade, filtrarCampo, filtrarLayout, podeEditarRegistro } from '@/lib/acesso';
import { carregarLote, contarPendencia, listarRegraFormatacao, rotularFiltro } from '@/lib/consulta-registros';
import { exigirSessao } from '@/lib/dal';
import { agora } from '@/lib/datas';
import { COOKIE_MODO, lerModo } from '@/lib/edicao-tabela';
import { listarFluxoEntidade } from '@/lib/fluxos';
import { listarNotificacao, listarRegraNotificacao } from '@/lib/notificacoes';
import { prisma } from '@/lib/prisma';
import { listarCampo, listarCampoAvulso, listarLayout } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { decodificarFiltro, filtroCondicao, filtroPadrao, PARAMETRO_FILTRO, sanitizarFiltro } from '@/lib/schemas/filtros';
import { MAXIMO_AVISO_TABELA } from '@/lib/schemas/notificacoes';
import { Settings2Icon } from 'lucide-react';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ id: string; entidadeId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Primeiro valor de um parâmetro da URL. */
const parametro = (valor: string | string[] | undefined) => (Array.isArray(valor) ? valor[0] : valor);

export default async function Page({ params, searchParams }: Props) {
  const usuario = await exigirSessao();
  const { id, entidadeId: entidadeTexto } = await params;
  const areaId = parseId(id);
  const entidadeId = parseId(entidadeTexto);

  if (!areaId || !entidadeId) notFound();

  const acesso = await acessoEntidade(entidadeId, usuario.id);

  // Sem acesso e inexistente respondem igual, para não revelar que a entidade existe.
  if (!acesso || acesso.areaId !== areaId) notFound();

  const { papel, lista_id_formulario, lista_id_campo } = acesso;

  const entidade = await prisma.entidade.findFirst({
    where: { id: entidadeId, Espaco_trabalho_id: areaId },
    select: { nome: true, descricao: true, espaco_trabalho: { select: { nome: true } } },
  });

  if (!entidade) notFound();

  const busca = await searchParams;
  const podeEditar = podeEditarRegistro(papel);
  const [lista_campo_entidade, fluxo] = await Promise.all([listarCampo(entidadeId), listarFluxoEntidade(entidadeId)]);
  const lista_campo = filtrarCampo(acesso, lista_campo_entidade);
  const lista_coluna = lista_campo.map(({ chave, nome, tipo, formato, calculo }) => ({ chave, nome, tipo, formato, calculado: !!calculo }));
  // Quem só lê também recebe os layouts: a tabela usa os rótulos do formulário.
  const lista_layout_entidade = await listarLayout(entidadeId, lista_campo);
  const lista_layout = podeEditar ? filtrarLayout(acesso, lista_layout_entidade) : lista_id_campo ? [] : lista_layout_entidade;
  // Filtros da URL nunca são confiados: só colunas visíveis, operadores do tipo e valores válidos.
  const filtro = sanitizarFiltro(decodificarFiltro(parametro(busca[PARAMETRO_FILTRO])) ?? filtroPadrao(), lista_coluna);

  // Pendências são de quem pode corrigi-las, e só de um formulário que existe.
  if (!podeEditar || !lista_layout.some((layout) => chaveLayout(layout) === filtro.pendencias)) filtro.pendencias = null;

  const dono = papel === 'dono';

  async function carregarRegraNotificacao() {
    const lista_regra = await listarRegraNotificacao(entidadeId);
    const lista_condicao = lista_regra.flatMap((regra) => regra.lista_condicao);

    return { lista_regra, nomePorId: await rotularFiltro(filtroCondicao(lista_condicao), lista_campo) };
  }

  const opcaoConsulta = { lote: Number.parseInt(parametro(busca.lote) ?? '1', 10) || 1, tudo: parametro(busca.tudo) === '1' };

  const [consulta, rotuloPorId, lista_regra_entidade, totalEntidade, totalPendenciaPorLayout, naoVista, notificacao] = await Promise.all([
    carregarLote(entidadeId, lista_campo, filtro, podeEditar ? lista_layout : [], fluxo, opcaoConsulta),
    rotularFiltro(filtro, lista_campo),
    listarRegraFormatacao(entidadeId),
    prisma.registro.count({ where: { Entidade_id: entidadeId } }),
    podeEditar ? contarPendencia(entidadeId, lista_campo, lista_layout, fluxo) : null,
    listarNotificacao(usuario.id, { entidadeId, soNova: true }, MAXIMO_AVISO_TABELA),
    dono ? carregarRegraNotificacao() : null,
  ]);

  const lista_chave = new Set(lista_coluna.map((coluna) => coluna.chave));
  const lista_regra = lista_regra_entidade.filter((regra) => lista_chave.has(regra.chave));
  const lista_entrada = fluxo.lista_entrada.map((entrada) => ({ ...entrada, lista_chave: entrada.lista_chave.filter((chave) => lista_chave.has(chave)) }));

  return (
    <>
      <PageHeader
        trilha={[
          dono ? { titulo: 'Minhas áreas', href: '/dashboard' } : { titulo: 'Compartilhados comigo', href: '/dashboard/compartilhados' },
          // Quem recebeu só este item não abre a área dele.
          ...(acesso.papelArea ? [{ titulo: entidade.espaco_trabalho.nome, href: `/dashboard/areas/${areaId}` }] : []),
          { titulo: entidade.nome },
        ]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{entidade.nome}</h1>
            {entidade.descricao && <p className="text-muted-foreground text-sm">{entidade.descricao}</p>}
          </div>
          {!dono && <Badge variant="secondary">{podeEditar ? 'Pode editar' : 'Pode ver'}</Badge>}
          {dono && (
            <div className="flex flex-wrap gap-2">
              <CompartilharDialog alvo={{ tipo: 'entidade', id: entidadeId.toString() }} nome={entidade.nome} />
              <Link href={`/dashboard/areas/${areaId}/entidades/${entidadeId}/editar`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                <Settings2Icon />
                Editar entidade
              </Link>
            </div>
          )}
        </div>

        <TelaRegistros
          areaId={areaId.toString()}
          entidadeId={entidadeId.toString()}
          dono={dono}
          podeEditar={podeEditar}
          lista_layout={lista_layout}
          layoutInicial={parametro(busca.formulario) ?? null}
          // Quem recebeu só alguns formulários não altera o que está fora deles.
          lista_avulso={podeEditar && !lista_id_formulario ? listarCampoAvulso(lista_campo, lista_layout) : []}
          modoInicial={lerModo((await cookies()).get(COOKIE_MODO)?.value)}
          lista_coluna={lista_coluna}
          lista_registro={consulta.lista_registro}
          lote={{
            total: consulta.total,
            bytes: consulta.bytes,
            lote: consulta.lote,
            totalLote: consulta.totalLote,
            tudo: consulta.tudo,
            totalEntidade,
            ms: consulta.ms,
          }}
          filtro={filtro}
          rotuloPorId={rotuloPorId}
          lista_regra={lista_regra}
          notificacao={notificacao}
          naoVista={naoVista}
          totalPendenciaPorLayout={totalPendenciaPorLayout}
          fluxo={{ ...fluxo, lista_entrada }}
          momento={agora()}
        />
      </div>
    </>
  );
}
