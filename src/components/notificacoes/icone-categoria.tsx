import { type Categoria, CLASSE_CATEGORIA } from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, type LucideIcon, OctagonAlertIcon } from 'lucide-react';

/** A exclamação fica num círculo: na tabela, o triângulo já quer dizer "precisa de alteração". */
const ICONE: Record<Categoria, LucideIcon> = { informacao: InfoIcon, sucesso: CircleCheckIcon, advertencia: CircleAlertIcon, urgente: OctagonAlertIcon };

/** Ícone da categoria, com a cor dela. */
export function IconeCategoria({ categoria, className }: { categoria: Categoria; className?: string }) {
  const Icone = ICONE[categoria];

  return <Icone className={cn('size-4 shrink-0', CLASSE_CATEGORIA[categoria].icone, className)} aria-hidden />;
}
