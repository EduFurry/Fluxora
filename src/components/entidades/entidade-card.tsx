import { MenuItem } from '@/components/menu-item';
import { SinalDaEntidade } from '@/components/notificacoes/sinal';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils_shadcn';
import { ArrowRightIcon, SheetIcon } from 'lucide-react';
import Link from 'next/link';

type Props = {
  id: bigint;
  href: string;
  /** Mostra o menu de três pontinhos. */
  dono: boolean;
  nome: string;
  descricao: string | null;
  totalRegistro: number;
  totalCampo: number;
  lista_relacionada: string[];
};

const plural = (total: number, singular: string, plural: string) => `${total} ${total === 1 ? singular : plural}`;

/** Cartão de entidade no estilo "planilha": abre a tela de dados da entidade. */
export function EntidadeCard({ id, href, dono, nome, descricao, totalRegistro, totalCampo, lista_relacionada }: Props) {
  return (
    <div className="relative grid">
      <Link
        href={href}
        className="group bg-card hover:border-foreground/20 hover:bg-muted/40 focus-visible:ring-ring/50 flex flex-col gap-3 rounded-xl border p-4 transition-colors outline-none focus-visible:ring-3">
        <div className={cn('flex items-start gap-3', dono && 'pr-7')}>
          <div className="rounded-lg bg-emerald-500/10 p-2 text-emerald-600 dark:text-emerald-400">
            <SheetIcon className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{nome}</p>
            <p className="text-muted-foreground text-xs">
              {plural(totalRegistro, 'registro', 'registros')} · {plural(totalCampo, 'campo', 'campos')}
            </p>
          </div>
          <SinalDaEntidade entidadeId={id.toString()} className="mt-0.5" />
          {!dono && (
            <ArrowRightIcon className="text-muted-foreground size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          )}
        </div>
        {descricao && <p className="text-muted-foreground line-clamp-2 text-sm">{descricao}</p>}
        {lista_relacionada.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {lista_relacionada.map((relacionada) => (
              <Badge key={relacionada} variant="outline">
                → {relacionada}
              </Badge>
            ))}
          </div>
        )}
      </Link>
      {/* Fora do link: clicar no menu não abre a entidade. */}
      {dono && <MenuItem alvo={{ tipo: 'entidade', id: id.toString() }} nome={nome} href={`${href}/editar`} className="absolute top-3 right-3" />}
    </div>
  );
}
