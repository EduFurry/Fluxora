import { AreaCabecalho } from '@/components/areas/area-cabecalho';
import { MenuFluxo } from '@/components/fluxos/menu-fluxo';
import { PageHeader } from '@/components/page-header';
import { buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { papelArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { parseId } from '@/lib/schemas/comum';
import { type Gatilho, ROTULO_GATILHO } from '@/lib/schemas/fluxos';
import { PlusIcon, WorkflowIcon } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

const selecaoEntidade = { select: { id: true, nome: true, espaco_trabalho: { select: { id: true, nome: true } } } } as const;

type EntidadeLigada = { id: bigint; nome: string; espaco_trabalho: { id: bigint; nome: string } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const usuario = await exigirSessao();
  const areaId = parseId((await params).id);

  if (!areaId) notFound();

  // Os fluxos fazem parte da estrutura: só o dono vê e altera.
  if ((await papelArea(areaId, usuario.id)) !== 'dono') notFound();

  const [area, lista_fluxo] = await Promise.all([
    prisma.espaco_trabalho.findUniqueOrThrow({ where: { id: areaId }, select: { nome: true, descricao: true, cor: true } }),
    prisma.fluxo.findMany({
      where: { OR: [{ origem: { Espaco_trabalho_id: areaId } }, { destino: { Espaco_trabalho_id: areaId } }] },
      orderBy: [{ destino: { nome: 'asc' } }, { origem: { nome: 'asc' } }],
      select: { id: true, gatilho: true, origem: selecaoEntidade, destino: selecaoEntidade, _count: { select: { lista_registro: true } } },
    }),
  ]);

  const novoHref = `/dashboard/areas/${areaId}/fluxos/novo`;

  const celulaEntidade = ({ id, nome, espaco_trabalho }: EntidadeLigada) => (
    <TableCell className="max-w-xs">
      <Link href={`/dashboard/areas/${espaco_trabalho.id}/entidades/${id}`} className="block truncate font-medium hover:underline">
        {nome}
      </Link>
      {espaco_trabalho.id !== areaId && <p className="text-muted-foreground truncate text-xs">{espaco_trabalho.nome}</p>}
    </TableCell>
  );

  return (
    <>
      <PageHeader trilha={[{ titulo: 'Minhas áreas', href: '/dashboard' }, { titulo: area.nome, href: `/dashboard/areas/${areaId}` }, { titulo: 'Fluxos' }]} />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <AreaCabecalho areaId={areaId} nome={area.nome} descricao={area.descricao} cor={area.cor} papel="dono" abaAtiva="fluxos" />

        {lista_fluxo.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center">
            <WorkflowIcon className="text-muted-foreground size-10" />
            <div className="space-y-1">
              <p className="font-medium">Nenhum fluxo nesta área</p>
              <p className="text-muted-foreground max-w-md text-sm">
                Um fluxo liga duas entidades: cada registro de uma vira uma linha na outra. Ex.: toda venda do varejo aparece em Conferência, onde o financeiro
                marca se ela foi conferida.
              </p>
            </div>
            <Link href={novoHref} className={buttonVariants()}>
              <PlusIcon />
              Novo fluxo
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            <Link href={novoHref} className={buttonVariants({ className: 'justify-self-end' })}>
              <PlusIcon />
              Novo fluxo
            </Link>
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>De</TableHead>
                    <TableHead>Para</TableHead>
                    <TableHead className="hidden sm:table-cell">Quando cria a linha</TableHead>
                    <TableHead className="text-right">Linhas</TableHead>
                    <TableHead className="w-0" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lista_fluxo.map(({ id, gatilho, origem, destino, _count: { lista_registro: totalLinha } }) => (
                    <TableRow key={id}>
                      {celulaEntidade(origem)}
                      {celulaEntidade(destino)}
                      <TableCell className="hidden sm:table-cell">{ROTULO_GATILHO[gatilho as Gatilho]}</TableCell>
                      <TableCell className="text-right tabular-nums">{totalLinha.toLocaleString('pt-BR')}</TableCell>
                      <TableCell>
                        <MenuFluxo
                          id={id.toString()}
                          origem={origem.nome}
                          destino={destino.nome}
                          totalLinha={totalLinha}
                          href={`/dashboard/areas/${areaId}/fluxos/${id}/editar`}
                        />
                      </TableCell>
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
