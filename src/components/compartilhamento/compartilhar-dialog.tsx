'use client';

import { PainelCompartilhamento } from '@/components/compartilhamento/painel-compartilhamento';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { AlvoCompartilhamento } from '@/lib/schemas/compartilhamento';
import { Share2Icon } from 'lucide-react';

const DESCRICAO: Record<AlvoCompartilhamento['tipo'], string> = {
  area: 'Vale para todas as entidades e formulários da área.',
  entidade: 'Compartilhar uma entidade é só para visualizar.',
  formulario: 'Compartilhar um formulário permite ver e alterar os dados.',
};

type Props = { alvo: AlvoCompartilhamento; nome: string };

type JanelaProps = Props & { open?: boolean; onOpenChange?: (aberta: boolean) => void; children?: React.ReactNode };

/** Janela de compartilhamento. Em `children` vai o botão que a abre, se ela não for controlada por fora. */
export function JanelaCompartilhamento({ alvo, nome, children, ...props }: JanelaProps) {
  return (
    <Dialog {...props}>
      {children}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="pr-8">Compartilhar “{nome}”</DialogTitle>
          <DialogDescription>{DESCRICAO[alvo.tipo]}</DialogDescription>
        </DialogHeader>
        <PainelCompartilhamento alvo={alvo} />
      </DialogContent>
    </Dialog>
  );
}

/** Botão "Compartilhar" com a janela de pessoas. Mostre só ao dono (o servidor confere de novo). */
export function CompartilharDialog({ alvo, nome }: Props) {
  return (
    <JanelaCompartilhamento alvo={alvo} nome={nome}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Share2Icon />
        Compartilhar
      </DialogTrigger>
    </JanelaCompartilhamento>
  );
}
