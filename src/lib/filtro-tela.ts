import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { inicioDiaUtc, somarDia } from '@/lib/datas';
import { lerNumero } from '@/lib/formatos';
import { ehData, ehNumerico } from '@/lib/schemas/entidades';
import { type CondicaoFiltro, ehColunaSistema, type Filtro, listarIdFiltro, type PeriodoFiltro, sanitizarFiltro } from '@/lib/schemas/filtros';
import { comparavel } from '@/lib/texto';

/**
 * Filtros aplicados no navegador, sobre os registros já carregados. Cada condição tem o mesmo
 * significado da consulta no banco (`sqlCondicao`, em `consulta-registros.ts`): mudou lá, muda aqui.
 */

/** Onde o filtro procura: na página que está na tela, em tudo o que foi carregado ou no banco. */
export const LISTA_ESCOPO = ['pagina', 'carregados', 'banco'] as const;

export type EscopoFiltro = (typeof LISTA_ESCOPO)[number];

/** Filtro aplicado só na tela: não muda o que foi trazido do banco. */
export type FiltroTela = { escopo: Exclude<EscopoFiltro, 'banco'>; filtro: Filtro };

/** O que as condições leem de um registro. */
export type RegistroTeste = { valorPorChave: Record<string, unknown>; relacionamentoPorChave: Record<string, { id: string }> };

type Teste<R = RegistroTabela> = (registro: R) => boolean;

const vazio = (valor: unknown) => valor === null || valor === undefined || valor === '';

/** Valor preenchido entre os limites (inclusive); limites ao contrário valem como o intervalo certo. */
function entre<T extends number | string>(
  ler: (registro: RegistroTeste) => unknown,
  de: T | null,
  ate: T | null,
  fim: (limite: T) => T = (limite) => limite
): Teste<RegistroTeste> {
  const [inicio, ultimo] = de !== null && ate !== null && de > ate ? [ate, de] : [de, ate];
  const limite = ultimo === null ? null : fim(ultimo as T);

  return (registro) => {
    const valor = ler(registro) as T;

    return !vazio(valor) && (inicio === null || valor >= inicio) && (limite === null || valor <= limite);
  };
}

/** O último dia vai até 23:59, para incluir os campos de data e hora. */
const fimDia = (dia: string) => `${dia}T23:59`;

function testePeriodo({ coluna, de, ate }: PeriodoFiltro): Teste {
  if (!ehColunaSistema(coluna)) return entre((registro) => registro.valorPorChave[coluna], de, ate, fimDia);

  const inicio = de ? inicioDiaUtc(de).getTime() : -Infinity;
  const fim = ate ? inicioDiaUtc(somarDia(ate, 1)).getTime() : Infinity;

  return (registro) => {
    const instante = coluna === 'criado_em' ? registro.instanteCriacao : registro.instanteAtualizacao;

    return instante >= inicio && instante < fim;
  };
}

function testeCondicao(condicao: CondicaoFiltro, { chave, tipo }: ColunaTabela): Teste<RegistroTeste> {
  /** O ID do registro escolhido, nos objetos. */
  const ler = (registro: RegistroTeste) => (tipo === 'relacionamento' ? registro.relacionamentoPorChave[chave]?.id : registro.valorPorChave[chave]);
  const texto = (condicao.valor ?? '').trim();
  const texto2 = (condicao.valor2 ?? '').trim();
  const alvo = comparavel(texto);
  const lista_id = new Set<unknown>(condicao.ids);
  const lerTexto = (registro: RegistroTeste) => comparavel(String(ler(registro) ?? ''));

  switch (condicao.op) {
    case 'vazio':
      return (registro) => vazio(ler(registro));
    case 'preenchido':
      return (registro) => !vazio(ler(registro));
    case 'algum_de':
      return (registro) => lista_id.has(ler(registro));
    case 'nenhum_de':
      return (registro) => !lista_id.has(ler(registro));
    case 'contem':
      return (registro) => lerTexto(registro).includes(alvo);
    case 'nao_contem':
      return (registro) => !lerTexto(registro).includes(alvo);
    case 'igual':
      if (ehNumerico(tipo)) return entre(ler, lerNumero(texto, tipo), lerNumero(texto, tipo));
      if (ehData(tipo)) return entre(ler, texto, texto, fimDia);

      return (registro) => !vazio(ler(registro)) && lerTexto(registro) === alvo;
    case 'entre':
      return ehNumerico(tipo) ? entre(ler, lerNumero(texto, tipo), lerNumero(texto2, tipo)) : entre(ler, texto || null, texto2 || null, fimDia);
  }
}

/** Teste de quem cumpre todas as condições, que já devem ter passado por `sanitizarFiltro`. */
export function montarTesteCondicao(lista_condicao: CondicaoFiltro[], lista_coluna: ColunaTabela[]): Teste<RegistroTeste> {
  const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));
  const lista_teste = lista_condicao.map((condicao) => testeCondicao(condicao, colunaPorChave.get(condicao.chave)!));

  return (registro) => lista_teste.every((teste) => teste(registro));
}

/** Monta o teste de um filtro. As pendências ficam de fora: já vêm resolvidas nos registros carregados. */
export function montarTeste(filtro: Filtro, lista_coluna: ColunaTabela[]): Teste {
  const { periodo, condicoes } = sanitizarFiltro(filtro, lista_coluna);
  const noPeriodo = periodo && testePeriodo(periodo);
  const lista_id = filtro.registros && new Set(listarIdFiltro(filtro));
  const cumpreCondicao = montarTesteCondicao(condicoes, lista_coluna);

  return (registro) => (!lista_id || lista_id.has(registro.id)) && (!noPeriodo || noPeriodo(registro)) && cumpreCondicao(registro);
}

/** Registros testados para medir a velocidade deste navegador. */
const AMOSTRA = 2_000;

/** Tempo, em milissegundos, para o filtro percorrer `total` registros neste navegador, medido numa amostra. */
export function estimarTempoTela(filtro: Filtro, lista_coluna: ColunaTabela[], lista_registro: RegistroTabela[], total = lista_registro.length) {
  const lista_amostra = lista_registro.slice(0, AMOSTRA);

  if (!lista_amostra.length) return 0;

  const inicio = performance.now();

  lista_amostra.filter(montarTeste(filtro, lista_coluna));

  return ((performance.now() - inicio) * total) / lista_amostra.length;
}
