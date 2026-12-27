import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { formatarValor } from '@/lib/formatos';
import type { FormatoCampo, TipoCampo } from '@/lib/schemas/entidades';

/** Conteúdo de uma célula da tabela, formatado para leitura. */
export function formatarCelula(tipo: TipoCampo, valor: unknown, formato: FormatoCampo): React.ReactNode {
  if (valor === null || valor === undefined || valor === '') return <span className="text-muted-foreground">—</span>;

  return formatarValor(tipo, valor, formato);
}

/** Valor da célula usado nas regras de formatação: o nome exibido, nos relacionamentos. */
export const valorCelula = (coluna: ColunaTabela, registro: RegistroTabela) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentoPorChave[coluna.chave]?.rotulo : registro.valorPorChave[coluna.chave];

/** Valor usado no resumo: o ID do registro escolhido, nos relacionamentos (dois "João" diferentes contam como dois). */
export const valorResumo = (coluna: ColunaTabela, registro: RegistroTabela) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentoPorChave[coluna.chave]?.id : registro.valorPorChave[coluna.chave];
