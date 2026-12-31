'use client';

import { useNotificacao } from '@/components/notificacoes/provedor';
import type { ResumoNotificacao, SinalEntidade } from '@/components/notificacoes/tipos';
import { CLASSE_CATEGORIA, maisGrave } from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';

export type Sinal = Pick<SinalEntidade, 'total' | 'categoria'>;

export const contarNotificacao = (total: number) => `${total.toLocaleString('pt-BR')} ${total === 1 ? 'notificação não vista' : 'notificações não vistas'}`;

/** O que não foi visto nas entidades escolhidas, somado; `null` se não há nada. */
export function somarSinal(
  { sinalPorEntidade }: ResumoNotificacao,
  escolher: (sinal: SinalEntidade, entidadeId: string) => boolean = () => true
): Sinal | null {
  const lista_sinal = Object.entries(sinalPorEntidade).flatMap(([entidadeId, sinal]) => (escolher(sinal, entidadeId) ? [sinal] : []));

  if (!lista_sinal.length) return null;

  return { total: lista_sinal.reduce((soma, sinal) => soma + sinal.total, 0), categoria: maisGrave(lista_sinal.map((sinal) => sinal.categoria)) };
}

/** Contador do que a pessoa ainda não viu, na cor da mais grave. Não aparece se não há nada. */
export function SinalNotificacao({ sinal, className }: { sinal: Sinal | null | undefined; className?: string }) {
  if (!sinal) return null;

  return (
    <span
      title={contarNotificacao(sinal.total)}
      className={cn(
        'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums',
        CLASSE_CATEGORIA[sinal.categoria].selo,
        className
      )}>
      <span aria-hidden>{sinal.total > 99 ? '99+' : sinal.total}</span>
      <span className="sr-only">{contarNotificacao(sinal.total)}</span>
    </span>
  );
}

/** Contador no cartão de uma entidade. */
export function SinalDaEntidade({ entidadeId, className }: { entidadeId: string; className?: string }) {
  return <SinalNotificacao sinal={useNotificacao().resumo.sinalPorEntidade[entidadeId]} className={className} />;
}

/** Contador no cartão de uma área: soma o das entidades dela. */
export function SinalDaArea({ areaId, className }: { areaId: string; className?: string }) {
  return <SinalNotificacao sinal={somarSinal(useNotificacao().resumo, (sinal) => sinal.areaId === areaId)} className={className} />;
}
