import { type CorArea, ehCorArea } from '@/lib/schemas/areas';
import { cn } from '@/lib/utils_shadcn';
import { FolderIcon } from 'lucide-react';

const CLASSE_COR: Record<CorArea, string> = {
  amarelo: 'fill-amber-400 stroke-amber-500 dark:fill-amber-500 dark:stroke-amber-600',
  laranja: 'fill-orange-400 stroke-orange-500 dark:fill-orange-500 dark:stroke-orange-600',
  vermelho: 'fill-red-400 stroke-red-500 dark:fill-red-500 dark:stroke-red-600',
  rosa: 'fill-pink-400 stroke-pink-500 dark:fill-pink-500 dark:stroke-pink-600',
  roxo: 'fill-violet-400 stroke-violet-500 dark:fill-violet-500 dark:stroke-violet-600',
  azul: 'fill-sky-400 stroke-sky-500 dark:fill-sky-500 dark:stroke-sky-600',
  verde: 'fill-emerald-400 stroke-emerald-500 dark:fill-emerald-500 dark:stroke-emerald-600',
  cinza: 'fill-slate-400 stroke-slate-500 dark:fill-slate-500 dark:stroke-slate-600',
};

/** Pasta da área, na cor escolhida pelo dono. */
export function PastaIcone({ cor, className }: { cor: string; className?: string }) {
  return <FolderIcon className={cn(CLASSE_COR[ehCorArea(cor) ? cor : 'amarelo'], className)} aria-hidden />;
}
