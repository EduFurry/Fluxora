'use client';

import { excluirFluxo } from '@/app/actions/fluxos';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EllipsisVerticalIcon, LoaderCircle, PencilIcon, Trash2Icon } from 'lucide-react';
import Link from 'next/link';
import { useTransition } from 'react';
import { toast } from 'sonner';

type Props = { id: string; origem: string; destino: string; totalLinha: number; href: string };

/** Menu de três pontinhos de um fluxo: alterar ou excluir. */
export function MenuFluxo({ id, origem, destino, totalLinha, href }: Props) {
  const [excluindo, startTransition] = useTransition();

  function excluir() {
    const linhas = totalLinha
      ? ` ${totalLinha === 1 ? 'A linha já criada continua' : `As ${totalLinha.toLocaleString('pt-BR')} linhas já criadas continuam`} em ${destino}, mas ${totalLinha === 1 ? 'deixa' : 'deixam'} de acompanhar ${origem}.`
      : '';

    if (!window.confirm(`Excluir o fluxo ${origem} → ${destino}?${linhas}`)) return;

    startTransition(async () => {
      const resultado = await excluirFluxo(id);

      if (resultado?.erro) toast.error(resultado.erro);
      else toast.success('Fluxo excluído.');
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={`Opções do fluxo ${origem} → ${destino}`} title="Opções" disabled={excluindo} />}>
        {excluindo ? <LoaderCircle className="animate-spin" /> : <EllipsisVerticalIcon />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuItem render={<Link href={href} />}>
          <PencilIcon />
          Editar fluxo
        </DropdownMenuItem>
        <DropdownMenuItem onClick={excluir} variant="destructive">
          <Trash2Icon />
          Excluir fluxo
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
