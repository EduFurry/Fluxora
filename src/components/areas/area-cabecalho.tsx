import { PastaIcone } from '@/components/areas/pasta-icone';
import { CompartilharDialog } from '@/components/compartilhamento/compartilhar-dialog';
import { Badge } from '@/components/ui/badge';
import type { PapelArea } from '@/lib/acesso';
import { cn } from '@/lib/utils_shadcn';
import Link from 'next/link';

type Props = {
  areaId: bigint;
  nome: string;
  descricao: string | null;
  cor: string;
  papel: PapelArea;
  abaAtiva: 'entidades' | 'formularios' | 'fluxos' | 'configuracoes';
};

/** Título da área de trabalho + abas de navegação. Fluxos e Configurações só aparecem para o dono. */
export function AreaCabecalho({ areaId, nome, descricao, cor, papel, abaAtiva }: Props) {
  const dono = papel === 'dono';
  const lista_aba = [
    { chave: 'entidades', titulo: 'Entidades', href: `/dashboard/areas/${areaId}` },
    { chave: 'formularios', titulo: 'Formulários', href: `/dashboard/areas/${areaId}/formularios` },
    ...(dono
      ? [
          { chave: 'fluxos', titulo: 'Fluxos', href: `/dashboard/areas/${areaId}/fluxos` },
          { chave: 'configuracoes', titulo: 'Configurações', href: `/dashboard/areas/${areaId}/configuracoes` },
        ]
      : []),
  ];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <PastaIcone cor={cor} className="size-8 shrink-0" />
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">{nome}</h1>
            {descricao && <p className="text-muted-foreground text-sm">{descricao}</p>}
          </div>
        </div>
        {!dono && <Badge variant="secondary">{papel === 'edicao' ? 'Pode editar' : 'Pode ver'}</Badge>}
        {/* Nas configurações, o compartilhamento já está na própria página. */}
        {dono && abaAtiva !== 'configuracoes' && <CompartilharDialog alvo={{ tipo: 'area', id: areaId.toString() }} nome={nome} />}
      </div>

      <nav className="flex border-b sm:gap-1" aria-label="Seções da área">
        {lista_aba.map((aba) => (
          <Link
            key={aba.chave}
            href={aba.href}
            aria-current={aba.chave === abaAtiva ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 px-1.5 py-2 text-sm transition-colors sm:px-3',
              aba.chave === abaAtiva ? 'border-primary font-medium' : 'text-muted-foreground hover:text-foreground border-transparent'
            )}>
            {aba.titulo}
          </Link>
        ))}
      </nav>
    </>
  );
}
