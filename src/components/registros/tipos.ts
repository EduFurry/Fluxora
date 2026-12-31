import type { FormatoCampo, TipoCampo } from '@/lib/schemas/entidades';
import type { Largura } from '@/lib/schemas/formularios';
import type { RegraCampo } from '@/lib/schemas/registros';

/** Campo como aparece no formulário de preenchimento (regra + apresentação). */
export type CampoPreenchimento = RegraCampo & {
  campoId: string;
  /** O valor sai de uma conta: aparece, mas ninguém o altera. */
  calculado: boolean;
  largura: Largura;
  placeholder: string;
  descricao: string;
  /** Valor padrão guardado (ver `padraoParaEntrada`), ou `null`. */
  padrao: string | null;
  /** Entidade de destino, nos campos de relacionamento. */
  destinoId: string | null;
  destinoNome: string | null;
};

/** Formulário pronto para preencher. `id` nulo = layout padrão (a entidade ainda não tem formulário). */
export type LayoutPreenchimento = { id: string | null; nome: string; descricao: string; lista_linha: CampoPreenchimento[][] };

/** Identifica o formulário na tela e no filtro de pendências. */
export const chaveLayout = (layout: Pick<LayoutPreenchimento, 'id'>) => layout.id ?? 'padrao';

export type ColunaTabela = {
  chave: string;
  nome: string;
  tipo: TipoCampo;
  formato: FormatoCampo;
  /** O valor sai de uma conta. Informado só na tabela de registros, onde as células podem ser alteradas. */
  calculado?: boolean;
};

export type RelacionamentoTabela = { id: string; rotulo: string };

export type RegistroTabela = {
  id: string;
  /** Conteúdo de `registro.dados`, pela chave do campo. */
  valorPorChave: Record<string, unknown>;
  /** Registro relacionado de cada campo de relacionamento, pela chave do campo. */
  relacionamentoPorChave: Record<string, RelacionamentoTabela>;
  criadoEm: string;
  atualizadoEm: string;
  /** Os mesmos momentos em milissegundos, para ordenar. */
  instanteCriacao: number;
  instanteAtualizacao: number;
  /** Última pessoa que cadastrou ou alterou o registro. */
  atualizadoPor: string;
  /** Dias (`AAAA-MM-DD`) em que foi cadastrado e alterado pela última vez. */
  lista_dia: string[];
  /** O que precisa de correção: formulário (`chaveLayout`) → chave do campo → problema. Só formulários com problemas. */
  pendenciaPorLayout: Record<string, Record<string, string>>;
  /** Fluxo que criou este registro (ID), ou `null` se ele foi cadastrado aqui. */
  fluxo: string | null;
  /** Entidades para as quais já foi enviado: "Conferência, Estoque". */
  enviadoPara: string;
};

/** Fluxos que passam pela entidade. */
export type FluxoEntidade = {
  /** Chegam aqui: `nome` é o da entidade de origem; `lista_chave`, as colunas que só mudam por lá. */
  lista_entrada: { id: string; nome: string; lista_chave: string[] }[];
  /** Saem daqui: `nome` é o da entidade de destino. */
  lista_saida: { id: string; nome: string }[];
};

/** Lote carregado do banco (a tabela pagina dentro dele) e o tamanho do resultado inteiro. */
export type InfoLote = {
  /** Registros que atendem aos filtros, em todos os lotes. */
  total: number;
  /** Tamanho aproximado de todos os registros filtrados, em bytes. */
  bytes: number;
  lote: number;
  totalLote: number;
  tudo: boolean;
  /** Registros da entidade, sem filtros (para distinguir "vazia" de "nada encontrado"). */
  totalEntidade: number;
  /** Tempo que o banco levou nesta busca, em milissegundos. */
  ms: number;
};
