import { FluxoForm } from '@/components/fluxos/fluxo-form';
import { PageHeader } from '@/components/page-header';
import { papelArea } from '@/lib/acesso';
import { listarEntidadeFluxo, listarParFluxo, listarParSoma } from '@/lib/construtor-fluxo';
import { exigirSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { parseId } from '@/lib/schemas/comum';
import { notFound } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const usuario = await exigirSessao();
  const areaId = parseId((await params).id);

  if (!areaId) notFound();

  // Só o dono altera a estrutura da área.
  if ((await papelArea(areaId, usuario.id)) !== 'dono') notFound();

  const [area, lista_entidade, lista_par, lista_soma] = await Promise.all([
    prisma.espaco_trabalho.findUniqueOrThrow({ where: { id: areaId }, select: { nome: true } }),
    listarEntidadeFluxo(usuario.id),
    listarParFluxo(usuario.id),
    listarParSoma(usuario.id),
  ]);

  return (
    <>
      <PageHeader
        trilha={[
          { titulo: 'Minhas áreas', href: '/dashboard' },
          { titulo: area.nome, href: `/dashboard/areas/${areaId}` },
          { titulo: 'Fluxos', href: `/dashboard/areas/${areaId}/fluxos` },
          { titulo: 'Novo fluxo' },
        ]}
      />
      <div className="flex flex-1 flex-col gap-8 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Novo fluxo</h1>
          <p className="text-muted-foreground text-sm">Ligue duas entidades para que os registros de uma virem linhas na outra.</p>
        </div>
        <FluxoForm areaId={areaId.toString()} lista_entidade={lista_entidade} lista_par={lista_par} lista_soma={lista_soma} />
      </div>
    </>
  );
}
