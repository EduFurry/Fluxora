import { AreaCabecalho } from '@/components/areas/area-cabecalho';
import { AreaForm } from '@/components/areas/area-form';
import { PainelCompartilhamento } from '@/components/compartilhamento/painel-compartilhamento';
import { PageHeader } from '@/components/page-header';
import { papelArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { ehCorArea } from '@/lib/schemas/areas';
import { parseId } from '@/lib/schemas/comum';
import { notFound } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const usuario = await exigirSessao();
  const areaId = parseId((await params).id);

  // Só o dono configura a área.
  if (!areaId || (await papelArea(areaId, usuario.id)) !== 'dono') notFound();

  const area = await prisma.espaco_trabalho.findUniqueOrThrow({ where: { id: areaId }, select: { nome: true, descricao: true, cor: true } });

  return (
    <>
      <PageHeader
        trilha={[{ titulo: 'Minhas áreas', href: '/dashboard' }, { titulo: area.nome, href: `/dashboard/areas/${areaId}` }, { titulo: 'Configurações' }]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <AreaCabecalho areaId={areaId} nome={area.nome} descricao={area.descricao} cor={area.cor} papel="dono" abaAtiva="configuracoes" />

        <div className="grid items-start gap-6 xl:grid-cols-2">
          <section className="bg-card grid min-w-0 gap-5 rounded-xl border p-4 md:p-5">
            <div>
              <h2 className="text-base font-semibold">Sobre a área</h2>
              <p className="text-muted-foreground text-sm">Todos que têm acesso veem o nome, a descrição e a cor.</p>
            </div>
            <AreaForm areaId={areaId.toString()} nome={area.nome} descricao={area.descricao ?? ''} cor={ehCorArea(area.cor) ? area.cor : 'amarelo'} />
          </section>

          <section className="bg-card grid min-w-0 gap-5 rounded-xl border p-4 md:p-5">
            <div>
              <h2 className="text-base font-semibold">Compartilhar a área</h2>
              <p className="text-muted-foreground text-sm">
                Vale para todas as entidades e formulários dela. Para liberar só um item, use o botão Compartilhar da entidade ou do formulário.
              </p>
            </div>
            <PainelCompartilhamento alvo={{ tipo: 'area', id: areaId.toString() }} />
          </section>
        </div>
      </div>
    </>
  );
}
