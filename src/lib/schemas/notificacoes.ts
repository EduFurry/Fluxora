import { idSchema } from '@/lib/schemas/comum';
import { condicaoSchema } from '@/lib/schemas/filtros';
import { z } from 'zod';

/**
 * Notificações: o dono define, na entidade ou no fluxo, o que merece um aviso, com que aparência e por
 * quanto tempo ele fica guardado. Quem grava e lê é `src/lib/notificacoes.ts`.
 */

/** O que alguém fez com um registro. */
export const LISTA_EVENTO = ['cadastro', 'alteracao', 'exclusao'] as const;

export type EventoNotificacao = (typeof LISTA_EVENTO)[number];

/** Da menos para a mais grave: se um evento dispara várias regras, aparece a mais grave. */
export const LISTA_CATEGORIA = ['informacao', 'sucesso', 'advertencia', 'urgente'] as const;

export type Categoria = (typeof LISTA_CATEGORIA)[number];

export const ROTULO_CATEGORIA: Record<Categoria, string> = { informacao: 'Informação', sucesso: 'Sucesso', advertencia: 'Advertência', urgente: 'Urgente' };

/** Cores de cada categoria (escritas por extenso para o Tailwind encontrá-las). */
export const CLASSE_CATEGORIA: Record<
  Categoria,
  {
    /** Fundo suave e texto. */ fundo: string;
    /** Cor forte: contadores. */ selo: string;
    borda: string;
    /** Só o ícone, sobre o fundo da tela. */ icone: string;
  }
> = {
  informacao: {
    fundo: 'bg-blue-100 text-blue-900 dark:bg-blue-950/70 dark:text-blue-200',
    selo: 'bg-blue-600 text-white',
    borda: 'border-blue-300 dark:border-blue-800',
    icone: 'text-blue-600 dark:text-blue-400',
  },
  sucesso: {
    fundo: 'bg-green-100 text-green-900 dark:bg-green-950/70 dark:text-green-200',
    selo: 'bg-green-700 text-white',
    borda: 'border-green-300 dark:border-green-800',
    icone: 'text-green-700 dark:text-green-400',
  },
  advertencia: {
    fundo: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-950/70 dark:text-yellow-200',
    selo: 'bg-yellow-400 text-yellow-950',
    borda: 'border-yellow-400 dark:border-yellow-700',
    icone: 'text-yellow-600 dark:text-yellow-400',
  },
  urgente: {
    fundo: 'bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-200',
    selo: 'bg-red-600 text-white',
    borda: 'border-red-300 dark:border-red-800',
    icone: 'text-red-600 dark:text-red-400',
  },
};

/** A mais grave das categorias. */
export const maisGrave = (lista_categoria: Categoria[]) => LISTA_CATEGORIA.findLast((categoria) => lista_categoria.includes(categoria)) ?? 'informacao';

/** Prazo em que a notificação fica guardada, em horas. */
export const RETENCAO_PADRAO = 15 * 24;
export const RETENCAO_MAXIMA = 365 * 24;

export const TAMANHO_TITULO = 120;

/** Notificações carregadas por vez na lista. */
export const LOTE_NOTIFICACAO = 50;

/** Notificações não vistas que a tabela de uma entidade marca: as mais recentes. */
export const MAXIMO_AVISO_TABELA = 300;

/** Quais notificações a pessoa marca como vistas. */
export const marcacaoNotificacaoSchema = z.union([
  z.object({ lista_id: z.array(idSchema).min(1).max(1_000) }),
  /** Todas até a mais recente que ela tinha na tela, numa entidade ou em todas (`null`). */
  z.object({ entidadeId: idSchema.nullable(), ate: idSchema }),
]);

export type MarcacaoNotificacao = z.output<typeof marcacaoNotificacaoSchema>;

export const MAXIMO_REGRA_NOTIFICACAO = 20;

export const regraNotificacaoSchema = z.object({
  evento: z.enum(LISTA_EVENTO, 'Escolha o que dispara cada notificação.'),
  /** Na alteração: colunas que contam, ou `null` para qualquer uma. Num fluxo, são as da origem. */
  lista_chave: z.array(z.string().max(36)).min(1, 'Escolha quais colunas disparam a notificação, ou marque "Qualquer coluna".').max(100).nullable(),
  /** O registro precisa cumprir todas. Só nas regras de entidade. */
  lista_condicao: z.array(condicaoSchema).max(20, 'Máximo de 20 condições por notificação.').default([]),
  categoria: z.enum(LISTA_CATEGORIA, 'Escolha a categoria de cada notificação.'),
  /** Vazio = {@link tituloAutomatico}. */
  titulo: z.string().trim().max(TAMANHO_TITULO, `Título muito longo (máx. ${TAMANHO_TITULO} caracteres).`),
  /** Em horas. */
  retencao: z
    .number('Informe por quanto tempo guardar cada notificação.')
    .int('O prazo precisa ser um número inteiro.')
    .min(1, 'O prazo mínimo é de 1 hora.')
    .max(RETENCAO_MAXIMA, `O prazo máximo é de ${RETENCAO_MAXIMA / 24} dias.`),
  /** Avisa também quem fez a ação. */
  avisarAutor: z.boolean(),
});

export type RegraNotificacao = z.infer<typeof regraNotificacaoSchema>;

export const listaRegraNotificacaoSchema = z
  .array(regraNotificacaoSchema)
  .max(MAXIMO_REGRA_NOTIFICACAO, `Máximo de ${MAXIMO_REGRA_NOTIFICACAO} notificações por entidade ou fluxo.`);

/**
 * O que um fluxo avisa enquanto o dono não define nada: qualquer mudança que chegue pela origem. Avisa
 * também quem a fez, porque o efeito aparece em outra tabela, que a pessoa não está vendo.
 */
export const LISTA_AVISO_PADRAO: RegraNotificacao[] = [
  { evento: 'alteracao', lista_chave: null, lista_condicao: [], categoria: 'advertencia', titulo: '', retencao: RETENCAO_PADRAO, avisarAutor: true },
];

/**
 * Título de quem não escreveu um.
 *
 * @param origem Entidade de onde o evento veio, quando foi por um fluxo.
 */
export function tituloAutomatico(evento: EventoNotificacao, total: number, origem: string | null) {
  const varios = total > 1 ? total.toLocaleString('pt-BR') : null;

  switch (evento) {
    case 'cadastro':
      if (origem) return varios ? `${varios} registros de ${origem}` : `Novo registro de ${origem}`;

      return varios ? `${varios} registros adicionados` : 'Registro adicionado';
    case 'alteracao':
      if (origem) return varios ? `${varios} registros mudaram em ${origem}` : `Mudou em ${origem}`;

      return varios ? `${varios} registros alterados` : 'Registro alterado';
    case 'exclusao':
      if (origem) return varios ? `${varios} registros excluídos em ${origem}` : `Excluído em ${origem}`;

      return varios ? `${varios} registros excluídos` : 'Registro excluído';
  }
}
