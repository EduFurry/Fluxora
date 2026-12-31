import { SinalDaEntidade } from '@/components/notificacoes/sinal';
import { Badge } from '@/components/ui/badge';
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';

type Props = {
  href: string;
  icone: LucideIcon;
  nome: string;
  detalhe: string;
  selo: string;
  /** Entidade recebida, ou a do formulário recebido. */ entidadeId: bigint;
};

/** Entidade ou formulário recebido, na tela "Compartilhados comigo". */
export function ItemCard({ href, icone: Icone, nome, detalhe, selo, entidadeId }: Props) {
  return (
    <Link
      href={href}
      className="bg-card hover:border-foreground/20 hover:bg-muted/40 focus-visible:ring-ring/50 flex items-center gap-3 rounded-xl border p-4 transition-colors outline-none focus-visible:ring-3">
      <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-600 dark:text-emerald-400">
        <Icone className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{nome}</p>
        <p className="text-muted-foreground truncate text-xs">{detalhe}</p>
      </div>
      <SinalDaEntidade entidadeId={entidadeId.toString()} />
      <Badge variant="secondary">{selo}</Badge>
    </Link>
  );
}
