'use client';

import { JanelaCompartilhamento } from '@/components/compartilhamento/compartilhar-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { AlvoCompartilhamento } from '@/lib/schemas/compartilhamento';
import { EllipsisVerticalIcon, PencilIcon, Settings2Icon, Share2Icon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

const ROTULO_EDICAO: Record<AlvoCompartilhamento['tipo'], string> = { area: 'Configurações', entidade: 'Editar entidade', formulario: 'Editar formulário' };

type Props = {
  alvo: AlvoCompartilhamento;
  nome: string;
  /** Tela de configurações da área, ou de edição da entidade ou do formulário. */
  href: string;
  className?: string;
};

/** Menu de três pontinhos de uma área, entidade ou formulário. Mostre só ao dono (o servidor confere de novo). */
export function MenuItem({ alvo, nome, href, className }: Props) {
  const [compartilhando, setCompartilhando] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" className={className} aria-label={`Opções de ${nome}`} title="Opções" />}>
          <EllipsisVerticalIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-44">
          <DropdownMenuItem onClick={() => setCompartilhando(true)}>
            <Share2Icon />
            Compartilhar
          </DropdownMenuItem>
          <DropdownMenuItem render={<Link href={href} />}>
            {alvo.tipo === 'area' ? <Settings2Icon /> : <PencilIcon />}
            {ROTULO_EDICAO[alvo.tipo]}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <JanelaCompartilhamento alvo={alvo} nome={nome} open={compartilhando} onOpenChange={setCompartilhando} />
    </>
  );
}
