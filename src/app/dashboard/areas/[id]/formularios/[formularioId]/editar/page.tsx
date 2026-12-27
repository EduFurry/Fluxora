import { ConstrutorFormulario } from '@/components/formularios/construtor-formulario';
import { PageHeader } from '@/components/page-header';
import { papelArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { formularioConstrutor, listarEntidadeConstrutor } from '@/lib/formularios';
import { prisma } from '@/lib/prisma';
import { parseId } from '@/lib/schemas/comum';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ id: string; formularioId: string }> };

export default async function Page({ params }: Props) {
  const usuario = await exigirSessao();
  const { id, formularioId } = await params;
  const areaId = parseId(id);
  const idFormulario = parseId(formularioId);

  if (!areaId || !idFormulario) notFound();

  // Só o dono altera a estrutura da área.
  if ((await papelArea(areaId, usuario.id)) !== 'dono') notFound();

  const [area, lista_entidade, formulario] = await Promise.all([
    prisma.espaco_trabalho.findUniqueOrThrow({ where: { id: areaId }, select: { nome: true } }),
    listarEntidadeConstrutor(areaId),
    formularioConstrutor(idFormulario, areaId),
  ]);

  if (!formulario) notFound();

  return (
    <>
      <PageHeader
        trilha={[
          { titulo: 'Minhas áreas', href: '/dashboard' },
          { titulo: area.nome, href: `/dashboard/areas/${areaId}` },
          { titulo: 'Formulários', href: `/dashboard/areas/${areaId}/formularios` },
          { titulo: formulario.nome },
        ]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Editar formulário</h1>
          <p className="text-muted-foreground text-sm">Mude a disposição, os rótulos e as regras dos campos. Os registros já salvos não são afetados.</p>
        </div>

        <ConstrutorFormulario areaId={areaId.toString()} lista_entidade={lista_entidade} formulario={formulario} />
      </div>
    </>
  );
}
