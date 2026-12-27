import { PageHeader } from '@/components/page-header';
import { TelaRegistros } from '@/components/registros/tela-registros';
import { chaveLayout } from '@/components/registros/tipos';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { papelArea, podeEditarRegistro } from '@/lib/acesso';
import { carregarLote, contarPendencia, listarRegraFormatacao, rotularFiltro } from '@/lib/consulta-registros';
import { exigirSessao } from '@/lib/dal';
import { agora } from '@/lib/datas';
import { prisma } from '@/lib/prisma';
import { listarCampo, listarLayout } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { decodificarFiltro, filtroPadrao, PARAMETRO_FILTRO, sanitizarFiltro } from '@/lib/schemas/filtros';
import { Settings2Icon } from 'lucide-react';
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

  const papel = await papelArea(areaId, usuario.id);

  // Sem acesso e inexistente respondem igual, para não revelar que a área existe.
  if (!papel) notFound();

  const entidade = await prisma.entidade.findFirst({
    where: { id: entidadeId, Espaco_trabalho_id: areaId },
    select: { nome: true, descricao: true, espaco_trabalho: { select: { nome: true } } },
  });

  if (!entidade) notFound();

  const busca = await searchParams;
  const podeEditar = podeEditarRegistro(papel);
  const lista_campo = await listarCampo(entidadeId);
  const lista_coluna = lista_campo.map((campo) => ({ chave: campo.chave, nome: campo.nome, tipo: campo.tipo, formato: campo.formato }));
  // Quem só lê também recebe os layouts: a tabela usa os rótulos do formulário.
  const lista_layout = await listarLayout(entidadeId, lista_campo);
  // Filtros da URL nunca são confiados: só colunas visíveis, operadores do tipo e valores válidos.
  const filtro = sanitizarFiltro(decodificarFiltro(parametro(busca[PARAMETRO_FILTRO])) ?? filtroPadrao(), lista_coluna);

  // Pendências são de quem pode corrigi-las, e só de um formulário que existe.
  if (!podeEditar || !lista_layout.some((layout) => chaveLayout(layout) === filtro.pendencias)) filtro.pendencias = null;

  const opcaoConsulta = { lote: Number.parseInt(parametro(busca.lote) ?? '1', 10) || 1, tudo: parametro(busca.tudo) === '1' };

  const [consulta, rotuloPorId, lista_regra, totalEntidade, totalPendenciaPorLayout] = await Promise.all([
    carregarLote(entidadeId, lista_campo, filtro, podeEditar ? lista_layout : [], opcaoConsulta),
    rotularFiltro(filtro, lista_campo),
    listarRegraFormatacao(entidadeId),
    prisma.registro.count({ where: { Entidade_id: entidadeId } }),
    podeEditar ? contarPendencia(entidadeId, lista_campo, lista_layout) : null,
  ]);

  const dono = papel === 'dono';

  return (
    <>
      <PageHeader
        trilha={[
          dono ? { titulo: 'Minhas áreas', href: '/dashboard' } : { titulo: 'Compartilhados comigo', href: '/dashboard/compartilhados' },
          { titulo: entidade.espaco_trabalho.nome, href: `/dashboard/areas/${areaId}` },
          { titulo: entidade.nome },
        ]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{entidade.nome}</h1>
            {entidade.descricao && <p className="text-muted-foreground text-sm">{entidade.descricao}</p>}
          </div>
          {!podeEditar && <Badge variant="secondary">Pode ver</Badge>}
          {dono && (
            <Link href={`/dashboard/areas/${areaId}/entidades/${entidadeId}/editar`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              <Settings2Icon />
              Editar entidade
            </Link>
          )}
        </div>

        <TelaRegistros
          areaId={areaId.toString()}
          entidadeId={entidadeId.toString()}
          dono={dono}
          podeEditar={podeEditar}
          lista_layout={lista_layout}
          layoutInicial={parametro(busca.formulario) ?? null}
          lista_coluna={lista_coluna}
          lista_registro={consulta.lista_registro}
          lote={{ total: consulta.total, bytes: consulta.bytes, lote: consulta.lote, totalLote: consulta.totalLote, tudo: consulta.tudo, totalEntidade }}
          filtro={filtro}
          rotuloPorId={rotuloPorId}
          lista_regra={lista_regra}
          totalPendenciaPorLayout={totalPendenciaPorLayout}
          momento={agora()}
        />
      </div>
    </>
  );
}
