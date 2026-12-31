import type { Categoria, EventoNotificacao } from '@/lib/schemas/notificacoes';

/** O que mudou numa coluna, já no formato de exibição. Vazio = sem valor. */
export type MudancaColuna = { chave: string; coluna: string; de: string; para: string };

/** Notificação como a pessoa a vê: só com as colunas a que ela tem acesso. */
export type NotificacaoTela = {
  id: string;
  evento: EventoNotificacao;
  categoria: Categoria;
  titulo: string;
  /** "Maria alterou Pedido 123". */
  descricao: string;
  lista_mudanca: MudancaColuna[];
  /** Registros para abrir. Vazia se foram excluídos. */
  lista_registro: string[];
  entidadeId: string;
  entidadeNome: string;
  areaId: string;
  areaNome: string;
  quando: string;
  /** Até quando fica guardada. */
  ate: string;
  vista: boolean;
};

/** Parte de uma lista de notificações, da mais nova à mais antiga. */
export type LoteNotificacao = {
  lista_notificacao: NotificacaoTela[];
  /** ID de onde continuar: só há mais antigas que ele. `null` = a lista acabou. */
  proxima: string | null;
};

/** Notificações que a pessoa ainda não viu numa entidade. */
export type SinalEntidade = {
  total: number;
  /** A mais grave delas. */
  categoria: Categoria;
  /** ID da mais recente. */
  ultima: string;
  areaId: string;
  /** A área é da própria pessoa. */
  minha: boolean;
};

export type ResumoNotificacao = {
  sinalPorEntidade: Record<string, SinalEntidade>;
  /** ID da mais recente de todas: o que vier depois é novidade. */
  ultima: string;
};

/** Resposta de `/api/notificacoes`. */
export type NovidadeNotificacao = {
  resumo: ResumoNotificacao;
  /** As que chegaram desde a última pergunta: só as primeiras. */
  lista_nova: NotificacaoTela[];
  /** Chegaram mais do que as de `lista_nova`. */
  mais: boolean;
};
