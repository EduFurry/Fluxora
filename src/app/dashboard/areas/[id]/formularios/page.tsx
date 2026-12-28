import { AreaCabecalho } from '@/components/areas/area-cabecalho';
import { CompartilharDialog } from '@/components/compartilhamento/compartilhar-dialog';
import { PageHeader } from '@/components/page-header';
import { buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { papelArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { formatarData } from '@/lib/helpers';
import { prisma } from '@/lib/prisma';
import { parseId } from '@/lib/schemas/comum';
import { ClipboardListIcon, PencilIcon, PlusIcon } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const usuario = await exigirSessao();
  const areaId = parseId((await params).id);

  if (!areaId) notFound();

  const papel = await papelArea(areaId, usuario.id);

  if (!papel) notFound();

  const [area, lista_formulario] = await Promise.all([
    prisma.espaco_trabalho.findUniqueOrThrow({
      where: { id: areaId },
      select: { nome: true, descricao: true, cor: true, _count: { select: { lista_entidade: true } } },
    }),
    prisma.formulario.findMany({
      where: { entidade: { Espaco_trabalho_id: areaId } },
      orderBy: { nome: 'asc' },
      select: {
        id: true,
        nome: true,
        descricao: true,
        criado_em: true,
        Entidade_id: true,
        entidade: { select: { nome: true } },
        _count: { select: { lista_campo: true } },
      },
    }),
  ]);

  const dono = papel === 'dono';
  const temEntidade = area._count.lista_entidade > 0;
  const novoHref = `/dashboard/areas/${areaId}/formularios/novo`;

  return (
    <>
      <PageHeader
        trilha={[
          dono ? { titulo: 'Minhas áreas', href: '/dashboard' } : { titulo: 'Compartilhados comigo', href: '/dashboard/compartilhados' },
          { titulo: area.nome, href: `/dashboard/areas/${areaId}` },
          { titulo: 'Formulários' },
        ]}
      />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <AreaCabecalho areaId={areaId} nome={area.nome} descricao={area.descricao} cor={area.cor} papel={papel} abaAtiva="formularios" />

        {lista_formulario.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center">
            <ClipboardListIcon className="text-muted-foreground size-10" />
            <div className="space-y-1">
              <p className="font-medium">Nenhum formulário nesta área</p>
              <p className="text-muted-foreground max-w-sm text-sm">
                {!dono
                  ? 'O dono da área ainda não criou formulários.'
                  : temEntidade
                    ? 'Formulários definem como os registros de uma entidade são preenchidos: ordem, largura e regras de cada campo.'
                    : 'Crie uma entidade primeiro: o formulário é montado com os campos dela.'}
              </p>
            </div>
            {dono &&
              (temEntidade ? (
                <Link href={novoHref} className={buttonVariants()}>
                  <PlusIcon />
                  Novo formulário
                </Link>
              ) : (
                <Link href={`/dashboard/areas/${areaId}/entidades/nova`} className={buttonVariants({ variant: 'outline' })}>
                  <PlusIcon />
                  Nova entidade
                </Link>
              ))}
          </div>
        ) : (
          <div className="grid gap-3">
            {dono && (
              <Link href={novoHref} className={buttonVariants({ className: 'justify-self-end' })}>
                <PlusIcon />
                Novo formulário
              </Link>
            )}
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>Entidade</TableHead>
                    <TableHead className="text-right">Campos</TableHead>
                    <TableHead className="hidden sm:table-cell">Criado em</TableHead>
                    {dono && <TableHead className="w-0" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lista_formulario.map((formulario) => (
                    <TableRow key={formulario.id}>
                      <TableCell className="max-w-xs">
                        <Link
                          href={`/dashboard/areas/${areaId}/entidades/${formulario.Entidade_id}?formulario=${formulario.id}`}
                          className="block truncate font-medium hover:underline"
                          title="Abrir para preencher">
                          {formulario.nome}
                        </Link>
                        {formulario.descricao && <p className="text-muted-foreground truncate text-xs">{formulario.descricao}</p>}
                      </TableCell>
                      <TableCell>{formulario.entidade.nome}</TableCell>
                      <TableCell className="text-right tabular-nums">{formulario._count.lista_campo}</TableCell>
                      <TableCell className="text-muted-foreground hidden sm:table-cell">{formatarData(formulario.criado_em)}</TableCell>
                      {dono && (
                        <TableCell>
                          <div className="flex justify-end gap-1">
                            <CompartilharDialog alvo={{ tipo: 'formulario', id: formulario.id.toString() }} nome={formulario.nome} compacto />
                            <Link
                              href={`/dashboard/areas/${areaId}/formularios/${formulario.id}/editar`}
                              className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
                              aria-label={`Editar ${formulario.nome}`}
                              title="Editar formulário">
                              <PencilIcon />
                            </Link>
                          </div>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
