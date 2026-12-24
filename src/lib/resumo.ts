import { formatarDataCurta } from '@/lib/datas';
import type { TipoCampo } from '@/lib/schemas/entidades';

/** Linha de resumo da tabela, como a barra de status do Excel. */

export const FUNCOES_RESUMO = ['nenhum', 'soma', 'media', 'mediana', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios', 'sim', 'nao'] as const;

export type FuncaoResumo = (typeof FUNCOES_RESUMO)[number];

export const ROTULOS_RESUMO: Record<FuncaoResumo, string> = {
  nenhum: 'Nenhum',
  soma: 'Soma',
  media: 'Média',
  mediana: 'Mediana',
  minimo: 'Mínimo',
  maximo: 'Máximo',
  contagem: 'Contagem',
  unicos: 'Valores únicos',
  vazios: 'Vazios',
  sim: 'Qtd. de Sim',
  nao: 'Qtd. de Não',
};

export const RESUMOS_POR_TIPO: Record<TipoCampo, FuncaoResumo[]> = {
  numero: ['nenhum', 'soma', 'media', 'mediana', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  data: ['nenhum', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  texto: ['nenhum', 'contagem', 'unicos', 'vazios'],
  texto_longo: ['nenhum', 'contagem', 'vazios'],
  booleano: ['nenhum', 'sim', 'nao'],
  relacionamento: ['nenhum', 'contagem', 'unicos', 'vazios'],
};

export const resumoPadrao = (tipo: TipoCampo): FuncaoResumo => (tipo === 'numero' ? 'soma' : 'nenhum');

const inteiro = new Intl.NumberFormat('pt-BR');
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 });
const exato = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 10 });

const vazio = (valor: unknown) => valor === null || valor === undefined || valor === '';

/**
 * Arredonda resíduos de ponto flutuante (0,1 + 0,2 = 0,30000000000000004) mantendo 15 dígitos
 * significativos — o máximo exato de um double, seja a soma pequena ou na casa dos milhões.
 */
const arredondar = (numero: number) => Number(numero.toPrecision(15));

/**
 * Calcula o resumo de uma coluna. `valores` traz o valor de cada linha (o ID do registro
 * escolhido, nos relacionamentos). Retorna o texto pronto para exibir, ou `null` sem resumo.
 */
export function resumir(funcao: FuncaoResumo, tipo: TipoCampo, valores: unknown[]): string | null {
  if (funcao === 'nenhum') return null;

  const preenchidos = valores.filter((valor) => !vazio(valor));

  switch (funcao) {
    case 'contagem':
      return inteiro.format(preenchidos.length);
    case 'vazios':
      return inteiro.format(valores.length - preenchidos.length);
    case 'unicos':
      return inteiro.format(new Set(preenchidos.map((valor) => (typeof valor === 'string' ? valor.toLocaleLowerCase('pt-BR') : String(valor)))).size);
    case 'sim':
      return inteiro.format(valores.filter((valor) => valor === true).length);
    case 'nao':
      return inteiro.format(valores.filter((valor) => valor === false).length);
  }

  if (tipo === 'data') {
    const datas = preenchidos.map(String).sort();

    if (!datas.length) return '—';

    return formatarDataCurta(funcao === 'minimo' ? datas[0] : datas[datas.length - 1]);
  }

  const numeros = preenchidos.filter((valor): valor is number => typeof valor === 'number');

  if (!numeros.length) return '—';

  switch (funcao) {
    case 'soma':
      return exato.format(arredondar(numeros.reduce((soma, numero) => soma + numero, 0)));
    case 'media':
      return decimal.format(numeros.reduce((soma, numero) => soma + numero, 0) / numeros.length);
    case 'mediana': {
      const ordenados = [...numeros].sort((a, b) => a - b);
      const meio = Math.floor(ordenados.length / 2);

      return decimal.format(ordenados.length % 2 ? ordenados[meio] : (ordenados[meio - 1] + ordenados[meio]) / 2);
    }
    // reduce, e não Math.min(...lista): com centenas de milhares de linhas o spread estoura a pilha.
    case 'minimo':
      return exato.format(numeros.reduce((menor, numero) => (numero < menor ? numero : menor)));
    case 'maximo':
      return exato.format(numeros.reduce((maior, numero) => (numero > maior ? numero : maior)));
    default:
      return null;
  }
}
