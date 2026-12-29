import { AreaCabecalho } from '@/components/areas/area-cabecalho';
import { EntidadeCard } from '@/components/entidades/entidade-card';
import { PageHeader } from '@/components/page-header';
import { buttonVariants } from '@/components/ui/button';
import { papelArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { parseId } from '@/lib/schemas/comum';
import { DatabaseIcon, PlusIcon } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const usuario = await exigirSessao();
  const areaId = parseId((await params).id);

  if (!areaId) notFound();

  const papel = await papelArea(areaId, usuario.id);

  // Sem acesso e inexistente respondem igual, para não revelar que a área existe.
  if (!papel) notFound();

  const area = await prisma.espaco_trabalho.findUniqueOrThrow({
    where: { id: areaId },
    select: {
      nome: true,
      descricao: true,
      cor: true,
      lista_entidade: {
        orderBy: { nome: 'asc' },
        select: {
          id: true,
          nome: true,
          descricao: true,
          lista_campo: { where: { excluido_em: null }, orderBy: { ordem: 'asc' }, select: { entidade_destino: { select: { nome: true } } } },
          _count: { select: { lista_registro: true } },
        },
      },
    },
  });

  const dono = papel === 'dono';
  const novaEntidadeHref = `/dashboard/areas/${areaId}/entidades/nova`;

  return (
    <>
      <PageHeader
        trilha={[
          dono ? { titulo: 'Minhas áreas', href: '/dashboard' } : { titulo: 'Compartilhados comigo', href: '/dashboard/compartilhados' },
          { titulo: area.nome },
        ]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <AreaCabecalho areaId={areaId} nome={area.nome} descricao={area.descricao} cor={area.cor} papel={papel} abaAtiva="entidades" />

        {area.lista_entidade.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center">
            <DatabaseIcon className="text-muted-foreground size-10" />
            <div className="space-y-1">
              <p className="font-medium">Nenhuma entidade nesta área</p>
              <p className="text-muted-foreground max-w-sm text-sm">
                {dono
                  ? 'Entidades são como planilhas: defina os campos (colunas) e depois cadastre os registros.'
                  : 'O dono da área ainda não criou entidades.'}
              </p>
            </div>
            {dono && (
              <Link href={novaEntidadeHref} className={buttonVariants()}>
                <PlusIcon />
                Nova entidade
              </Link>
            )}
          </div>
        ) : (
          <div className="grid gap-3">
            {dono && (
              <Link href={novaEntidadeHref} className={buttonVariants({ className: 'justify-self-end' })}>
                <PlusIcon />
                Nova entidade
              </Link>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {area.lista_entidade.map((entidade) => (
                <EntidadeCard
                  key={entidade.id}
                  id={entidade.id}
                  dono={dono}
                  href={`/dashboard/areas/${areaId}/entidades/${entidade.id}`}
                  nome={entidade.nome}
                  descricao={entidade.descricao}
                  totalRegistro={entidade._count.lista_registro}
                  totalCampo={entidade.lista_campo.length}
                  lista_relacionada={[...new Set(entidade.lista_campo.flatMap((campo) => (campo.entidade_destino ? [campo.entidade_destino.nome] : [])))]}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
