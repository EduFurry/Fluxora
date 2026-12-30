import { formatarDataCurta, formatarDataHoraLocal } from '@/lib/datas';
import { ehNumerico, ehOpcao, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';

/** Leitura (texto digitado → valor) e exibição (valor → texto) dos tipos de campo. */

/**
 * Lê um número digitado: aceita "1234.5", "1234,5" e "1.234,5". Retorna `null` se não for número.
 * Em moeda, "1.234" é mil duzentos e trinta e quatro (ponto de milhar) e o símbolo é ignorado;
 * em percentual, o "%" é ignorado: "15%" e "15" são o mesmo valor.
 */
export function lerNumero(texto: string, tipo: TipoCampo = 'numero'): number | null {
  let limpo = texto.replace(/\s/g, '');

  if (tipo === 'moeda') {
    limpo = limpo.replace(/R\$|US\$|[$€]/g, '');
    if (/^-?\d{1,3}(\.\d{3})+$/.test(limpo)) limpo = limpo.replace(/\./g, '');
  }
  if (tipo === 'percentual') limpo = limpo.replace(/%$/, '');

  const normalizado = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;

  if (!/^-?\d+(\.\d+)?$/.test(normalizado)) return null;

  const numero = Number(normalizado);

  return Number.isFinite(numero) ? numero : null;
}

/** Confere se o texto é uma data real no formato `AAAA-MM-DD` (o do `<input type="date">`). */
export function dataValida(texto: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return false;

  const data = new Date(`${texto}T00:00:00Z`);

  return !Number.isNaN(data.getTime()) && data.toISOString().startsWith(texto);
}

/** Data e hora real no formato `AAAA-MM-DDTHH:MM` (o do `<input type="datetime-local">`). */
export function dataHoraValida(texto: string) {
  return /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(texto) && dataValida(texto.slice(0, 10));
}

const formatadorPorOpcao = new Map<string, Intl.NumberFormat>();

/** `Intl.NumberFormat` é caro de criar: um por combinação de opções. */
function formatador(opcao: Intl.NumberFormatOptions) {
  const chave = JSON.stringify(opcao);
  const existente = formatadorPorOpcao.get(chave);

  if (existente) return existente;

  const novo = new Intl.NumberFormat('pt-BR', opcao);

  formatadorPorOpcao.set(chave, novo);

  return novo;
}

/** Casas decimais fixas do campo, ou `null` para mostrar as que o número tiver. Moeda usa 2 por padrão. */
export const casasCampo = (tipo: TipoCampo, formato: FormatoCampo) => formato.casas ?? (tipo === 'moeda' ? 2 : null);

/** Número como aparece na tabela: "1.234,5", "R$ 1.234,50" ou "15%". `maximo` limita as casas quando não há um número fixo. */
export function formatarNumero(tipo: TipoCampo, valor: number, formato: FormatoCampo, maximo = 10) {
  const casas = casasCampo(tipo, formato);
  const digitos = casas === null ? { maximumFractionDigits: maximo } : { minimumFractionDigits: casas, maximumFractionDigits: casas };

  if (tipo === 'moeda') return formatador({ style: 'currency', currency: formato.moeda, ...digitos }).format(valor);

  return `${formatador(digitos).format(valor)}${tipo === 'percentual' ? '%' : ''}`;
}

/** Valor preenchido como texto, no formato do campo. */
export function formatarValor(tipo: TipoCampo, valor: unknown, formato: FormatoCampo): string {
  if (ehNumerico(tipo)) return typeof valor === 'number' ? formatarNumero(tipo, valor, formato) : String(valor);

  switch (tipo) {
    case 'data':
      return formatarDataCurta(String(valor));
    case 'data_hora':
      return formatarDataHoraLocal(String(valor));
    case 'opcao':
      return ehOpcao(formato, valor) ? formato.rotuloPorOpcao[valor] : String(valor);
    default:
      return String(valor);
  }
}

/** Tempo aproximado de uma operação, para quem vai esperar por ela. */
export function formatarDuracao(ms: number) {
  if (ms < 100) return 'menos de 0,1 s';
  if (ms >= 90_000) return `≈ ${Math.round(ms / 60_000)} min`;

  return `≈ ${(ms / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: ms < 10_000 ? 1 : 0 })} s`;
}

/** Número guardado (com ponto) → texto do input (com vírgula). */
export const numeroParaTela = (valor: number | string) => String(valor).replace('.', ',');
