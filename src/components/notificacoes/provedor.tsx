'use client';

import { marcarNotificacao } from '@/app/actions/notificacoes';
import { IconeCategoria } from '@/components/notificacoes/icone-categoria';
import { linkNotificacao, ListaMudanca } from '@/components/notificacoes/item-notificacao';
import type { NotificacaoTela, NovidadeNotificacao, ResumoNotificacao } from '@/components/notificacoes/tipos';
import type { Categoria } from '@/lib/schemas/notificacoes';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

/** De quanto em quanto tempo pergunta se há novas, só com a aba à vista. */
const INTERVALO = 30_000;

/** Espera depois de uma ação da própria pessoa: várias seguidas viram uma pergunta só. */
const ESPERA_ACAO = 1_000;

/** Tempo de cada aviso na tela. Quem não viu a tempo ainda tem o contador e a lista. */
const DURACAO = 8_000;

const TIPO_TOAST = { informacao: 'info', sucesso: 'success', advertencia: 'warning', urgente: 'error' } as const satisfies Record<Categoria, string>;

/** Estas (IDs), ou todas até a mais recente na tela (`ate`), numa entidade ou em todas (`null`). */
type Marcacao = { lista_id: string[] } | { entidadeId: string | null; ate: string };

type Contexto = {
  resumo: ResumoNotificacao;
  /** Pergunta logo se há novas. Chame depois de gravar algo sem recarregar a tela; quando ela recarrega, já acontece. */
  verificar: () => void;
  /** Marca como vistas. @returns `false` se não deu certo (a pessoa já foi avisada). */
  marcar: (marcacao: Marcacao) => Promise<boolean>;
  /**
   * A pessoa já viu esta? Inclui o que ela marcou desde que a tela foi carregada: marcar não busca os
   * registros de novo, o que tiraria do lugar uma tabela em edição.
   */
  foiVista: (notificacao: Pick<NotificacaoTela, 'id' | 'entidadeId' | 'vista'>) => boolean;
};

const ContextoNotificacao = createContext<Contexto | null>(null);

export function useNotificacao() {
  const contexto = use(ContextoNotificacao);

  if (!contexto) throw new Error('useNotificacao precisa estar dentro de ProvedorNotificacao.');

  return contexto;
}

/**
 * Notificações da pessoa em todas as telas: o que ainda não foi visto (menu, cartões e tabela) e as
 * que chegam com a tela aberta. A hospedagem não aceita conexões que ficam abertas, então a tela
 * pergunta de tempos em tempos, ao trocar de página e ao voltar para a aba.
 */
export function ProvedorNotificacao({ inicial, children }: { inicial: ResumoNotificacao; children: React.ReactNode }) {
  const [resumo, setResumo] = useState(inicial);
  const [inicialAnterior, setInicialAnterior] = useState(inicial);
  const [lista_marcacao, setListaMarcacao] = useState<Marcacao[]>([]);
  const router = useRouter();
  const caminho = usePathname();
  /** Até onde a pessoa já foi avisada na hora. Nunca volta: marcar como vista diminui `resumo.ultima`. */
  const conhecida = useRef(BigInt(inicial.ultima));
  const sequencia = useRef(0);
  const encerrada = useRef(false);
  const agendada = useRef<ReturnType<typeof setTimeout>>(undefined);

  // O servidor montou a tela de novo: o resumo dele é mais novo que o daqui.
  if (inicial !== inicialAnterior) {
    setInicialAnterior(inicial);
    setResumo(inicial);
  }

  const avisar = useCallback(
    ({ lista_nova, mais }: NovidadeNotificacao) => {
      for (const notificacao of lista_nova.toReversed()) {
        const { id, categoria, titulo, descricao, lista_mudanca, lista_registro, entidadeId, entidadeNome } = notificacao;

        toast[TIPO_TOAST[categoria]](titulo, {
          // Outra mudança no mesmo registro atualiza o aviso que já está na tela.
          id: `notificacao-${entidadeId}-${lista_registro[0] ?? id}`,
          icon: <IconeCategoria categoria={categoria} />,
          description: (
            <div className="text-foreground">
              <p>
                {descricao}, em {entidadeNome}
              </p>
              <ListaMudanca lista_mudanca={lista_mudanca} maximo={3} />
            </div>
          ),
          action: { label: 'Abrir', onClick: () => router.push(linkNotificacao(notificacao)) },
          duration: DURACAO,
        });
      }

      if (mais)
        toast.info('Há mais notificações novas.', {
          id: 'notificacao-mais',
          action: { label: 'Ver todas', onClick: () => router.push('/dashboard/notificacoes') },
          duration: DURACAO,
        });
    },
    [router]
  );

  const consultar = useCallback(async () => {
    clearTimeout(agendada.current);

    if (encerrada.current) return;

    const pedido = ++sequencia.current;

    try {
      const resposta = await fetch(`/api/notificacoes?depois=${conhecida.current}`, { cache: 'no-store' });

      // A sessão acabou: a próxima página que a pessoa abrir leva ao login.
      if (resposta.status === 401) encerrada.current = true;
      if (!resposta.ok) return;

      const novidade: NovidadeNotificacao = await resposta.json();

      // Uma pergunta mais nova já saiu, talvez depois de a pessoa marcar algo como visto: vale a resposta dela.
      if (pedido !== sequencia.current) return;

      setResumo(novidade.resumo);
      avisar(novidade);

      if (BigInt(novidade.resumo.ultima) > conhecida.current) conhecida.current = BigInt(novidade.resumo.ultima);
    } catch {
      // Sem conexão: tenta de novo na próxima vez.
    }
  }, [avisar]);

  const verificar = useCallback(() => {
    clearTimeout(agendada.current);
    agendada.current = setTimeout(consultar, ESPERA_ACAO);
  }, [consultar]);

  useEffect(() => {
    const consultarVisivel = () => void (document.visibilityState === 'visible' && consultar());
    const intervalo = setInterval(consultarVisivel, INTERVALO);

    document.addEventListener('visibilitychange', consultarVisivel);

    return () => {
      clearInterval(intervalo);
      clearTimeout(agendada.current);
      document.removeEventListener('visibilitychange', consultarVisivel);
    };
  }, [consultar]);

  // A pessoa mudou de página (o layout não é refeito, e os contadores são dele) ou acabou de gravar algo (a tela inteira é refeita).
  const telaAnterior = useRef({ caminho, inicial });

  useEffect(() => {
    if (telaAnterior.current.caminho === caminho && telaAnterior.current.inicial === inicial) return;

    telaAnterior.current = { caminho, inicial };
    void consultar();
  }, [caminho, inicial, consultar]);

  const marcar = useCallback(
    async (marcacao: Marcacao) => {
      const resultado = await marcarNotificacao(marcacao).catch(() => ({ erro: 'Não foi possível marcar como vista. Confira a conexão.' }));

      if (resultado) {
        toast.error(resultado.erro);
        return false;
      }

      setListaMarcacao((lista_atual) => [...lista_atual, marcacao]);
      await consultar();

      return true;
    },
    [consultar]
  );

  const contexto = useMemo((): Contexto => {
    const lista_id = new Set(lista_marcacao.flatMap((marcacao) => ('lista_id' in marcacao ? marcacao.lista_id : [])));
    const lista_ate = lista_marcacao.flatMap((marcacao) => ('ate' in marcacao ? [{ entidadeId: marcacao.entidadeId, ate: BigInt(marcacao.ate) }] : []));

    return {
      resumo,
      verificar,
      marcar,
      foiVista: ({ id, entidadeId, vista }) =>
        vista || lista_id.has(id) || lista_ate.some((item) => (item.entidadeId ?? entidadeId) === entidadeId && BigInt(id) <= item.ate),
    };
  }, [resumo, verificar, marcar, lista_marcacao]);

  return <ContextoNotificacao value={contexto}>{children}</ContextoNotificacao>;
}
