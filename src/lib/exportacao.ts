import 'server-only';

import { registrosCompletos, type RegistroCompleto } from '@/lib/consulta-registros';
import { hoje, horaLocalComoUtc } from '@/lib/datas';
import { casasDoCampo, formatarValor } from '@/lib/formatos';
import { formatarDataHora } from '@/lib/helpers';
import type { CampoEntidade } from '@/lib/registros';
import { ehData, ehNumerico, SIMBOLOS_MOEDA, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { CORES_EXCEL, regraDaCelula, type RegraFormatacao } from '@/lib/schemas/formatacao';
import type { FormatoExportacao } from '@/lib/schemas/selecao';
import ExcelJS from 'exceljs';
import { PassThrough, Readable } from 'node:stream';

/**
 * Exportação dos registros selecionados em JSON, CSV ou Excel. Os arquivos são escritos aos
 * poucos (em fluxo), pedaço a pedaço do banco: exportar muitos registros não carrega tudo na
 * memória. As colunas seguem a tabela: ID, campos (com os rótulos do formulário), datas e última pessoa que alterou.
 */

export type ColunaExportada = { chave: string; nome: string; tipo: TipoCampo; formato: FormatoCampo };

type Opcoes = {
  formato: FormatoExportacao;
  divisor: string;
  nomeEntidade: string;
  colunas: ColunaExportada[];
  campos: CampoEntidade[];
  ids: bigint[];
  regras: RegraFormatacao[];
};

const CABECALHO_CADASTRO = 'Cadastrado em';
const CABECALHO_ATUALIZACAO = 'Atualizado em';
const CABECALHO_AUTOR = 'Atualizado por';

const vazio = (valor: unknown) => valor === null || valor === undefined || valor === '';

/** Valor de exibição de um relacionamento (nome do registro) ou do campo. */
const valorDaColuna = (coluna: ColunaExportada, registro: RegistroCompleto) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentos[coluna.chave]?.rotulo : registro.valores[coluna.chave];

/** Nome do arquivo: entidade sem acentos nem símbolos + data de hoje. */
export function nomeDoArquivo(nomeEntidade: string, formato: FormatoExportacao) {
  const base =
    nomeEntidade
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'registros';

  return `${base}-${hoje()}.${formato}`;
}

export const TIPOS_CONTEUDO: Record<FormatoExportacao, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

/** Gera o arquivo como um fluxo, pronto para o corpo da resposta. */
export function exportar(opcoes: Opcoes): ReadableStream<Uint8Array> {
  if (opcoes.formato === 'xlsx') return excel(opcoes);

  const gerador = opcoes.formato === 'csv' ? csv(opcoes) : json(opcoes);
  const codificador = new TextEncoder();

  return new ReadableStream({
    async pull(controle) {
      const { value, done } = await gerador.next();

      if (done) controle.close();
      else controle.enqueue(codificador.encode(value as string));
    },
    async cancel() {
      await gerador.return(undefined);
    },
  });
}

// ---------------------------------------------------------------- CSV

/**
 * CSV com BOM (o Excel reconhece o UTF-8). Com divisor diferente de vírgula, números usam
 * vírgula decimal, como o Excel em português espera. Moeda sai só com o número (sem símbolo, para
 * a planilha somar) e percentual com "%". Textos que começam com = + - @ ganham
 * um apóstrofo, para a planilha não executá-los como fórmula.
 */
async function* csv({ divisor, colunas, campos, ids }: Opcoes) {
  const virgulaDecimal = divisor !== ',';
  const celula = (texto: string) => (/["\r\n]/.test(texto) || texto.includes(divisor) ? `"${texto.replace(/"/g, '""')}"` : texto);
  const texto = (valor: string) => celula(/^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor);

  function formatar({ tipo, formato }: ColunaExportada, valor: unknown) {
    if (vazio(valor)) return '';
    if (ehNumerico(tipo)) return celula((virgulaDecimal ? String(valor).replace('.', ',') : String(valor)) + (tipo === 'percentual' ? '%' : ''));

    switch (tipo) {
      case 'data':
      case 'data_hora':
      case 'booleano':
        return celula(formatarValor(tipo, valor, formato));
      default:
        return texto(String(valor));
    }
  }

  yield (
    '\uFEFF' + ['ID', ...colunas.map((coluna) => coluna.nome), CABECALHO_CADASTRO, CABECALHO_ATUALIZACAO, CABECALHO_AUTOR].map(texto).join(divisor) + '\r\n'
  );

  for await (const pedaco of registrosCompletos(ids, campos))
    yield (
      pedaco
        .map((registro) =>
          [
            String(registro.id),
            ...colunas.map((coluna) => formatar(coluna, valorDaColuna(coluna, registro))),
            celula(formatarDataHora(registro.criado_em)),
            celula(formatarDataHora(registro.atualizado_em)),
            texto(registro.atualizado_por),
          ].join(divisor)
        )
        .join('\r\n') + '\r\n'
    );
}

// ---------------------------------------------------------------- JSON

/** Lista de objetos com os rótulos das colunas; relacionamentos viram `{ id, nome }`. */
async function* json({ colunas, campos, ids }: Opcoes) {
  // Rótulos repetidos (dois campos com o mesmo rótulo no formulário) ganham um número.
  const usados = new Map<string, number>();
  const nomes = ['ID', ...colunas.map((coluna) => coluna.nome), CABECALHO_CADASTRO, CABECALHO_ATUALIZACAO, CABECALHO_AUTOR].map((nome) => {
    const vezes = (usados.get(nome) ?? 0) + 1;

    usados.set(nome, vezes);

    return vezes > 1 ? `${nome} (${vezes})` : nome;
  });
  let primeiro = true;

  yield '[';

  for await (const pedaco of registrosCompletos(ids, campos))
    for (const registro of pedaco) {
      const valores = [
        registro.id.toString(),
        ...colunas.map((coluna) => {
          if (coluna.tipo !== 'relacionamento') return registro.valores[coluna.chave] ?? null;

          const relacionado = registro.relacionamentos[coluna.chave];

          return relacionado ? { id: relacionado.id, nome: relacionado.rotulo } : null;
        }),
        registro.criado_em.toISOString(),
        registro.atualizado_em.toISOString(),
        registro.atualizado_por,
      ];

      yield (primeiro ? '\n  ' : ',\n  ') + JSON.stringify(Object.fromEntries(nomes.map((nome, i) => [nome, valores[i]])));
      primeiro = false;
    }

  yield primeiro ? ']\n' : '\n]\n';
}

// ---------------------------------------------------------------- Excel

/** Nome de aba válido no Excel: até 31 caracteres, sem : \ / ? * [ ]. */
const nomeDaAba = (nome: string) => nome.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Registros';

/** Data (com ou sem hora) como data de planilha: a planilha não tem fuso, então a hora local vai como se fosse UTC. */
const dataDaPlanilha = (texto: string) => new Date(texto.includes('T') ? `${texto}:00Z` : `${texto}T00:00:00Z`);

/** Formato numérico da coluna no Excel, igual ao da tabela (símbolo da moeda, %, casas decimais). */
function formatoDaColuna({ tipo, formato }: ColunaExportada): string | undefined {
  if (tipo === 'data') return 'dd/mm/yyyy';
  if (tipo === 'data_hora') return 'dd/mm/yyyy hh:mm';
  if (!ehNumerico(tipo)) return undefined;

  // Percentual sem casas fixas usa 2: com casas opcionais o Excel mostraria "15,%".
  const casas = casasDoCampo(tipo, formato) ?? (tipo === 'percentual' ? 2 : null);
  const numero = `#,##0${casas === null ? '.##########' : casas ? `.${'0'.repeat(casas)}` : ''}`;

  if (tipo === 'moeda') return `"${SIMBOLOS_MOEDA[formato.moeda]}" ${numero}`;

  return tipo === 'percentual' ? `${numero}%` : numero;
}

/**
 * Planilha com tipos de verdade (números, datas) e a formatação condicional da tabela já
 * aplicada nas células (as cores que a pessoa vê na tela, avaliadas no momento da exportação).
 */
function excel({ nomeEntidade, colunas, campos, ids, regras }: Opcoes): ReadableStream<Uint8Array> {
  const saida = new PassThrough();
  const planilha = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: saida, useStyles: true, useSharedStrings: false });
  const aba = planilha.addWorksheet(nomeDaAba(nomeEntidade), { views: [{ state: 'frozen', ySplit: 1 }] });
  const regrasPorChave = Map.groupBy(regras, (regra) => regra.chave);
  const hojeTexto = hoje();

  aba.columns = [
    { header: 'ID', width: 10 },
    ...colunas.map((coluna) => ({
      header: coluna.nome,
      width: Math.min(50, Math.max(12, coluna.nome.length + 4, coluna.tipo === 'texto_longo' ? 40 : 0)),
      style: formatoDaColuna(coluna) ? { numFmt: formatoDaColuna(coluna) } : {},
    })),
    { header: CABECALHO_CADASTRO, width: 18, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    { header: CABECALHO_ATUALIZACAO, width: 18, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    { header: CABECALHO_AUTOR, width: 24 },
  ];
  aba.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: colunas.length + 4 } };

  const cabecalho = aba.getRow(1);

  cabecalho.font = { bold: true };
  cabecalho.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F4F5' } };
  cabecalho.commit();

  async function escrever() {
    for await (const pedaco of registrosCompletos(ids, campos))
      for (const registro of pedaco) {
        const linha = aba.addRow([
          Number(registro.id),
          ...colunas.map((coluna) => {
            const valor = valorDaColuna(coluna, registro);

            if (vazio(valor)) return null;
            if (ehData(coluna.tipo)) return dataDaPlanilha(String(valor));
            if (coluna.tipo === 'booleano') return valor === true ? 'Sim' : 'Não';

            // No Excel, 15% é o número 0,15 (toPrecision tira o resíduo da divisão).
            if (coluna.tipo === 'percentual' && typeof valor === 'number') return Number((valor / 100).toPrecision(15));

            // Texto fica como texto: a planilha nunca o interpreta como fórmula.
            return ehNumerico(coluna.tipo) && typeof valor === 'number' ? valor : String(valor);
          }),
          horaLocalComoUtc(registro.criado_em),
          horaLocalComoUtc(registro.atualizado_em),
          registro.atualizado_por,
        ]);

        colunas.forEach((coluna, i) => {
          const regra = regraDaCelula(regrasPorChave.get(coluna.chave), coluna.tipo, valorDaColuna(coluna, registro), hojeTexto);

          if (!regra) return;

          const cor = CORES_EXCEL[regra.cor];
          const celula = linha.getCell(i + 2);

          celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${cor.fundo}` } };
          celula.font = { color: { argb: `FF${cor.texto}` }, bold: regra.negrito };
        });

        linha.commit();
      }

    aba.commit();
    await planilha.commit();
  }

  escrever().catch((erro) => saida.destroy(erro));

  return Readable.toWeb(saida) as ReadableStream<Uint8Array>;
}
