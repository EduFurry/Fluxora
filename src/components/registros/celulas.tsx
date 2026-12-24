import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { formatarDataCurta } from '@/lib/datas';
import type { TipoCampo } from '@/lib/schemas/entidades';

const formatoNumero = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 10 });

/** Conteúdo de uma célula da tabela, formatado para leitura. */
export function formatarCelula(tipo: TipoCampo, valor: unknown): React.ReactNode {
  if (valor === null || valor === undefined || valor === '') return <span className="text-muted-foreground">—</span>;

  switch (tipo) {
    case 'numero':
      return typeof valor === 'number' ? formatoNumero.format(valor) : String(valor);
    case 'data':
      return formatarDataCurta(String(valor));
    case 'booleano':
      return valor === true ? 'Sim' : 'Não';
    default:
      return String(valor);
  }
}

/** Valor da célula usado nas regras de formatação: o nome exibido, nos relacionamentos. */
export const valorDaCelula = (coluna: ColunaTabela, registro: RegistroTabela) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentos[coluna.chave]?.rotulo : registro.valores[coluna.chave];

/** Valor usado no resumo: o ID do registro escolhido, nos relacionamentos (dois "João" diferentes contam como dois). */
export const valorParaResumo = (coluna: ColunaTabela, registro: RegistroTabela) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentos[coluna.chave]?.id : registro.valores[coluna.chave];
