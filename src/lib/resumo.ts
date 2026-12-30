import { formatarNumero, formatarValor } from '@/lib/formatos';
import { ehData, type FormatoCampo, listarOpcao, type TipoCampo } from '@/lib/schemas/entidades';

/** Linha de resumo da tabela, como a barra de status do Excel. */

export const LISTA_FUNCAO_RESUMO = ['nenhum', 'soma', 'media', 'mediana', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios', 'por_opcao'] as const;

export type FuncaoResumo = (typeof LISTA_FUNCAO_RESUMO)[number];

export const ROTULO_RESUMO: Record<FuncaoResumo, string> = {
  nenhum: 'Nenhum',
  soma: 'Soma',
  media: 'Média',
  mediana: 'Mediana',
  minimo: 'Mínimo',
  maximo: 'Máximo',
  contagem: 'Contagem',
  unicos: 'Valores únicos',
  vazios: 'Vazios',
  por_opcao: 'Qtd. por opção',
};

export const RESUMO_POR_TIPO: Record<TipoCampo, FuncaoResumo[]> = {
  numero: ['nenhum', 'soma', 'media', 'mediana', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  moeda: ['nenhum', 'soma', 'media', 'mediana', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  percentual: ['nenhum', 'soma', 'media', 'mediana', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  data: ['nenhum', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  data_hora: ['nenhum', 'minimo', 'maximo', 'contagem', 'unicos', 'vazios'],
  texto: ['nenhum', 'contagem', 'unicos', 'vazios'],
  texto_longo: ['nenhum', 'contagem', 'vazios'],
  opcao: ['nenhum', 'por_opcao', 'contagem', 'vazios'],
  relacionamento: ['nenhum', 'contagem', 'unicos', 'vazios'],
};

export const resumoPadrao = (tipo: TipoCampo): FuncaoResumo =>
  // Somar percentuais raramente faz sentido; a média, sim.
  tipo === 'numero' || tipo === 'moeda' ? 'soma' : tipo === 'percentual' ? 'media' : 'nenhum';

const inteiro = new Intl.NumberFormat('pt-BR');

const vazio = (valor: unknown) => valor === null || valor === undefined || valor === '';

/**
 * Arredonda resíduos de ponto flutuante (0,1 + 0,2 = 0,30000000000000004) mantendo 15 dígitos
 * significativos — o máximo exato de um double, seja a soma pequena ou na casa dos milhões.
 */
const arredondar = (numero: number) => Number(numero.toPrecision(15));

/**
 * Calcula o resumo de uma coluna. `lista_valor` traz o valor de cada linha (o ID do registro
 * escolhido, nos relacionamentos). Retorna o texto pronto para exibir, ou `null` sem resumo.
 */
export function resumir(funcao: FuncaoResumo, tipo: TipoCampo, lista_valor: unknown[], formato: FormatoCampo): string | null {
  /** Soma e extremos saem exatos; médias, com até 4 casas. Ambos no formato da coluna (R$, %, casas). */
  const exato = (numero: number) => formatarNumero(tipo, numero, formato);
  const decimal = (numero: number) => formatarNumero(tipo, numero, formato, 4);

  if (funcao === 'nenhum') return null;

  const lista_preenchido = lista_valor.filter((valor) => !vazio(valor));

  switch (funcao) {
    case 'contagem':
      return inteiro.format(lista_preenchido.length);
    case 'vazios':
      return inteiro.format(lista_valor.length - lista_preenchido.length);
    case 'unicos':
      return inteiro.format(new Set(lista_preenchido.map((valor) => (typeof valor === 'string' ? valor.toLocaleLowerCase('pt-BR') : String(valor)))).size);
    case 'por_opcao': {
      const totalPorOpcao = new Map<unknown, number>();

      for (const valor of lista_preenchido) totalPorOpcao.set(valor, (totalPorOpcao.get(valor) ?? 0) + 1);

      const lista_parte = listarOpcao(formato).flatMap(({ valor, rotulo }) =>
        totalPorOpcao.has(valor) ? [`${rotulo}: ${inteiro.format(totalPorOpcao.get(valor)!)}`] : []
      );

      return lista_parte.join(' · ') || '—';
    }
  }

  if (ehData(tipo)) {
    const lista_data = lista_preenchido.map(String).sort();

    if (!lista_data.length) return '—';

    return formatarValor(tipo, funcao === 'minimo' ? lista_data[0] : lista_data[lista_data.length - 1], formato);
  }

  const lista_numero = lista_preenchido.filter((valor): valor is number => typeof valor === 'number');

  if (!lista_numero.length) return '—';

  switch (funcao) {
    case 'soma':
      return exato(arredondar(lista_numero.reduce((soma, numero) => soma + numero, 0)));
    case 'media':
      return decimal(lista_numero.reduce((soma, numero) => soma + numero, 0) / lista_numero.length);
    case 'mediana': {
      const lista_ordenado = [...lista_numero].sort((a, b) => a - b);
      const meio = Math.floor(lista_ordenado.length / 2);

      return decimal(lista_ordenado.length % 2 ? lista_ordenado[meio] : (lista_ordenado[meio - 1] + lista_ordenado[meio]) / 2);
    }
    // reduce, e não Math.min(...lista): com centenas de milhares de linhas o spread estoura a pilha.
    case 'minimo':
      return exato(lista_numero.reduce((menor, numero) => (numero < menor ? numero : menor)));
    case 'maximo':
      return exato(lista_numero.reduce((maior, numero) => (numero > maior ? numero : maior)));
    default:
      return null;
  }
}
