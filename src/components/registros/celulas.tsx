import { Bandeira } from '@/components/registros/bandeira';
import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { formatarValor } from '@/lib/formatos';
import { corOpcao, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';

/** Conteúdo de uma célula da tabela, formatado para leitura. */
export function formatarCelula(tipo: TipoCampo, valor: unknown, formato: FormatoCampo): React.ReactNode {
  if (valor === null || valor === undefined || valor === '') return <span className="text-muted-foreground">—</span>;

  const texto = formatarValor(tipo, valor, formato);
  const cor = tipo === 'opcao' && corOpcao(formato, valor);

  return cor ? (
    <>
      <Bandeira cor={cor} className="mr-1.5" />
      {texto}
    </>
  ) : (
    texto
  );
}

/** Valor da célula usado nas regras de formatação: o nome exibido, nos relacionamentos. */
export const valorCelula = (coluna: ColunaTabela, registro: RegistroTabela) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentoPorChave[coluna.chave]?.rotulo : registro.valorPorChave[coluna.chave];

/** Valor usado no resumo: o ID do registro escolhido, nos relacionamentos (dois "João" diferentes contam como dois). */
export const valorResumo = (coluna: ColunaTabela, registro: RegistroTabela) =>
  coluna.tipo === 'relacionamento' ? registro.relacionamentoPorChave[coluna.chave]?.id : registro.valorPorChave[coluna.chave];
