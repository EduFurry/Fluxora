import { valorCelula } from '@/components/registros/celulas';
import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { ehData, ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import { COLUNA_SISTEMA } from '@/lib/schemas/filtros';

/** Ordem e visibilidade das colunas: escolhas de quem está vendo, aplicadas só aos registros já carregados. */

/** Colunas que não são campos da entidade, depois deles. "Enviado para" só aparece se algum fluxo sai dela. */
export const LISTA_COLUNA_FIXA = [
  { chave: 'enviado_para', nome: 'Enviado para', tipo: 'texto' },
  { chave: 'criado_em', nome: COLUNA_SISTEMA.criado_em, tipo: 'data_hora' },
  { chave: 'atualizado_em', nome: COLUNA_SISTEMA.atualizado_em, tipo: 'data_hora' },
  { chave: 'atualizado_por', nome: 'Atualizado por', tipo: 'texto' },
] as const;

export type ChaveFixa = (typeof LISTA_COLUNA_FIXA)[number]['chave'];

export type Sentido = 'crescente' | 'decrescente';

export type Ordem = { chave: string; sentido: Sentido };

export const ehOrdem = (valor: unknown): valor is Ordem | null =>
  valor === null ||
  (typeof valor === 'object' &&
    'chave' in valor &&
    typeof valor.chave === 'string' &&
    'sentido' in valor &&
    ['crescente', 'decrescente'].includes(valor.sentido as string));

export const ehListaChave = (valor: unknown): valor is string[] => Array.isArray(valor) && valor.every((item) => typeof item === 'string');

/** Nome de cada sentido, conforme o que a coluna guarda. */
export function rotuloSentido(tipo: TipoCampo): Record<Sentido, string> {
  if (ehNumerico(tipo)) return { crescente: 'Menor para o maior', decrescente: 'Maior para o menor' };
  if (ehData(tipo)) return { crescente: 'Mais antigo primeiro', decrescente: 'Mais recente primeiro' };
  if (tipo === 'opcao') return { crescente: 'Ordem das opções', decrescente: 'Ordem inversa das opções' };

  return { crescente: 'A a Z', decrescente: 'Z a A' };
}

/** Maiúsculas e acentos não separam os textos, e "Item 2" vem antes de "Item 10". */
const comparadorTexto = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

function comparar(a: unknown, b: unknown, tipo: TipoCampo) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;

  const textoA = String(a);
  const textoB = String(b);

  // Datas são guardadas do ano para o minuto: a ordem do texto é a do tempo.
  if (ehData(tipo)) return textoA < textoB ? -1 : textoA > textoB ? 1 : 0;

  return comparadorTexto.compare(textoA, textoB);
}

/** Como ler o valor de uma coluna, ou `null` se ela não existe mais. */
function leitorColuna(chave: string, lista_coluna: ColunaTabela[]): { tipo: TipoCampo; ler: (registro: RegistroTabela) => unknown } | null {
  switch (chave as ChaveFixa) {
    case 'enviado_para':
      return { tipo: 'texto', ler: (registro) => registro.enviadoPara };
    case 'criado_em':
      return { tipo: 'data_hora', ler: (registro) => registro.instanteCriacao };
    case 'atualizado_em':
      return { tipo: 'data_hora', ler: (registro) => registro.instanteAtualizacao };
    case 'atualizado_por':
      return { tipo: 'texto', ler: (registro) => registro.atualizadoPor };
  }

  const coluna = lista_coluna.find((item) => item.chave === chave);

  // Opções seguem a ordem definida pelo dono (Pendente, Conferida...), não a alfabética.
  if (coluna?.tipo === 'opcao') {
    const posicaoPorOpcao = new Map(Object.keys(coluna.formato.rotuloPorOpcao).map((opcao, i) => [opcao, i]));

    return { tipo: 'opcao', ler: (registro) => posicaoPorOpcao.get(String(valorCelula(coluna, registro))) };
  }

  return coluna ? { tipo: coluna.tipo, ler: (registro) => valorCelula(coluna, registro) } : null;
}

/**
 * Ordena todos os registros carregados (não só a página). Vazios ficam sempre no fim, como no
 * Excel, e empates mantêm a ordem original (mais recentes primeiro).
 */
export function ordenarRegistro(lista_registro: RegistroTabela[], ordem: Ordem | null, lista_coluna: ColunaTabela[]): RegistroTabela[] {
  const leitor = ordem && leitorColuna(ordem.chave, lista_coluna);

  if (!leitor) return lista_registro;

  const sinal = ordem.sentido === 'crescente' ? 1 : -1;
  const lista_preenchido: { registro: RegistroTabela; valor: unknown }[] = [];
  const lista_vazio: RegistroTabela[] = [];

  for (const registro of lista_registro) {
    const valor = leitor.ler(registro);

    if (valor === null || valor === undefined || valor === '') lista_vazio.push(registro);
    else lista_preenchido.push({ registro, valor });
  }

  lista_preenchido.sort((a, b) => sinal * comparar(a.valor, b.valor, leitor.tipo));

  return [...lista_preenchido.map((item) => item.registro), ...lista_vazio];
}
