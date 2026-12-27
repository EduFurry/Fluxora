import { EntidadeForm } from '@/components/entidades/entidade-form';
import { PageHeader } from '@/components/page-header';
import { papelArea } from '@/lib/acesso';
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

  const [area, lista_entidade] = await Promise.all([
    prisma.espaco_trabalho.findUniqueOrThrow({ where: { id: areaId }, select: { nome: true } }),
    // Relacionamentos podem apontar para entidades de qualquer área do mesmo dono.
    prisma.entidade.findMany({
      where: { espaco_trabalho: { Usuario_criador_id: usuario.id } },
      orderBy: [{ espaco_trabalho: { nome: 'asc' } }, { nome: 'asc' }],
      select: { id: true, nome: true, espaco_trabalho: { select: { nome: true } } },
    }),
  ]);

  const lista_destino = lista_entidade.map((entidade) => ({ id: entidade.id.toString(), nome: entidade.nome, area: entidade.espaco_trabalho.nome }));

  return (
    <>
      <PageHeader
        trilha={[{ titulo: 'Minhas áreas', href: '/dashboard' }, { titulo: area.nome, href: `/dashboard/areas/${areaId}` }, { titulo: 'Nova entidade' }]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Nova entidade</h1>
          <p className="text-muted-foreground text-sm">em {area.nome}</p>
        </div>
        <EntidadeForm areaId={areaId.toString()} lista_destino={lista_destino} />
      </div>
    </>
  );
}
