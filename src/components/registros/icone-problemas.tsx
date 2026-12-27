'use client';

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils_shadcn';
import { TriangleAlertIcon } from 'lucide-react';

type Props = { lista_problema: string[]; titulo: string; aoClicar?: () => void; className?: string };

/** Ícone discreto de atenção, com os problemas da linha num tooltip (também lidos por leitores de tela). */
export function IconeProblemas({ lista_problema, titulo, aoClicar, className }: Props) {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        onClick={aoClicar}
        aria-label={`${titulo}: ${lista_problema.join(' ')}`}
        className={cn('focus-visible:ring-ring/50 rounded text-amber-600 outline-none focus-visible:ring-3 dark:text-amber-400', className)}>
        <TriangleAlertIcon className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent side="right" className="grid gap-1 text-left">
        <span className="font-medium">{titulo}</span>
        <ul className="grid gap-0.5">
          {lista_problema.map((problema) => (
            <li key={problema}>{problema}</li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}
