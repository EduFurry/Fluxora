import { PastaIcone } from '@/components/areas/pasta-icone';
import { MenuItem } from '@/components/menu-item';
import { SinalDaArea } from '@/components/notificacoes/sinal';
import { Badge } from '@/components/ui/badge';
import { UsersIcon } from 'lucide-react';
import Link from 'next/link';

type Props = {
  id: bigint;
  nome: string;
  cor: string;
  totalEntidade: number;
  compartilhada?: boolean;
  /** Texto auxiliar abaixo do nome (ex.: data ou dono). */
  detalhe: string;
  /** Selo opcional, ex.: permissão de quem recebeu o compartilhamento. */
  selo?: string;
  /** Mostra o menu de três pontinhos. */
  dono?: boolean;
};

/** Cartão de área de trabalho no estilo "pasta". */
export function AreaCard({ id, nome, cor, totalEntidade, compartilhada, detalhe, selo, dono }: Props) {
  const href = `/dashboard/areas/${id}`;

  return (
    <div className="relative">
      <Link
        href={href}
        className="group hover:bg-muted/60 focus-visible:ring-ring/50 flex flex-col items-center gap-2 rounded-xl p-4 text-center transition-colors outline-none focus-visible:ring-3">
        <div className="relative">
          <PastaIcone cor={cor} className="size-20 stroke-1 transition-transform group-hover:scale-105" />
          <span className="absolute bottom-3 left-3 text-xs font-medium text-black/80">{totalEntidade}</span>
          {compartilhada && <UsersIcon className="absolute right-3 bottom-3 size-3.5 text-black/80" aria-label="Compartilhada" />}
          <SinalDaArea areaId={id.toString()} className="ring-background absolute top-2 -right-1 ring-2" />
        </div>
        <div className="w-full min-w-0 space-y-0.5">
          <p className="truncate text-sm font-medium">{nome}</p>
          <p className="text-muted-foreground truncate text-xs">{detalhe}</p>
          {selo && (
            <Badge variant="secondary" className="mt-1">
              {selo}
            </Badge>
          )}
        </div>
      </Link>
      {/* Fora do link: clicar no menu não abre a área. */}
      {dono && <MenuItem alvo={{ tipo: 'area', id: id.toString() }} nome={nome} href={`${href}/configuracoes`} className="absolute top-2 right-2" />}
    </div>
  );
}
