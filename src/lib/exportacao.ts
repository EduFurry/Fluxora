import 'server-only';

import type { FluxoEntidade } from '@/components/registros/tipos';
import { lerRegistroCompleto, type RegistroCompleto } from '@/lib/consulta-registros';
import { hoje, horaLocalComoUtc } from '@/lib/datas';
import { casasCampo, formatarValor } from '@/lib/formatos';
import { formatarDataHora } from '@/lib/helpers';
import { prisma } from '@/lib/prisma';
import type { CampoEntidade } from '@/lib/registros';
import { COR_EXCEL } from '@/lib/schemas/cores';
import { corOpcao, ehData, ehNumerico, SIMBOLO_MOEDA, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { regraCelula, type RegraFormatacao } from '@/lib/schemas/formatacao';
import type { FormatoExportacao } from '@/lib/schemas/selecao';
import ExcelJS from 'exceljs';
import { PassThrough, Readable } from 'node:stream';

/**
 * Exportação dos registros selecionados em JSON, CSV ou Excel. Os arquivos são escritos aos
 * poucos (em fluxo), pedaço a pedaço do banco: exportar muitos registros não carrega tudo na
 * memória. As colunas seguem a tabela: ID, campos (com os rótulos do formulário), para onde o
 * registro foi enviado (se algum fluxo sai da entidade), datas e última pessoa que alterou.
 */

export type ColunaExportada = { chave: string; nome: string; tipo: TipoCampo; formato: FormatoCampo };

type Opcao = {
  formato: FormatoExportacao;
  divisor: string;
  nomeEntidade: string;
  lista_coluna: ColunaExportada[];
  lista_campo: CampoEntidade[];
  lista_id: bigint[];
  lista_regra: RegraFormatacao[];
  fluxo: FluxoEntidade;
};

const CABECALHO_ENVIO = 'Enviado para';
const CABECALHO_CADASTRO = 'Cadastrado em';
const CABECALHO_ATUALIZACAO = 'Atualizado em';
const CABECALHO_AUTOR = 'Atualizado por';

const listarCabecalho = ({ lista_coluna, fluxo }: Opcao) => [
  'ID',
  ...lista_coluna.map((coluna) => coluna.nome),
  ...(fluxo.lista_saida.length ? [CABECALHO_ENVIO] : []),
  CABECALHO_CADASTRO,
  CABECALHO_ATUALIZACAO,
  CABECALHO_AUTOR,
];

const vazio = (valor: unknown) => valor === null || valor === undefined || valor === '';

/** Valor de exibição de um relacionamento (nome do registro) ou do campo. */
const valorColuna = (coluna: ColunaExportada, registro: RegistroCompleto) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentoPorChave[coluna.chave]?.rotulo : registro.valorPorChave[coluna.chave];

/** Nome do arquivo: entidade sem acentos nem símbolos + data de hoje. */
export function nomeArquivo(nomeEntidade: string, formato: FormatoExportacao) {
  const base =
    nomeEntidade
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase() || 'registros';

  return `${base}-${hoje()}.${formato}`;
}

export const TIPO_CONTEUDO: Record<FormatoExportacao, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

/** Gera o arquivo como um fluxo, pronto para o corpo da resposta. */
export function exportar(opcao: Opcao): ReadableStream<Uint8Array> {
  if (opcao.formato === 'xlsx') return excel(opcao);

  const gerador = opcao.formato === 'csv' ? csv(opcao) : json(opcao);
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
 * Texto que a planilha não executa como fórmula: ganha um apóstrofo onde uma começaria.
 *
 * Isso vale também depois de `;`, `,`, tabulação e quebra de linha, porque a planilha pode dividir
 * as colunas por outro caractere que não o escolhido (o Excel em português espera `;`). Ali,
 * `+`, `-` e `@` só contam se chamarem uma função: são comuns em telefones, listas e perfis.
 */
const semFormula = (texto: string) => texto.replace(/^[=+\-@\t\r]/, "'$&").replace(/([;,\t\r\n][ "]*)(?==|[+\-@][^;,\t\r\n]*(?:\p{L} *\(|\|))/gu, "$1'");

/**
 * CSV com BOM (o Excel reconhece o UTF-8). Com divisor diferente de vírgula, números usam
 * vírgula decimal, como o Excel em português espera. Moeda sai só com o número (sem símbolo, para
 * a planilha somar) e percentual com "%". Textos passam por `semFormula`.
 */
async function* csv(opcao: Opcao) {
  const { divisor, lista_coluna, lista_campo, lista_id, fluxo } = opcao;
  const virgulaDecimal = divisor !== ',';
  const celula = (texto: string) => (/["\r\n]/.test(texto) || texto.includes(divisor) ? `"${texto.replace(/"/g, '""')}"` : texto);
  const texto = (valor: string) => celula(semFormula(valor));

  function formatar({ tipo, formato }: ColunaExportada, valor: unknown) {
    if (vazio(valor)) return '';
    if (ehNumerico(tipo)) return celula((virgulaDecimal ? String(valor).replace('.', ',') : String(valor)) + (tipo === 'percentual' ? '%' : ''));

    switch (tipo) {
      case 'data':
      case 'data_hora':
        return celula(formatarValor(tipo, valor, formato));
      default:
        return texto(formatarValor(tipo, valor, formato));
    }
  }

  yield '\uFEFF' + listarCabecalho(opcao).map(texto).join(divisor) + '\r\n';

  for await (const pedaco of lerRegistroCompleto(lista_id, lista_campo, prisma, fluxo))
    yield (
      pedaco
        .map((registro) =>
          [
            String(registro.id),
            ...lista_coluna.map((coluna) => formatar(coluna, valorColuna(coluna, registro))),
            ...(fluxo.lista_saida.length ? [texto(registro.enviadoPara)] : []),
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
async function* json(opcao: Opcao) {
  const { lista_coluna, lista_campo, lista_id, fluxo } = opcao;
  // Rótulos repetidos (dois campos com o mesmo rótulo no formulário) ganham um número.
  const usoPorNome = new Map<string, number>();
  const lista_nome = listarCabecalho(opcao).map((nome) => {
    const vezes = (usoPorNome.get(nome) ?? 0) + 1;

    usoPorNome.set(nome, vezes);

    return vezes > 1 ? `${nome} (${vezes})` : nome;
  });
  let primeiro = true;

  yield '[';

  for await (const pedaco of lerRegistroCompleto(lista_id, lista_campo, prisma, fluxo))
    for (const registro of pedaco) {
      const lista_valor = [
        registro.id.toString(),
        ...lista_coluna.map((coluna) => {
          const valor = registro.valorPorChave[coluna.chave] ?? null;

          if (coluna.tipo === 'opcao') return valor && formatarValor('opcao', valor, coluna.formato);
          if (coluna.tipo !== 'relacionamento') return valor;

          const relacionado = registro.relacionamentoPorChave[coluna.chave];

          return relacionado ? { id: relacionado.id, nome: relacionado.rotulo } : null;
        }),
        ...(fluxo.lista_saida.length ? [registro.enviadoPara || null] : []),
        registro.criado_em.toISOString(),
        registro.atualizado_em.toISOString(),
        registro.atualizado_por,
      ];

      yield (primeiro ? '\n  ' : ',\n  ') + JSON.stringify(Object.fromEntries(lista_nome.map((nome, i) => [nome, lista_valor[i]])));
      primeiro = false;
    }

  yield primeiro ? ']\n' : '\n]\n';
}

// ---------------------------------------------------------------- Excel

/** Nome de aba válido no Excel: até 31 caracteres, sem : \ / ? * [ ]. */
const nomeAba = (nome: string) => nome.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Registros';

/** Data (com ou sem hora) como data de planilha: a planilha não tem fuso, então a hora local vai como se fosse UTC. */
const dataPlanilha = (texto: string) => new Date(texto.includes('T') ? `${texto}:00Z` : `${texto}T00:00:00Z`);

/** Formato numérico da coluna no Excel, igual ao da tabela (símbolo da moeda, %, casas decimais). */
function formatoColuna({ tipo, formato }: ColunaExportada): string | undefined {
  if (tipo === 'data') return 'dd/mm/yyyy';
  if (tipo === 'data_hora') return 'dd/mm/yyyy hh:mm';
  if (!ehNumerico(tipo)) return undefined;

  // Percentual sem casas fixas usa 2: com casas opcionais o Excel mostraria "15,%".
  const casas = casasCampo(tipo, formato) ?? (tipo === 'percentual' ? 2 : null);
  const numero = `#,##0${casas === null ? '.##########' : casas ? `.${'0'.repeat(casas)}` : ''}`;

  if (tipo === 'moeda') return `"${SIMBOLO_MOEDA[formato.moeda]}" ${numero}`;

  return tipo === 'percentual' ? `${numero}%` : numero;
}

/**
 * Planilha com tipos de verdade (números, datas) e a formatação condicional da tabela já
 * aplicada nas células (as cores que a pessoa vê na tela, avaliadas no momento da exportação).
 */
function excel({ nomeEntidade, lista_coluna, lista_campo, lista_id, lista_regra, fluxo }: Opcao): ReadableStream<Uint8Array> {
  const saida = new PassThrough();
  const planilha = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: saida, useStyles: true, useSharedStrings: false });
  const aba = planilha.addWorksheet(nomeAba(nomeEntidade), { views: [{ state: 'frozen', ySplit: 1 }] });
  const regraPorChave = Map.groupBy(lista_regra, (regra) => regra.chave);
  const hojeTexto = hoje();

  aba.columns = [
    { header: 'ID', width: 10 },
    ...lista_coluna.map((coluna) => ({
      header: coluna.nome,
      width: Math.min(50, Math.max(12, coluna.nome.length + 4, coluna.tipo === 'texto_longo' ? 40 : 0)),
      style: formatoColuna(coluna) ? { numFmt: formatoColuna(coluna) } : {},
    })),
    ...(fluxo.lista_saida.length ? [{ header: CABECALHO_ENVIO, width: 24 }] : []),
    { header: CABECALHO_CADASTRO, width: 18, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    { header: CABECALHO_ATUALIZACAO, width: 18, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    { header: CABECALHO_AUTOR, width: 24 },
  ];
  aba.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: aba.columns.length } };

  const cabecalho = aba.getRow(1);

  cabecalho.font = { bold: true };
  cabecalho.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F4F5' } };
  cabecalho.commit();

  async function escrever() {
    for await (const pedaco of lerRegistroCompleto(lista_id, lista_campo, prisma, fluxo))
      for (const registro of pedaco) {
        const linha = aba.addRow([
          Number(registro.id),
          ...lista_coluna.map((coluna) => {
            const valor = valorColuna(coluna, registro);

            if (vazio(valor)) return null;
            if (ehData(coluna.tipo)) return dataPlanilha(String(valor));

            // No Excel, 15% é o número 0,15 (toPrecision tira o resíduo da divisão).
            if (coluna.tipo === 'percentual' && typeof valor === 'number') return Number((valor / 100).toPrecision(15));

            // Texto fica como texto: a planilha nunca o interpreta como fórmula.
            return ehNumerico(coluna.tipo) && typeof valor === 'number' ? valor : formatarValor(coluna.tipo, valor, coluna.formato);
          }),
          ...(fluxo.lista_saida.length ? [registro.enviadoPara || null] : []),
          horaLocalComoUtc(registro.criado_em),
          horaLocalComoUtc(registro.atualizado_em),
          registro.atualizado_por,
        ]);

        lista_coluna.forEach((coluna, i) => {
          const valor = valorColuna(coluna, registro);
          const regra = regraCelula(regraPorChave.get(coluna.chave), coluna.tipo, valor, hojeTexto);
          const bandeira = coluna.tipo === 'opcao' && corOpcao(coluna.formato, valor);
          const celula = linha.getCell(i + 2);

          if (regra) {
            const cor = COR_EXCEL[regra.cor];

            celula.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${cor.fundo}` } };
            celula.font = { color: { argb: `FF${cor.texto}` }, bold: regra.negrito };
          } else if (bandeira) celula.font = { color: { argb: `FF${COR_EXCEL[bandeira].bandeira}` } };
        });

        linha.commit();
      }

    aba.commit();
    await planilha.commit();
  }

  escrever().catch((erro) => saida.destroy(erro));

  return Readable.toWeb(saida) as ReadableStream<Uint8Array>;
}
