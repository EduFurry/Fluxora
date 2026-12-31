'use client';

import { IconeCategoria } from '@/components/notificacoes/icone-categoria';
import { ItemNotificacao } from '@/components/notificacoes/item-notificacao';
import { useNotificacao } from '@/components/notificacoes/provedor';
import { contarNotificacao } from '@/components/notificacoes/sinal';
import type { NotificacaoTela } from '@/components/notificacoes/tipos';
import { Button, buttonVariants } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { type Filtro, filtroPadrao, filtroRegistro } from '@/lib/schemas/filtros';
import { type Categoria, CLASSE_CATEGORIA, maisGrave } from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';
import { BellIcon, CheckCheckIcon, CheckIcon, ChevronDownIcon, LoaderCircle, RefreshCwIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';

/** O que mudou numa célula desde a última vez que a pessoa disse que viu. */
export type AvisoCelula = {
  categoria: Categoria;
  /** Valor antes da primeira mudança não vista. Vazio = não tinha valor. */
  era: string;
  /** "Valor: R$ 100,00 → R$ 150,00. Maria alterou P1, 30/12/2026 10:32". */
  detalhe: string;
};

/** O que a pessoa ainda não viu num registro. */
export type AvisoRegistro = { categoria: Categoria; lista_notificacao: NotificacaoTela[]; celulaPorChave: Record<string, AvisoCelula> };

/** Junta as notificações não vistas por registro. Elas vêm da mais nova à mais antiga. */
export function reunirAviso(lista_notificacao: NotificacaoTela[]): Map<string, AvisoRegistro> {
  const grupoPorRegistro = Map.groupBy(
    lista_notificacao.flatMap((notificacao) => notificacao.lista_registro.map((registroId) => ({ registroId, notificacao }))),
    (item) => item.registroId
  );

  return new Map(
    [...grupoPorRegistro].map(([registroId, grupo]) => {
      const lista_grupo = grupo.map((item) => item.notificacao);
      const mudancaPorChave = new Map<string, { coluna: string; era: string; agora: string; ultima: NotificacaoTela; lista_categoria: Categoria[] }>();

      for (const notificacao of lista_grupo)
        for (const { chave, coluna, de, para } of notificacao.lista_mudanca) {
          const nova = mudancaPorChave.get(chave) ?? { coluna, era: de, agora: para, ultima: notificacao, lista_categoria: [] };

          mudancaPorChave.set(chave, { ...nova, era: de, lista_categoria: [...nova.lista_categoria, notificacao.categoria] });
        }

      const lista_celula = [...mudancaPorChave].flatMap(([chave, { coluna, era, agora, ultima, lista_categoria }]): [string, AvisoCelula][] =>
        // Mudou e voltou: não há o que marcar na célula. As notificações continuam na linha.
        era === agora
          ? []
          : [
              [
                chave,
                {
                  categoria: maisGrave(lista_categoria),
                  era,
                  detalhe: `${coluna}: ${era || 'vazio'} → ${agora || 'vazio'}. ${ultima.descricao}, ${ultima.quando}`,
                },
              ],
            ]
      );

      return [
        registroId,
        {
          categoria: maisGrave(lista_grupo.map((notificacao) => notificacao.categoria)),
          lista_notificacao: lista_grupo,
          celulaPorChave: Object.fromEntries(lista_celula),
        },
      ];
    })
  );
}

/** Valor de antes, embaixo do atual, numa célula que mudou. */
export const ValorAnterior = ({ aviso }: { aviso: AvisoCelula }) => (
  <span className="block max-w-60 truncate text-xs leading-4 font-normal opacity-80">era {aviso.era || 'vazio'}</span>
);

/** Ícone da linha com o que a pessoa ainda não viu nela. Clicar mostra os detalhes e deixa marcar como visto. */
export function IconeAviso({ aviso: { categoria, lista_notificacao } }: { aviso: AvisoRegistro }) {
  const { marcar } = useNotificacao();
  const [marcando, startMarcacao] = useTransition();
  const { length: total } = lista_notificacao;

  return (
    <Popover>
      <PopoverTrigger
        type="button"
        title={lista_notificacao.map((notificacao) => notificacao.titulo).join(' · ')}
        aria-label={`Ver ${contarNotificacao(total)} neste registro`}
        className="focus-visible:ring-ring/50 rounded-full outline-none focus-visible:ring-3">
        <IconeCategoria categoria={categoria} className="text-current dark:text-current" />
      </PopoverTrigger>
      <PopoverContent side="right" align="start" className="max-h-96 w-80 gap-4 overflow-auto p-3">
        <PopoverTitle className="sr-only">Notificações deste registro</PopoverTitle>
        {lista_notificacao.map((notificacao) => (
          <ItemNotificacao key={notificacao.id} notificacao={notificacao} />
        ))}
        <Button
          size="sm"
          variant="outline"
          onClick={() => startMarcacao(async () => void (await marcar({ lista_id: lista_notificacao.map((notificacao) => notificacao.id) })))}
          disabled={marcando}>
          {marcando ? <LoaderCircle className="animate-spin" /> : <CheckIcon />}
          {total === 1 ? 'Marcar como vista' : 'Marcar como vistas'}
        </Button>
      </PopoverContent>
    </Popover>
  );
}

type PropsFaixa = {
  entidadeId: string;
  /** As não vistas quando a tabela foi carregada, da mais nova à mais antiga. */
  lista_notificacao: NotificacaoTela[];
  /** Há outras não vistas, mais antigas, que não estão em `lista_notificacao`. */
  mais: boolean;
  filtro: Filtro;
  ocupado: boolean;
  aoFiltrar: (filtro: Filtro) => void;
  /** Busca os registros de novo. */
  aoAtualizar: () => void;
};

/** Faixa acima da tabela: quantas notificações dela a pessoa ainda não viu, e o que fazer com elas. */
export function FaixaNotificacao({ entidadeId, lista_notificacao, mais, filtro, ocupado, aoFiltrar, aoAtualizar }: PropsFaixa) {
  const { resumo, marcar, foiVista } = useNotificacao();
  const [aberta, setAberta] = useState(false);
  const [marcando, startMarcacao] = useTransition();
  const sinal = resumo.sinalPorEntidade[entidadeId];
  const lista_nova = lista_notificacao.filter((notificacao) => !foiVista(notificacao));
  const lista_registro = [...new Set(lista_nova.flatMap((notificacao) => notificacao.lista_registro))];
  /** Mais nova que a tabela: os valores na tela ainda são os de antes. */
  const chegouOutra = !!sinal && BigInt(sinal.ultima) > BigInt(lista_notificacao[0]?.id ?? 0);

  if (!sinal && !filtro.registros) return null;

  return (
    <section
      className={cn(
        'grid gap-3 rounded-lg border px-3 py-2 text-sm',
        sinal ? [CLASSE_CATEGORIA[sinal.categoria].fundo, CLASSE_CATEGORIA[sinal.categoria].borda] : 'bg-muted/40'
      )}
      aria-label="Notificações desta entidade">
      <div className="flex flex-wrap items-center gap-2">
        {sinal ? (
          <IconeCategoria categoria={sinal.categoria} className="text-current dark:text-current" />
        ) : (
          <BellIcon className="text-muted-foreground size-4 shrink-0" />
        )}
        <p className="min-w-0" role="status">
          {sinal ? (
            <strong className="font-semibold">{contarNotificacao(sinal.total)}</strong>
          ) : (
            'Mostrando só os registros das notificações, de qualquer período'
          )}
          {mais && lista_nova.length > 0 && ` (marcadas na tabela só as ${lista_nova.length.toLocaleString('pt-BR')} mais recentes)`}.
          {chegouOutra && ' Algo mudou depois que esta tabela foi carregada.'}
        </p>
        <div className="text-foreground ml-auto flex flex-wrap gap-1">
          {chegouOutra && (
            <Button type="button" variant="outline" size="sm" onClick={aoAtualizar} disabled={ocupado}>
              <RefreshCwIcon />
              Atualizar tabela
            </Button>
          )}
          {lista_nova.length > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={() => setAberta(!aberta)} aria-expanded={aberta}>
              Detalhes
              <ChevronDownIcon className={cn('transition-transform', aberta && 'rotate-180')} />
            </Button>
          )}
          {filtro.registros ? (
            <Button type="button" variant="outline" size="sm" onClick={() => aoFiltrar(filtroPadrao())} disabled={ocupado}>
              Voltar aos registros deste mês
            </Button>
          ) : (
            lista_registro.length > 0 && (
              <Button type="button" variant="outline" size="sm" onClick={() => aoFiltrar(filtroRegistro(lista_registro))} disabled={ocupado}>
                Ver só {lista_registro.length === 1 ? 'esse registro' : 'esses registros'}
              </Button>
            )
          )}
          {lista_nova.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => startMarcacao(async () => void (await marcar({ entidadeId, ate: lista_notificacao[0].id })))}
              disabled={marcando}>
              {marcando ? <LoaderCircle className="animate-spin" /> : <CheckCheckIcon />}
              Marcar {sinal?.total === 1 ? 'como vista' : 'todas como vistas'}
            </Button>
          )}
        </div>
      </div>
      {aberta && lista_nova.length > 0 && (
        <div className="bg-background text-foreground grid max-h-80 gap-4 overflow-auto rounded-md border p-3">
          {lista_nova.map((notificacao) => (
            <ItemNotificacao key={notificacao.id} notificacao={notificacao} />
          ))}
          <Link href="/dashboard/notificacoes" className={buttonVariants({ variant: 'link', size: 'sm', className: 'justify-self-start px-0' })}>
            Ver todas as notificações
          </Link>
        </div>
      )}
    </section>
  );
}
