import type { TipoCampo } from '@/lib/schemas/entidades';
import type { Largura } from '@/lib/schemas/formularios';
import type { RegraCampo } from '@/lib/schemas/registros';

/** Campo como aparece no formulário de preenchimento (regra + apresentação). */
export type CampoPreenchimento = RegraCampo & {
  campoId: string;
  largura: Largura;
  placeholder: string;
  descricao: string;
  /** Entidade de destino, nos campos de relacionamento. */
  destinoId: string | null;
  destinoNome: string | null;
};

/** Formulário pronto para preencher. `id` nulo = layout padrão (a entidade ainda não tem formulário). */
export type LayoutPreenchimento = { id: string | null; nome: string; descricao: string; linhas: CampoPreenchimento[][] };

export type ColunaTabela = { chave: string; nome: string; tipo: TipoCampo };

export type RelacionamentoTabela = { id: string; rotulo: string };

export type RegistroTabela = {
  id: string;
  /** Conteúdo de `registros.dados`, pela chave do campo. */
  valores: Record<string, unknown>;
  /** Registro relacionado de cada campo de relacionamento, pela chave do campo. */
  relacionamentos: Record<string, RelacionamentoTabela>;
  criadoEm: string;
  atualizadoEm: string;
};

/** Lote carregado do banco (a tabela pagina dentro dele) e o tamanho do resultado inteiro. */
export type InfoLote = {
  /** Registros que atendem aos filtros, em todos os lotes. */
  total: number;
  /** Tamanho aproximado de todos os registros filtrados, em bytes. */
  bytes: number;
  lote: number;
  totalLotes: number;
  tudo: boolean;
  /** Registros da entidade, sem filtros (para distinguir "vazia" de "nada encontrado"). */
  totalEntidade: number;
};
