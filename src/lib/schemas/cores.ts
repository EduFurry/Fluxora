/** Paleta das marcações nos registros: a formatação condicional e a bandeira das opções. */

export const LISTA_COR = ['vermelho', 'laranja', 'amarelo', 'verde', 'azul', 'roxo', 'cinza'] as const;

export type Cor = (typeof LISTA_COR)[number];

export const ROTULO_COR: Record<Cor, string> = {
  vermelho: 'Vermelho',
  laranja: 'Laranja',
  amarelo: 'Amarelo',
  verde: 'Verde',
  azul: 'Azul',
  roxo: 'Roxo',
  cinza: 'Cinza',
};

/** Fundo + texto de cada cor (escritas por extenso para o Tailwind encontrá-las). */
export const CLASSE_COR: Record<Cor, string> = {
  vermelho: 'bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-200',
  laranja: 'bg-orange-100 text-orange-900 dark:bg-orange-950/70 dark:text-orange-200',
  amarelo: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-950/70 dark:text-yellow-200',
  verde: 'bg-green-100 text-green-900 dark:bg-green-950/70 dark:text-green-200',
  azul: 'bg-blue-100 text-blue-900 dark:bg-blue-950/70 dark:text-blue-200',
  roxo: 'bg-purple-100 text-purple-900 dark:bg-purple-950/70 dark:text-purple-200',
  cinza: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200',
};

/**
 * Só o ícone, forte o bastante para se destacar também sobre os fundos de {@link CLASSE_COR}. Com `!`
 * porque as listas de escolha pintam de uma cor só tudo o que está na opção em foco.
 */
export const CLASSE_BANDEIRA: Record<Cor, string> = {
  vermelho: 'text-red-600! dark:text-red-500!',
  laranja: 'text-orange-500! dark:text-orange-400!',
  amarelo: 'text-yellow-500! dark:text-yellow-400!',
  verde: 'text-green-600! dark:text-green-500!',
  azul: 'text-blue-600! dark:text-blue-400!',
  roxo: 'text-purple-600! dark:text-purple-400!',
  cinza: 'text-zinc-500! dark:text-zinc-400!',
};

/** As mesmas cores (tema claro) para a exportação em Excel, em RGB: fundo e texto da formatação, e texto da opção com bandeira. */
export const COR_EXCEL: Record<Cor, { fundo: string; texto: string; bandeira: string }> = {
  vermelho: { fundo: 'FEE2E2', texto: '7F1D1D', bandeira: 'DC2626' },
  laranja: { fundo: 'FFEDD5', texto: '7C2D12', bandeira: 'EA580C' },
  amarelo: { fundo: 'FEF9C3', texto: '713F12', bandeira: 'CA8A04' },
  verde: { fundo: 'DCFCE7', texto: '14532D', bandeira: '16A34A' },
  azul: { fundo: 'DBEAFE', texto: '1E3A8A', bandeira: '2563EB' },
  roxo: { fundo: 'F3E8FF', texto: '581C87', bandeira: '9333EA' },
  cinza: { fundo: 'E4E4E7', texto: '27272A', bandeira: '71717A' },
};
