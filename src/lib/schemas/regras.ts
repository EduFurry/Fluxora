import { formatarDataHoraLocal, hoje, resolverData } from '@/lib/datas';
import { dataHoraValida, dataValida, formatarValor, lerNumero, numeroParaTela } from '@/lib/formatos';
import { ehData, ehNumerico, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { comparavel } from '@/lib/texto';
import { z } from 'zod';

/**
 * Regras de preenchimento de um campo no formulário ("deve ser maior que 0", "deve ser até
 * hoje") e o seu valor padrão. Ficam em `campos_formulario.configuracao`.
 *
 * - A regra descreve o que o valor DEVE cumprir; todas precisam ser cumpridas.
 * - Num campo de objeto (relacionamento) a regra olha um atributo do registro escolhido.
 * - Campo vazio não quebra regra (quem trata disso é "obrigatório"); atributo vazio do objeto quebra.
 * - Datas podem ser relativas: `hoje`, `hoje+2`, `hoje-30`. Data e hora são comparadas pelo dia.
 */

export const OPERADORES_REGRA = [
  'maior_igual',
  'maior',
  'menor_igual',
  'menor',
  'igual',
  'diferente',
  'entre',
  'contem',
  'nao_contem',
  'comeca_com',
  'tamanho_minimo',
  'tamanho_maximo',
  'sim',
  'nao',
] as const;

export type OperadorRegra = (typeof OPERADORES_REGRA)[number];

const COMPARACOES: OperadorRegra[] = ['maior_igual', 'maior', 'menor_igual', 'menor', 'igual', 'diferente', 'entre'];

export const OPERADORES_REGRA_POR_TIPO: Record<TipoCampo, OperadorRegra[]> = {
  numero: COMPARACOES,
  moeda: COMPARACOES,
  percentual: COMPARACOES,
  data: COMPARACOES,
  data_hora: COMPARACOES,
  texto: ['contem', 'nao_contem', 'comeca_com', 'igual', 'diferente', 'tamanho_minimo', 'tamanho_maximo'],
  texto_longo: ['contem', 'nao_contem', 'tamanho_minimo', 'tamanho_maximo'],
  booleano: ['sim', 'nao'],
  // Regras de objeto são sobre os atributos dele, cada um com o seu tipo.
  relacionamento: [],
};

const ROTULOS: Record<OperadorRegra, string> = {
  maior_igual: 'deve ser maior ou igual a',
  maior: 'deve ser maior que',
  menor_igual: 'deve ser menor ou igual a',
  menor: 'deve ser menor que',
  igual: 'deve ser igual a',
  diferente: 'não pode ser igual a',
  entre: 'deve ficar entre',
  contem: 'deve conter',
  nao_contem: 'não pode conter',
  comeca_com: 'deve começar com',
  tamanho_minimo: 'deve ter no mínimo',
  tamanho_maximo: 'deve ter no máximo',
  sim: 'deve ser Sim',
  nao: 'deve ser Não',
};

const ROTULOS_DATA: Partial<Record<OperadorRegra, string>> = {
  maior_igual: 'deve ser a partir de',
  maior: 'deve ser depois de',
  menor_igual: 'deve ser até',
  menor: 'deve ser antes de',
};

export const rotuloDoOperador = (operador: OperadorRegra, tipo: TipoCampo) => (ehData(tipo) && ROTULOS_DATA[operador]) || ROTULOS[operador];

export const ehTamanho = (operador: OperadorRegra) => operador === 'tamanho_minimo' || operador === 'tamanho_maximo';

/** Quantos valores a regra pede: 0, 1 ou 2 ("entre"). */
export const valoresDaRegra = (operador: OperadorRegra) => (operador === 'entre' ? 2 : operador === 'sim' || operador === 'nao' ? 0 : 1);

export const MAXIMO_REGRAS_CAMPO = 20;

const valorSchema = z.string().trim().max(255, 'Valor de regra muito longo (máx. 255).').nullish();

export const regraValorSchema = z.object({
  /** Só em campos de objeto: chave do atributo (campo da entidade de destino) conferido. */
  atributo: z.string().max(36).nullish(),
  operador: z.enum(OPERADORES_REGRA, 'Regra inválida.'),
  valor: valorSchema,
  valor2: valorSchema,
});

export type RegraValor = z.infer<typeof regraValorSchema>;

export const configFormularioSchema = z.object({
  /** Texto normalizado: número com ponto, data, `hoje+N`, `agora`, `true`. `null` = sem padrão. */
  padrao: z.string().trim().max(500, 'Valor padrão muito longo (máx. 500 caracteres).').nullish(),
  regras: z.array(regraValorSchema).max(MAXIMO_REGRAS_CAMPO, `Máximo de ${MAXIMO_REGRAS_CAMPO} regras por campo.`).default([]),
});

export type ConfigFormulario = { padrao: string | null; regras: RegraValor[] };

/** Atributo de um objeto que pode ser usado nas regras: campo simples da entidade de destino. */
export type Atributo = { chave: string; nome: string; tipo: TipoCampo; formato: FormatoCampo };

/** O que se sabe de um campo para conferir e descrever as suas regras. */
export type CampoComRegras = { rotulo: string; tipo: TipoCampo; formato: FormatoCampo; regras: RegraValor[]; atributos: Atributo[] };

type DefinicaoCampo = { nome: string; tipo: TipoCampo; formato: FormatoCampo; atributos: Atributo[] };

const DATA_RELATIVA = /^hoje([+-]\d{1,4})?$/;

const ehDataDeRegra = (valor: string) => DATA_RELATIVA.test(valor) || dataValida(valor);

/** Tipo do valor que a regra confere (o do atributo, nos objetos); `null` se a regra não vale mais. */
function alvoDaRegra(regra: RegraValor, campo: Pick<DefinicaoCampo, 'tipo' | 'formato' | 'atributos'>) {
  const alvo = campo.tipo === 'relacionamento' ? campo.atributos.find((atributo) => atributo.chave === regra.atributo) : campo;

  return alvo && OPERADORES_REGRA_POR_TIPO[alvo.tipo].includes(regra.operador) ? alvo : null;
}

function normalizarValor(bruto: string, operador: OperadorRegra, tipo: TipoCampo): string | null {
  if (ehTamanho(operador)) return /^\d{1,5}$/.test(bruto) ? String(Number(bruto)) : null;
  if (ehNumerico(tipo)) return lerNumero(bruto, tipo)?.toString() ?? null;
  if (ehData(tipo)) return ehDataDeRegra(bruto) ? bruto : null;

  return bruto;
}

function normalizarPadrao(bruto: string, tipo: TipoCampo): string | null {
  if (ehNumerico(tipo)) return lerNumero(bruto, tipo)?.toString() ?? null;

  switch (tipo) {
    case 'data':
      return ehDataDeRegra(bruto) ? bruto : null;
    case 'data_hora':
      return bruto === 'agora' || dataHoraValida(bruto) ? bruto : null;
    case 'booleano':
      return bruto === 'true' ? bruto : null;
    case 'texto':
      return bruto.length <= 255 ? bruto : null;
    case 'texto_longo':
      return bruto;
    // Um objeto fixo poderia ser excluído ou deixar de cumprir as regras: não há padrão.
    case 'relacionamento':
      return null;
  }
}

/**
 * Confere e normaliza as regras e o valor padrão informados na tela, para o tipo do campo.
 * O valor padrão precisa cumprir as próprias regras.
 */
export function normalizarConfig(campo: DefinicaoCampo, entrada: z.infer<typeof configFormularioSchema>): { config: ConfigFormulario } | { erro: string } {
  const regras: RegraValor[] = [];

  for (const regra of entrada.regras) {
    const alvo = alvoDaRegra(regra, campo);

    if (!alvo) return { erro: `Uma das regras de "${campo.nome}" não vale para este campo. Confira o atributo e a condição.` };

    const brutos = [regra.valor, regra.valor2].slice(0, valoresDaRegra(regra.operador)).map((valor) => valor?.trim() ?? '');
    const valores = brutos.map((bruto) => (bruto ? normalizarValor(bruto, regra.operador, alvo.tipo) : null));

    if (valores.includes(null)) return { erro: `Confira os valores da regra de "${campo.nome}": ${rotuloDoOperador(regra.operador, alvo.tipo)}...` };

    regras.push({
      atributo: campo.tipo === 'relacionamento' ? regra.atributo : null,
      operador: regra.operador,
      valor: valores[0] ?? null,
      valor2: valores[1] ?? null,
    });
  }

  const bruto = entrada.padrao?.trim();

  if (!bruto) return { config: { padrao: null, regras } };

  const padrao = normalizarPadrao(bruto, campo.tipo);

  if (padrao === null) return { erro: `O valor padrão de "${campo.nome}" não é válido.` };

  const dia = hoje();
  const valor = ehNumerico(campo.tipo) ? Number(padrao) : campo.tipo === 'booleano' ? true : ehData(campo.tipo) ? resolverData(padrao, dia) : padrao;
  const problema = problemaDoValor({ ...campo, rotulo: campo.nome, regras }, valor, [dia]);

  return problema ? { erro: `O valor padrão não cumpre a regra: ${problema}` } : { config: { padrao, regras } };
}

/**
 * Lê a configuração guardada. Regras que deixaram de valer (atributo excluído na entidade do
 * objeto, por exemplo) são ignoradas, sem erro.
 */
export function lerConfig(texto: string | null, campo: Pick<DefinicaoCampo, 'tipo' | 'formato' | 'atributos'>): ConfigFormulario {
  try {
    const { padrao, regras } = configFormularioSchema.parse(JSON.parse(texto ?? '{}'));

    return { padrao: padrao ?? null, regras: regras.filter((regra) => alvoDaRegra(regra, campo)) };
  } catch {
    return { padrao: null, regras: [] };
  }
}

/** Regra guardada → valores como se digitam na tela (números com vírgula). */
export function regraParaTela(regra: RegraValor, campo: Pick<DefinicaoCampo, 'tipo' | 'formato' | 'atributos'>): RegraValor {
  const alvo = alvoDaRegra(regra, campo);

  if (!alvo || !ehNumerico(alvo.tipo)) return regra;

  return { ...regra, valor: regra.valor && numeroParaTela(regra.valor), valor2: regra.valor2 && numeroParaTela(regra.valor2) };
}

/** Valor padrão guardado → como se edita no construtor (números com vírgula; `hoje+N` e `agora` continuam assim). */
export const padraoParaTela = (tipo: TipoCampo, padrao: string | null) => (padrao && ehNumerico(tipo) ? numeroParaTela(padrao) : (padrao ?? ''));

/** Valor padrão no formato do input. `momento` é o "agora" local (`AAAA-MM-DDTHH:MM`). */
export function padraoParaEntrada(tipo: TipoCampo, padrao: string | null, momento: string): string | boolean {
  if (tipo === 'booleano') return padrao === 'true';
  if (!padrao) return '';
  if (ehNumerico(tipo)) return numeroParaTela(padrao);
  if (tipo === 'data') return resolverData(padrao, momento.slice(0, 10));

  return tipo === 'data_hora' && padrao === 'agora' ? momento : padrao;
}

/** Valor padrão em palavras, para a prévia do construtor. */
export function descreverPadrao(tipo: TipoCampo, padrao: string) {
  if (!padrao) return '';
  if (tipo === 'data') return descreverData(padrao);
  if (tipo === 'data_hora') return padrao === 'agora' ? 'agora' : formatarDataHoraLocal(padrao);

  return padrao;
}

function descreverData(valor: string) {
  const dias = Number(/^hoje([+-]\d+)$/.exec(valor)?.[1] ?? 0);

  if (!valor.startsWith('hoje')) return formatarValor('data', valor, { casas: null, moeda: 'BRL' });
  if (!dias) return 'hoje';

  return `${Math.abs(dias)} ${Math.abs(dias) === 1 ? 'dia' : 'dias'} ${dias > 0 ? 'depois de hoje' : 'antes de hoje'}`;
}

/** Regra em português: "deve ser maior ou igual a R$ 10,00", "deve ser até hoje". */
export function descreverRegra(regra: RegraValor, tipo: TipoCampo, formato: FormatoCampo) {
  const descrever = (valor: string | null | undefined) => {
    if (!valor) return '';
    if (ehTamanho(regra.operador)) return `${valor} ${valor === '1' ? 'caractere' : 'caracteres'}`;
    if (ehNumerico(tipo)) return formatarValor(tipo, Number(valor), formato);

    return ehData(tipo) ? descreverData(valor) : `"${valor}"`;
  };
  const valores = [regra.valor, regra.valor2].slice(0, valoresDaRegra(regra.operador)).map(descrever);

  return [rotuloDoOperador(regra.operador, tipo), valores.join(' e ')].filter(Boolean).join(' ');
}

function comparar<T extends number | string>(operador: OperadorRegra, valor: T, a: T, b: T) {
  switch (operador) {
    case 'maior_igual':
      return valor >= a;
    case 'maior':
      return valor > a;
    case 'menor_igual':
      return valor <= a;
    case 'menor':
      return valor < a;
    case 'igual':
      return valor === a;
    case 'diferente':
      return valor !== a;
    // Limites digitados ao contrário valem como o intervalo certo.
    case 'entre':
      return a <= b ? valor >= a && valor <= b : valor >= b && valor <= a;
    default:
      return true;
  }
}

/** O valor (preenchido) cumpre a regra, com `dia` como a data de hoje? */
function cumpreRegra(regra: RegraValor, tipo: TipoCampo, valor: unknown, dia: string): boolean {
  if (regra.operador === 'sim') return valor === true;
  if (regra.operador === 'nao') return valor !== true;
  if (ehTamanho(regra.operador))
    return comparar(regra.operador === 'tamanho_minimo' ? 'maior_igual' : 'menor_igual', String(valor).length, Number(regra.valor), 0);
  if (ehNumerico(tipo)) return typeof valor === 'number' && comparar(regra.operador, valor, Number(regra.valor), Number(regra.valor2));
  if (ehData(tipo)) return comparar(regra.operador, String(valor).slice(0, 10), resolverData(regra.valor ?? '', dia), resolverData(regra.valor2 ?? '', dia));

  const texto = comparavel(String(valor));
  const alvo = comparavel(regra.valor ?? '');

  switch (regra.operador) {
    case 'contem':
      return texto.includes(alvo);
    case 'nao_contem':
      return !texto.includes(alvo);
    case 'comeca_com':
      return texto.startsWith(alvo);
    default:
      return comparar(regra.operador, texto, alvo, '');
  }
}

export const estaVazio = (valor: unknown) => valor === null || valor === undefined || valor === '';

/**
 * Primeira regra que o valor não cumpre, como mensagem; `null` se está tudo certo.
 *
 * @param dias   Datas aceitas como "hoje". Num valor já salvo entram também os dias em que o
 *               registro foi cadastrado e alterado: o que era válido ao salvar ("entrega a
 *               partir de hoje") não vira problema só porque o tempo passou.
 * @param objeto Valores do registro escolhido, nos campos de objeto. Sem ele, as regras do
 *               objeto não são conferidas aqui (o servidor sempre confere).
 */
export function problemaDoValor(campo: CampoComRegras, valor: unknown, dias: string[], objeto?: Record<string, unknown>): string | null {
  if (campo.tipo === 'relacionamento') {
    if (estaVazio(valor) || !objeto) return null;

    for (const regra of campo.regras) {
      const atributo = campo.atributos.find((item) => item.chave === regra.atributo);

      if (!atributo) continue;

      const atual = objeto[atributo.chave];
      // Sim/Não sem valor é "Não" (atributo criado depois do registro).
      const vazio = estaVazio(atual) && atributo.tipo !== 'booleano';

      if (vazio || !dias.some((dia) => cumpreRegra(regra, atributo.tipo, atual, dia))) {
        const valorAtual = vazio ? 'está vazio' : `atual: ${formatarValor(atributo.tipo, atual, atributo.formato)}`;

        return `"${campo.rotulo}" não pode ser usado: "${atributo.nome}" ${descreverRegra(regra, atributo.tipo, atributo.formato)} (${valorAtual}).`;
      }
    }

    return null;
  }

  if (estaVazio(valor) && campo.tipo !== 'booleano') return null;

  const quebrada = campo.regras.find((regra) => !dias.some((dia) => cumpreRegra(regra, campo.tipo, valor, dia)));

  return quebrada ? `"${campo.rotulo}" ${descreverRegra(quebrada, campo.tipo, campo.formato)}.` : null;
}
