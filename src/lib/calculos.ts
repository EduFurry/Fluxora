import type { Calculo, CondicaoCalculo } from '@/lib/schemas/calculos';
import { ehData, ehNumerico, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { normalizarRegra, OPERADOR_FORMATACAO_POR_TIPO, type OperadorFormatacao, regraSatisfeita, totalValorOperador } from '@/lib/schemas/formatacao';
import { estaVazio } from '@/lib/schemas/regras';

/**
 * Colunas calculadas: ninguém digita o valor delas, ele sai de outros valores (formato em
 * `src/lib/schemas/calculos.ts`).
 *
 * - **O resultado fica gravado** em `registro.dados`, na mesma transação do que o mudou. Para o resto
 *   do sistema é um valor como outro qualquer: filtros, ordem, resumos, exportação, fluxos e
 *   notificações funcionam sem saber que ele é calculado.
 * - **Só dados do banco entram na conta**, nunca o dia de hoje: um valor gravado não muda sozinho com
 *   o passar do tempo. Por isso as condições relativas a hoje, da formatação, não existem aqui.
 *
 * Aqui estão as contas de um registro. As somas entre entidades estão em `src/lib/somas.ts`, e quem
 * mantém tudo atualizado é `src/lib/fluxos.ts`.
 */

const LISTA_OPERADOR_HOJE: OperadorFormatacao[] = ['antes_de_hoje', 'hoje'];

/** Condições que cada tipo de coluna aceita num cálculo. */
export const listarOperadorCondicao = (tipo: TipoCampo) =>
  // O registro só guarda o ID do objeto escolhido: comparar o nome dele exigiria ler outra entidade.
  tipo === 'relacionamento' ? [] : OPERADOR_FORMATACAO_POR_TIPO[tipo].filter((operador) => !LISTA_OPERADOR_HOJE.includes(operador));

const ehTexto = (tipo: TipoCampo) => tipo === 'texto' || tipo === 'texto_longo';

/** Dá para comparar os valores das duas colunas? Datas com hora valem pelo dia. */
export const comparaColuna = (a: TipoCampo, b: TipoCampo) => [ehNumerico, ehData, ehTexto].some((grupo) => grupo(a) && grupo(b));

/** A condição pode olhar outra coluna em vez de um valor fixo? Só as que pedem um valor só. */
export const aceitaOutraColuna = (operador: OperadorFormatacao) => totalValorOperador(operador) === 1;

/** Uma condição não olha objetos nem outra coluna definida por condições: a ordem das contas passaria a importar. */
export const aceitaCondicao = ({ tipo, calculo }: { tipo: TipoCampo; calculo: Pick<Calculo, 'tipo'> | null }) =>
  tipo !== 'relacionamento' && calculo?.tipo !== 'condicao';

type ColunaCondicao = { chave: string; nome: string; tipo: TipoCampo; formato: FormatoCampo; calculo: Calculo | null };

/** Confere uma condição com as colunas da entidade e a devolve como é guardada, ou a mensagem do problema. */
export function normalizarCondicao(condicao: CondicaoCalculo, lista_coluna: ColunaCondicao[]): { condicao: CondicaoCalculo } | { erro: string } {
  const coluna = lista_coluna.find((item) => item.chave === condicao.chave);
  const operador = condicao.operador as OperadorFormatacao;

  if (!coluna) return { erro: 'escolha a coluna de cada condição.' };
  if (!aceitaCondicao(coluna)) return { erro: `a coluna "${coluna.nome}" não pode ser usada numa condição.` };
  if (!listarOperadorCondicao(coluna.tipo).includes(operador)) return { erro: `a condição escolhida não vale para a coluna "${coluna.nome}".` };

  const { chave } = coluna;

  if (condicao.coluna && aceitaOutraColuna(operador)) {
    const outra = lista_coluna.find((item) => item.chave === condicao.coluna);

    if (!outra || outra.chave === chave || !comparaColuna(coluna.tipo, outra.tipo)) return { erro: `escolha com qual coluna comparar "${coluna.nome}".` };

    return { condicao: { chave, operador, valor: null, valor2: null, coluna: outra.chave } };
  }

  const resultado = normalizarRegra({ operador, valor: condicao.valor, valor2: condicao.valor2 }, coluna);

  if ('erro' in resultado) return { erro: `${resultado.erro[0].toLowerCase()}${resultado.erro.slice(1)}` };

  return { condicao: { chave, ...resultado.regra, coluna: null } };
}

export type CampoCalculavel = { chave: string; tipo: TipoCampo; calculo: Calculo | null };

function cumpre({ chave, operador, valor, valor2, coluna }: CondicaoCalculo, tipoPorChave: Map<string, TipoCampo>, dados: Record<string, unknown>) {
  const tipo = tipoPorChave.get(chave);
  const outro = coluna ? dados[coluna] : null;

  // Sem a coluna, ou sem um valor na outra, não há o que comparar.
  if (!tipo || (coluna && estaVazio(outro))) return false;

  const alvo = coluna ? String(outro).slice(0, ehData(tipo) ? 10 : undefined) : valor;

  return regraSatisfeita({ operador: operador as OperadorFormatacao, valor: alvo, valor2 }, tipo, dados[chave], '');
}

/**
 * Preenche as colunas calculadas de um registro. As somas vêm primeiro: as condições podem usá-las.
 *
 * @param somaPorChave Totais recém-calculados. Uma soma que não está aqui fica como está no registro, ou 0 num registro novo.
 * @returns O próprio `dados`, se a entidade não tem colunas calculadas.
 */
export function calcular(lista_campo: CampoCalculavel[], dados: Record<string, unknown>, somaPorChave: Record<string, number> = {}): Record<string, unknown> {
  if (!lista_campo.some((campo) => campo.calculo)) return dados;

  const calculado = { ...dados };
  const tipoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo.tipo]));

  for (const { chave, calculo } of lista_campo) if (calculo?.tipo === 'soma') calculado[chave] = somaPorChave[chave] ?? calculado[chave] ?? 0;

  for (const { chave, calculo } of lista_campo) {
    if (calculo?.tipo !== 'condicao') continue;

    const caso = calculo.lista_caso.find(({ lista_condicao }) => lista_condicao.every((condicao) => cumpre(condicao, tipoPorChave, calculado)));
    const opcao = caso ? caso.opcao : calculo.senao;

    if (opcao) calculado[chave] = opcao;
    else delete calculado[chave];
  }

  return calculado;
}
