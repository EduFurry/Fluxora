import { FluxoForm } from '@/components/fluxos/fluxo-form';
import { PageHeader } from '@/components/page-header';
import { papelArea } from '@/lib/acesso';
import { carregarFluxo, listarEntidadeFluxo, listarParFluxo, listarParSoma } from '@/lib/construtor-fluxo';
import { exigirSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { parseId } from '@/lib/schemas/comum';
import { notFound } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ id: string; fluxoId: string }> }) {
  const usuario = await exigirSessao();
  const { id, fluxoId: fluxoTexto } = await params;
  const areaId = parseId(id);
  const fluxoId = parseId(fluxoTexto);

  if (!areaId || !fluxoId) notFound();

  // Só o dono altera a estrutura da área.
  if ((await papelArea(areaId, usuario.id)) !== 'dono') notFound();

  const [area, fluxo, lista_entidade, lista_par, lista_soma] = await Promise.all([
    prisma.espaco_trabalho.findUniqueOrThrow({ where: { id: areaId }, select: { nome: true } }),
    carregarFluxo(fluxoId, usuario.id),
    listarEntidadeFluxo(usuario.id),
    listarParFluxo(usuario.id),
    listarParSoma(usuario.id),
  ]);

  if (!fluxo) notFound();

  const nomePorId = new Map(lista_entidade.map((entidade) => [entidade.id, entidade.nome]));
  const nome = `${nomePorId.get(fluxo.origemId)} → ${nomePorId.get(fluxo.destinoId)}`;

  return (
    <>
      <PageHeader
        trilha={[
          { titulo: 'Minhas áreas', href: '/dashboard' },
          { titulo: area.nome, href: `/dashboard/areas/${areaId}` },
          { titulo: 'Fluxos', href: `/dashboard/areas/${areaId}/fluxos` },
          { titulo: nome },
        ]}
      />
      <div className="flex flex-1 flex-col gap-8 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Editar fluxo</h1>
          <p className="text-muted-foreground text-sm">
            {nome}. {fluxo.totalLinha.toLocaleString('pt-BR')} {fluxo.totalLinha === 1 ? 'linha criada' : 'linhas criadas'} até agora.
          </p>
        </div>
        <FluxoForm areaId={areaId.toString()} lista_entidade={lista_entidade} lista_par={lista_par} lista_soma={lista_soma} fluxo={fluxo} />
      </div>
    </>
  );
}
