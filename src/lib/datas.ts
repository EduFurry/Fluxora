/** Fuso da empresa: "hoje", "este mês" e os limites de período são contados nele. */
export const FUSO = 'America/Sao_Paulo';

const formatoIso = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Data de hoje no fuso da empresa, no formato `AAAA-MM-DD`. */
export const hoje = (agora = new Date()) => formatoIso.format(agora);

/** Soma (ou subtrai) dias de uma data `AAAA-MM-DD`. */
export function somarDia(data: string, dias: number) {
  const base = new Date(`${data}T00:00:00Z`);

  base.setUTCDate(base.getUTCDate() + dias);

  return base.toISOString().slice(0, 10);
}

/** Primeiro e último dia do mês da data, deslocado `meses` meses. */
export function mesDe(data: string, meses = 0) {
  const [ano, mes] = data.split('-').map(Number);
  const inicio = new Date(Date.UTC(ano, mes - 1 + meses, 1));
  const fim = new Date(Date.UTC(ano, mes + meses, 0));

  return { de: inicio.toISOString().slice(0, 10), ate: fim.toISOString().slice(0, 10) };
}

/**
 * Instante (UTC) em que começa o dia `AAAA-MM-DD` no fuso da empresa — o banco guarda
 * `criado_em`/`atualizado_em` em UTC.
 */
export function inicioDiaUtc(data: string) {
  const meiaNoiteUtc = new Date(`${data}T00:00:00Z`);
  const nome =
    new Intl.DateTimeFormat('en-US', { timeZone: FUSO, timeZoneName: 'longOffset' }).formatToParts(meiaNoiteUtc).find((parte) => parte.type === 'timeZoneName')
      ?.value ?? 'GMT';
  const [, sinal, horas, minutos] = /GMT([+-])(\d{2}):(\d{2})/.exec(nome) ?? [];
  const deslocamento = sinal ? (sinal === '-' ? -1 : 1) * (Number(horas) * 60 + Number(minutos)) : 0;

  return new Date(meiaNoiteUtc.getTime() - deslocamento * 60_000);
}

/** `Intl.DateTimeFormat` é caro de criar: um só para todas as conversões. */
const formatoParte = new Intl.DateTimeFormat('en-US', {
  timeZone: FUSO,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/**
 * O mesmo instante "visto" no fuso da empresa, como se fosse UTC: para planilhas, que não têm
 * fuso (o Excel mostraria a hora UTC).
 */
export function horaLocalComoUtc(data: Date) {
  const partePorTipo = Object.fromEntries(formatoParte.formatToParts(data).map((parte) => [parte.type, parte.value]));

  return new Date(Date.UTC(+partePorTipo.year, +partePorTipo.month - 1, +partePorTipo.day, +partePorTipo.hour, +partePorTipo.minute, +partePorTipo.second));
}

/** `AAAA-MM-DD` → `DD/MM/AAAA`; outros textos voltam como estão. */
export function formatarDataCurta(data: string) {
  const [ano, mes, dia] = data.split('-');

  return dia ? `${dia}/${mes}/${ano}` : data;
}

/** "Agora" no fuso da empresa, no formato do `<input type="datetime-local">` (`AAAA-MM-DDTHH:MM`). */
export const agora = (data = new Date()) => horaLocalComoUtc(data).toISOString().slice(0, 16);

/** `AAAA-MM-DDTHH:MM` → `DD/MM/AAAA HH:MM`. A hora já é a local: não há conversão de fuso. */
export function formatarDataHoraLocal(texto: string) {
  const [data, hora] = texto.split('T');

  return hora ? `${formatarDataCurta(data)} ${hora}` : formatarDataCurta(data);
}

/** Data de uma regra ou valor padrão: `hoje`, `hoje+2` e `hoje-30` viram `AAAA-MM-DD`; datas fixas voltam como estão. */
export function resolverData(valor: string, dia: string) {
  const relativa = /^hoje([+-]\d+)?$/.exec(valor);

  return relativa ? somarDia(dia, Number(relativa[1] ?? 0)) : valor;
}

/** Atalhos de período usados no filtro. `null` = todo o período. */
export const LISTA_PERIODO: { id: string; rotulo: string; intervalo: (hoje: string) => { de: string; ate: string } | null }[] = [
  { id: 'hoje', rotulo: 'Hoje', intervalo: (dia) => ({ de: dia, ate: dia }) },
  { id: 'ontem', rotulo: 'Ontem', intervalo: (dia) => ({ de: somarDia(dia, -1), ate: somarDia(dia, -1) }) },
  { id: 'mes', rotulo: 'Este mês', intervalo: (dia) => mesDe(dia) },
  { id: 'mes-passado', rotulo: 'Mês passado', intervalo: (dia) => mesDe(dia, -1) },
  { id: '30-dias', rotulo: 'Últimos 30 dias', intervalo: (dia) => ({ de: somarDia(dia, -29), ate: dia }) },
  { id: 'ano', rotulo: 'Este ano', intervalo: (dia) => ({ de: `${dia.slice(0, 4)}-01-01`, ate: `${dia.slice(0, 4)}-12-31` }) },
  { id: 'tudo', rotulo: 'Todo o período', intervalo: () => null },
];
