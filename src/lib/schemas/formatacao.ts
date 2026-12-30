import { dataValida, lerNumero } from '@/lib/formatos';
import { ehData, ehNumerico, ehOpcao, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { comparavel } from '@/lib/texto';
import { z } from 'zod';

/**
 * Formatação condicional de colunas, como no Excel: "se o valor for maior que 1000, pinte de
 * vermelho". O dono da entidade define; vale para todos. Na mesma coluna vale a primeira regra
 * satisfeita, na ordem da lista.
 */

export const LISTA_COR = ['vermelho', 'laranja', 'amarelo', 'verde', 'azul', 'roxo', 'cinza'] as const;

export type CorFormatacao = (typeof LISTA_COR)[number];

export const ROTULO_COR: Record<CorFormatacao, string> = {
  vermelho: 'Vermelho',
  laranja: 'Laranja',
  amarelo: 'Amarelo',
  verde: 'Verde',
  azul: 'Azul',
  roxo: 'Roxo',
  cinza: 'Cinza',
};

/** Fundo + texto de cada cor (escritas por extenso para o Tailwind encontrá-las). */
export const CLASSE_COR: Record<CorFormatacao, string> = {
  vermelho: 'bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-200',
  laranja: 'bg-orange-100 text-orange-900 dark:bg-orange-950/70 dark:text-orange-200',
  amarelo: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-950/70 dark:text-yellow-200',
  verde: 'bg-green-100 text-green-900 dark:bg-green-950/70 dark:text-green-200',
  azul: 'bg-blue-100 text-blue-900 dark:bg-blue-950/70 dark:text-blue-200',
  roxo: 'bg-purple-100 text-purple-900 dark:bg-purple-950/70 dark:text-purple-200',
  cinza: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200',
};

/** As mesmas cores (tema claro) para a exportação em Excel: fundo e texto, em RGB. */
export const COR_EXCEL: Record<CorFormatacao, { fundo: string; texto: string }> = {
  vermelho: { fundo: 'FEE2E2', texto: '7F1D1D' },
  laranja: { fundo: 'FFEDD5', texto: '7C2D12' },
  amarelo: { fundo: 'FEF9C3', texto: '713F12' },
  verde: { fundo: 'DCFCE7', texto: '14532D' },
  azul: { fundo: 'DBEAFE', texto: '1E3A8A' },
  roxo: { fundo: 'F3E8FF', texto: '581C87' },
  cinza: { fundo: 'E4E4E7', texto: '27272A' },
};

export const LISTA_OPERADOR_FORMATACAO = [
  'maior',
  'maior_igual',
  'menor',
  'menor_igual',
  'igual',
  'diferente',
  'entre',
  'contem',
  'nao_contem',
  'comeca_com',
  'antes',
  'depois',
  'antes_de_hoje',
  'hoje',
  'vazio',
  'preenchido',
] as const;

export type OperadorFormatacao = (typeof LISTA_OPERADOR_FORMATACAO)[number];

export const ROTULO_OPERADOR_FORMATACAO: Record<OperadorFormatacao, string> = {
  maior: 'maior que',
  maior_igual: 'maior ou igual a',
  menor: 'menor que',
  menor_igual: 'menor ou igual a',
  igual: 'igual a',
  diferente: 'diferente de',
  entre: 'entre',
  contem: 'contém',
  nao_contem: 'não contém',
  comeca_com: 'começa com',
  antes: 'antes de',
  depois: 'depois de',
  antes_de_hoje: 'antes de hoje (vencido)',
  hoje: 'é hoje',
  vazio: 'está vazio',
  preenchido: 'está preenchido',
};

export const OPERADOR_FORMATACAO_POR_TIPO: Record<TipoCampo, OperadorFormatacao[]> = {
  numero: ['maior', 'maior_igual', 'menor', 'menor_igual', 'igual', 'diferente', 'entre', 'vazio', 'preenchido'],
  moeda: ['maior', 'maior_igual', 'menor', 'menor_igual', 'igual', 'diferente', 'entre', 'vazio', 'preenchido'],
  percentual: ['maior', 'maior_igual', 'menor', 'menor_igual', 'igual', 'diferente', 'entre', 'vazio', 'preenchido'],
  data: ['antes', 'depois', 'igual', 'entre', 'antes_de_hoje', 'hoje', 'vazio', 'preenchido'],
  data_hora: ['antes', 'depois', 'igual', 'entre', 'antes_de_hoje', 'hoje', 'vazio', 'preenchido'],
  texto: ['contem', 'nao_contem', 'igual', 'comeca_com', 'vazio', 'preenchido'],
  texto_longo: ['contem', 'nao_contem', 'vazio', 'preenchido'],
  opcao: ['igual', 'diferente', 'vazio', 'preenchido'],
  // Nos relacionamentos a regra olha o nome exibido do registro escolhido.
  relacionamento: ['contem', 'nao_contem', 'igual', 'comeca_com', 'vazio', 'preenchido'],
};

const LISTA_OPERADOR_SEM_VALOR: OperadorFormatacao[] = ['antes_de_hoje', 'hoje', 'vazio', 'preenchido'];

/** Quantos valores a condição pede: 0, 1 ou 2 ("entre"). */
export const totalValorOperador = (operador: OperadorFormatacao) => (operador === 'entre' ? 2 : LISTA_OPERADOR_SEM_VALOR.includes(operador) ? 0 : 1);

export const MAXIMO_REGRA = 100;

export const regraFormatacaoSchema = z.object({
  chave: z.string().max(36),
  operador: z.enum(LISTA_OPERADOR_FORMATACAO, 'Condição inválida.'),
  valor: z.string().trim().max(255, 'Valor muito longo (máx. 255).').nullish(),
  valor2: z.string().trim().max(255, 'Valor muito longo (máx. 255).').nullish(),
  cor: z.enum(LISTA_COR, 'Cor inválida.'),
  negrito: z.boolean(),
});

export type RegraFormatacao = z.infer<typeof regraFormatacaoSchema>;

export const listaRegraSchema = z.array(regraFormatacaoSchema).max(MAXIMO_REGRA, `Máximo de ${MAXIMO_REGRA} regras.`);

/**
 * Confere os valores da regra para o tipo da coluna e devolve a regra normalizada
 * (números com ponto, sem valores sobrando), ou a mensagem do problema.
 */
export function normalizarRegra(
  regra: RegraFormatacao,
  { tipo, nome: coluna, formato }: { tipo: TipoCampo; nome: string; formato: FormatoCampo }
): { regra: RegraFormatacao } | { erro: string } {
  if (!OPERADOR_FORMATACAO_POR_TIPO[tipo].includes(regra.operador)) return { erro: `A condição escolhida não vale para a coluna "${coluna}".` };

  const quantos = totalValorOperador(regra.operador);
  const lista_bruto = [regra.valor, regra.valor2].slice(0, quantos).map((valor) => valor?.trim() ?? '');
  const lista_normalizado: string[] = [];

  for (const bruto of lista_bruto) {
    if (!bruto) return { erro: `Preencha o valor da regra da coluna "${coluna}".` };

    if (ehNumerico(tipo)) {
      const numero = lerNumero(bruto, tipo);

      if (numero === null) return { erro: `Na coluna "${coluna}", "${bruto}" não é um número.` };
      lista_normalizado.push(String(numero));
    } else if (ehData(tipo)) {
      if (!dataValida(bruto)) return { erro: `Na coluna "${coluna}", "${bruto}" não é uma data válida.` };
      lista_normalizado.push(bruto);
    } else if (tipo === 'opcao' && !ehOpcao(formato, bruto)) return { erro: `Na coluna "${coluna}", a opção escolhida não existe mais.` };
    else lista_normalizado.push(bruto);
  }

  return { regra: { ...regra, valor: lista_normalizado[0] ?? null, valor2: lista_normalizado[1] ?? null } };
}

/**
 * A regra vale para este valor? `valor` é o conteúdo da célula (o nome exibido, nos
 * relacionamentos; a chave da opção, nas listas de opções); `hojeTexto` é a data de hoje em `AAAA-MM-DD`.
 */
export function regraSatisfeita(regra: RegraFormatacao, tipo: TipoCampo, valor: unknown, hojeTexto: string): boolean {
  const vazio = valor === null || valor === undefined || valor === '';

  if (regra.operador === 'vazio') return vazio;
  if (regra.operador === 'preenchido') return !vazio;
  // Quem nunca foi preenchido também é diferente de qualquer opção (como no filtro "não é nenhum de").
  if (tipo === 'opcao') return regra.operador === 'diferente' ? valor !== regra.valor : valor === regra.valor;
  if (vazio) return false;

  if (ehNumerico(tipo)) {
    const numero = typeof valor === 'number' ? valor : lerNumero(String(valor));
    const [a, b] = [Number(regra.valor), Number(regra.valor2)];

    if (numero === null) return false;

    switch (regra.operador) {
      case 'maior':
        return numero > a;
      case 'maior_igual':
        return numero >= a;
      case 'menor':
        return numero < a;
      case 'menor_igual':
        return numero <= a;
      case 'igual':
        return numero === a;
      case 'diferente':
        return numero !== a;
      case 'entre':
        return numero >= Math.min(a, b) && numero <= Math.max(a, b);
      default:
        return false;
    }
  }

  if (ehData(tipo)) {
    // Data e hora: vale o dia.
    const data = String(valor).slice(0, 10);
    const [a, b] = [regra.valor ?? '', regra.valor2 ?? ''];

    switch (regra.operador) {
      case 'antes':
        return data < a;
      case 'depois':
        return data > a;
      case 'igual':
        return data === a;
      case 'entre':
        return data >= (a < b ? a : b) && data <= (a < b ? b : a);
      case 'antes_de_hoje':
        return data < hojeTexto;
      case 'hoje':
        return data === hojeTexto;
      default:
        return false;
    }
  }

  const texto = comparavel(String(valor));
  const alvo = comparavel(regra.valor ?? '');

  switch (regra.operador) {
    case 'contem':
      return texto.includes(alvo);
    case 'nao_contem':
      return !texto.includes(alvo);
    case 'igual':
      return texto === alvo;
    case 'comeca_com':
      return texto.startsWith(alvo);
    default:
      return false;
  }
}

/** Primeira regra satisfeita pela célula, ou `undefined`. */
export const regraCelula = (lista_regra: RegraFormatacao[] | undefined, tipo: TipoCampo, valor: unknown, hojeTexto: string) =>
  lista_regra?.find((item) => regraSatisfeita(item, tipo, valor, hojeTexto));

/** Classes da primeira regra satisfeita pela célula, ou `undefined`. */
export function estiloCelula(lista_regra: RegraFormatacao[] | undefined, tipo: TipoCampo, valor: unknown, hojeTexto: string) {
  const regra = regraCelula(lista_regra, tipo, valor, hojeTexto);

  return regra ? `${CLASSE_COR[regra.cor]}${regra.negrito ? ' font-semibold' : ''}` : undefined;
}
