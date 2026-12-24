import { PageHeader } from '@/components/page-header';
import { TelaRegistros } from '@/components/registros/tela-registros';
import { chaveLayout } from '@/components/registros/tipos';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { papelNaArea, podeEditarRegistros } from '@/lib/acesso';
import { carregarRegistros, contarPendencias, regrasDaEntidade, rotulosDosFiltros } from '@/lib/consulta-registros';
import { requireSession } from '@/lib/dal';
import { agora } from '@/lib/datas';
import { prisma } from '@/lib/prisma';
import { camposDaEntidade, layoutsDaEntidade } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { decodificarFiltros, filtrosPadrao, PARAMETRO_FILTROS, sanitizarFiltros } from '@/lib/schemas/filtros';
import { Settings2Icon } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ id: string; entidadeId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Primeiro valor de um parâmetro da URL. */
const parametro = (valor: string | string[] | undefined) => (Array.isArray(valor) ? valor[0] : valor);

export default async function Page({ params, searchParams }: Props) {
  const usuario = await requireSession();
  const { id, entidadeId: entidadeTexto } = await params;
  const areaId = parseId(id);
  const entidadeId = parseId(entidadeTexto);

  if (!areaId || !entidadeId) notFound();

  const papel = await papelNaArea(areaId, usuario.id);

  // Sem acesso e inexistente respondem igual, para não revelar que a área existe.
  if (!papel) notFound();

  const entidade = await prisma.entidades.findFirst({
    where: { id: entidadeId, Espaco_trabalho_id: areaId },
    select: { nome: true, descricao: true, espacos_trabalho: { select: { nome: true } } },
  });

  if (!entidade) notFound();

  const busca = await searchParams;
  const podeEditar = podeEditarRegistros(papel);
  const campos = await camposDaEntidade(entidadeId);
  const colunas = campos.map((campo) => ({ chave: campo.chave, nome: campo.nome, tipo: campo.tipo, formato: campo.formato }));
  // Quem só lê também recebe os layouts: a tabela usa os rótulos do formulário.
  const layouts = await layoutsDaEntidade(entidadeId, campos);
  // Filtros da URL nunca são confiados: só colunas visíveis, operadores do tipo e valores válidos.
  const filtros = sanitizarFiltros(decodificarFiltros(parametro(busca[PARAMETRO_FILTROS])) ?? filtrosPadrao(), colunas);

  // Pendências são de quem pode corrigi-las, e só de um formulário que existe.
  if (!podeEditar || !layouts.some((layout) => chaveLayout(layout) === filtros.pendencias)) filtros.pendencias = null;

  const opcoesConsulta = { lote: Number.parseInt(parametro(busca.lote) ?? '1', 10) || 1, tudo: parametro(busca.tudo) === '1' };

  const [consulta, rotulosFiltro, regras, totalEntidade, totaisPendencias] = await Promise.all([
    carregarRegistros(entidadeId, campos, filtros, podeEditar ? layouts : [], opcoesConsulta),
    rotulosDosFiltros(filtros, campos),
    regrasDaEntidade(entidadeId),
    prisma.registros.count({ where: { Entidade_id: entidadeId } }),
    podeEditar ? contarPendencias(entidadeId, campos, layouts) : null,
  ]);

  const dono = papel === 'dono';

  return (
    <>
      <PageHeader
        trilha={[
          dono ? { titulo: 'Minhas áreas', href: '/dashboard' } : { titulo: 'Compartilhados comigo', href: '/dashboard/compartilhados' },
          { titulo: entidade.espacos_trabalho.nome, href: `/dashboard/areas/${areaId}` },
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
          layouts={layouts}
          layoutInicial={parametro(busca.formulario) ?? null}
          colunas={colunas}
          registros={consulta.registros}
          lote={{ total: consulta.total, bytes: consulta.bytes, lote: consulta.lote, totalLotes: consulta.totalLotes, tudo: consulta.tudo, totalEntidade }}
          filtros={filtros}
          rotulosFiltro={rotulosFiltro}
          regras={regras}
          totaisPendencias={totaisPendencias}
          momento={agora()}
        />
      </div>
    </>
  );
}
