'use client';

import { rotuloSentido, type Ordem, type Sentido } from '@/components/registros/colunas';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { TableHead } from '@/components/ui/table';
import type { TipoCampo } from '@/lib/schemas/entidades';
import { cn } from '@/lib/utils_shadcn';
import { ArrowDownIcon, ArrowUpDownIcon, ArrowUpIcon, ChevronDownIcon, Columns3Icon, EyeOffIcon, XIcon } from 'lucide-react';

type Props = {
  coluna: { chave: string; nome: string; tipo: TipoCampo };
  aDireita: boolean;
  /** Marca com * o que é obrigatório na linha nova da tabela. */
  obrigatorio?: boolean;
  ordem: Ordem | null;
  aoOrdenar: (ordem: Ordem | null) => void;
  podeOcultar: boolean;
  aoOcultar: () => void;
};

/** Cabeçalho de coluna: clicar no nome ordena (crescente → decrescente → ordem original); a seta abre as opções. */
export function CabecalhoColuna({ coluna, aDireita, obrigatorio, ordem, aoOrdenar, podeOcultar, aoOcultar }: Props) {
  const sentido = ordem?.chave === coluna.chave ? ordem.sentido : null;
  const rotulo = rotuloSentido(coluna.tipo);
  const proximo: Sentido | null = sentido === null ? 'crescente' : sentido === 'crescente' ? 'decrescente' : null;
  const ordenar = (novo: Sentido | null) => aoOrdenar(novo && { chave: coluna.chave, sentido: novo });
  const Icone = sentido === 'crescente' ? ArrowUpIcon : sentido === 'decrescente' ? ArrowDownIcon : ArrowUpDownIcon;

  return (
    <TableHead aria-sort={sentido === 'crescente' ? 'ascending' : sentido === 'decrescente' ? 'descending' : undefined}>
      <div className={cn('flex items-center', aDireita && 'justify-end')}>
        <Button
          variant="ghost"
          size="sm"
          className={cn('group/ordenar -ml-1.5 gap-1 px-1.5', sentido && 'text-primary')}
          onClick={() => ordenar(proximo)}
          title={proximo ? `Ordenar: ${rotulo[proximo]}` : 'Voltar à ordem original'}>
          {coluna.nome}
          {obrigatorio && <span className="text-destructive">*</span>}
          <Icone className={cn('size-3.5', !sentido && 'opacity-30 group-hover/ordenar:opacity-100')} />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Opções da coluna ${coluna.nome}`} />}>
            <ChevronDownIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-52">
            <DropdownMenuItem onClick={() => ordenar('crescente')} disabled={sentido === 'crescente'}>
              <ArrowUpIcon />
              {rotulo.crescente}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => ordenar('decrescente')} disabled={sentido === 'decrescente'}>
              <ArrowDownIcon />
              {rotulo.decrescente}
            </DropdownMenuItem>
            {sentido && (
              <DropdownMenuItem onClick={() => ordenar(null)}>
                <XIcon />
                Voltar à ordem original
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={aoOcultar} disabled={!podeOcultar}>
              <EyeOffIcon />
              Ocultar coluna
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </TableHead>
  );
}

type PropsEscolha = {
  lista_coluna: { chave: string; nome: string; visivel: boolean; podeOcultar: boolean }[];
  aoAlternar: (chave: string, visivel: boolean) => void;
  aoMostrarTodas: () => void;
};

/** Botão "Colunas": marca as que aparecem na tabela. */
export function EscolhaColunas({ lista_coluna, aoAlternar, aoMostrarTodas }: PropsEscolha) {
  const totalOculta = lista_coluna.filter((coluna) => !coluna.visivel).length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="sm" title="Escolher as colunas exibidas" />}>
        <Columns3Icon />
        Colunas
        {totalOculta > 0 && ` (${totalOculta} ${totalOculta === 1 ? 'oculta' : 'ocultas'})`}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-80 min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Colunas exibidas</DropdownMenuLabel>
          {lista_coluna.map((coluna) => (
            <DropdownMenuCheckboxItem
              key={coluna.chave}
              checked={coluna.visivel}
              onCheckedChange={(visivel) => aoAlternar(coluna.chave, visivel)}
              disabled={coluna.visivel && !coluna.podeOcultar}>
              <span className="truncate">{coluna.nome}</span>
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={aoMostrarTodas} disabled={!totalOculta}>
          Mostrar todas
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
