'use client';

import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PlusIcon } from 'lucide-react';

/** Botão com a lista de colunas que ainda podem ser acrescentadas. */
export function EscolherColuna<C extends ColunaTabela>({
  titulo,
  lista_coluna,
  desabilitado,
  aoEscolher,
}: {
  titulo: string;
  lista_coluna: C[];
  desabilitado?: boolean;
  aoEscolher: (coluna: C) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button type="button" variant="outline" size="sm" className="justify-self-start" disabled={desabilitado || !lista_coluna.length} />}>
        <PlusIcon />
        {titulo}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto min-w-48">
        {lista_coluna.map((coluna) => (
          <DropdownMenuItem key={coluna.chave} onClick={() => aoEscolher(coluna)}>
            {coluna.nome}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
