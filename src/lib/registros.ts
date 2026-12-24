import 'server-only';

import type { Prisma } from '@/../prisma/prisma/client';
import type { CampoPreenchimento, LayoutPreenchimento } from '@/components/registros/tipos';
import type { Banco } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type FormatoCampo, lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { COLUNAS_GRADE, type Largura } from '@/lib/schemas/formularios';
import { type Atributo, lerConfig } from '@/lib/schemas/regras';

export type CampoEntidade = {
  id: bigint;
  chave: string;
  nome: string;
  tipo: TipoCampo;
  obrigatorio: boolean;
  unico: boolean;
  indexado: boolean;
  Entidade_destino_id: bigint | null;
  destinoNome: string | null;
  formato: FormatoCampo;
  /** Campos simples e visíveis da entidade de destino (só em relacionamentos), usados nas regras do objeto. */
  atributos: Atributo[];
};

/** Lê `registros.dados`; qualquer coisa que não seja um objeto JSON vira `{}`. */
export function lerDados(texto: string): Record<string, unknown> {
  try {
    const dados = JSON.parse(texto);

    return dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : {};
  } catch {
    return {};
  }
}

/** Campos de uma entidade de destino que podem ser usados em regras de objeto. */
export const selecaoAtributos = {
  where: { excluido_em: null, tipo: { not: 'relacionamento' } },
  orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
  select: { chave: true, nome: true, tipo: true, configuracao: true },
} satisfies Prisma.entidades$camposArgs;

export const paraAtributos = (campos: { chave: string; nome: string; tipo: string; configuracao: string | null }[]): Atributo[] =>
  campos.map(({ chave, nome, tipo, configuracao }) => ({ chave, nome, tipo: tipo as TipoCampo, formato: lerFormato(configuracao) }));

/** Campos visíveis da entidade (os excluídos ficam ocultos), na ordem definida pelo dono. */
export async function camposDaEntidade(entidadeId: bigint, db: Banco = prisma): Promise<CampoEntidade[]> {
  const campos = await db.campos_entidade.findMany({
    where: { Entidade_id: entidadeId, excluido_em: null },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      chave: true,
      nome: true,
      tipo: true,
      obrigatorio: true,
      unico: true,
      indexado: true,
      configuracao: true,
      Entidade_destino_id: true,
      entidade_destino: { select: { nome: true, campos: selecaoAtributos } },
    },
  });

  return campos.map(({ entidade_destino, configuracao, ...campo }) => ({
    ...campo,
    tipo: campo.tipo as TipoCampo,
    formato: lerFormato(configuracao),
    destinoNome: entidade_destino?.nome ?? null,
    atributos: campo.tipo === 'relacionamento' ? paraAtributos(entidade_destino?.campos ?? []) : [],
  }));
}

function paraPreenchimento(campo: CampoEntidade, apresentacao: Partial<CampoPreenchimento> = {}): CampoPreenchimento {
  return {
    campoId: campo.id.toString(),
    chave: campo.chave,
    tipo: campo.tipo,
    rotulo: campo.nome,
    obrigatorio: campo.obrigatorio,
    formato: campo.formato,
    regras: [],
    atributos: campo.atributos,
    padrao: null,
    largura: 12,
    placeholder: '',
    descricao: '',
    destinoId: campo.Entidade_destino_id?.toString() ?? null,
    destinoNome: campo.destinoNome,
    ...apresentacao,
  };
}

/**
 * Layout usado enquanto a entidade não tem formulário: todos os campos, dois por
 * linha; texto longo (e quem sobrar sozinho na linha) ocupa a linha inteira.
 */
export function layoutPadrao(campos: CampoEntidade[]): LayoutPreenchimento {
  const linhas: CampoPreenchimento[][] = [];
  let atual: CampoPreenchimento[] = [];
  let ocupado = 0;

  for (const campo of campos) {
    const largura: Largura = campo.tipo === 'texto_longo' ? 12 : 6;

    if (ocupado + largura > COLUNAS_GRADE) {
      linhas.push(atual);
      atual = [];
      ocupado = 0;
    }

    atual.push(paraPreenchimento(campo, { largura }));
    ocupado += largura;
  }

  if (atual.length) linhas.push(atual);

  return { id: null, nome: 'Formulário padrão', descricao: '', linhas: linhas.map((linha) => (linha.length === 1 ? [{ ...linha[0], largura: 12 }] : linha)) };
}

const selecaoFormulario = {
  id: true,
  nome: true,
  descricao: true,
  campos_formulario: {
    orderBy: [{ linha: 'asc' }, { ordem: 'asc' }],
    select: { Campo_entidade_id: true, rotulo: true, placeholder: true, descricao: true, obrigatorio: true, configuracao: true, linha: true, largura: true },
  },
} satisfies Prisma.formulariosSelect;

type FormularioSalvo = {
  id: bigint;
  nome: string;
  descricao: string | null;
  campos_formulario: {
    Campo_entidade_id: bigint;
    rotulo: string | null;
    placeholder: string | null;
    descricao: string | null;
    obrigatorio: boolean | null;
    configuracao: string | null;
    linha: number;
    largura: number;
  }[];
};

function montarLayout(formulario: FormularioSalvo, campos: CampoEntidade[]): LayoutPreenchimento {
  const camposPorId = new Map(campos.map((campo) => [campo.id, campo]));
  const linhas = new Map<number, CampoPreenchimento[]>();

  for (const item of formulario.campos_formulario) {
    const campo = camposPorId.get(item.Campo_entidade_id);

    if (!campo) continue;

    const itens = linhas.get(item.linha) ?? [];

    itens.push(
      paraPreenchimento(campo, {
        rotulo: item.rotulo ?? campo.nome,
        placeholder: item.placeholder ?? '',
        descricao: item.descricao ?? '',
        // O formulário só pode endurecer a regra da entidade, nunca afrouxar.
        obrigatorio: campo.obrigatorio || item.obrigatorio === true,
        ...lerConfig(item.configuracao, campo),
        largura: item.largura as Largura,
      })
    );
    linhas.set(item.linha, itens);
  }

  return { id: formulario.id.toString(), nome: formulario.nome, descricao: formulario.descricao ?? '', linhas: [...linhas.values()] };
}

/** Formulários da entidade prontos para preencher; sem nenhum, o layout padrão. */
export async function layoutsDaEntidade(entidadeId: bigint, campos: CampoEntidade[], db: Banco = prisma): Promise<LayoutPreenchimento[]> {
  const formularios = await db.formularios.findMany({ where: { Entidade_id: entidadeId }, orderBy: { id: 'asc' }, select: selecaoFormulario });

  return formularios.length ? formularios.map((formulario) => montarLayout(formulario, campos)) : [layoutPadrao(campos)];
}

/**
 * Layout usado numa gravação. Sem `formularioId`, só vale o layout padrão quando a
 * entidade não tem formulário — assim ninguém contorna as regras de um formulário.
 *
 * @returns `null` se o formulário não existir ou não for da entidade.
 */
export async function layoutDoPreenchimento(entidadeId: bigint, formularioId: bigint | null, campos: CampoEntidade[], db: Banco = prisma) {
  if (!formularioId) return (await db.formularios.count({ where: { Entidade_id: entidadeId } })) ? null : layoutPadrao(campos);

  const formulario = await db.formularios.findFirst({ where: { id: formularioId, Entidade_id: entidadeId }, select: selecaoFormulario });

  return formulario ? montarLayout(formulario, campos) : null;
}

/**
 * Campo usado para identificar os registros de cada entidade nas listas de
 * relacionamento: o primeiro campo de texto; sem nenhum, o primeiro campo simples.
 */
export async function chavesDeExibicao(entidadeIds: bigint[], db: Banco = prisma): Promise<Map<bigint, string>> {
  if (!entidadeIds.length) return new Map();

  const campos = await db.campos_entidade.findMany({
    where: { Entidade_id: { in: entidadeIds }, tipo: { not: 'relacionamento' }, excluido_em: null },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    select: { Entidade_id: true, chave: true, tipo: true },
  });
  const chaves = new Map<bigint, string>();

  for (const campo of campos) if (campo.tipo === 'texto' && !chaves.has(campo.Entidade_id)) chaves.set(campo.Entidade_id, campo.chave);
  for (const campo of campos) if (!chaves.has(campo.Entidade_id)) chaves.set(campo.Entidade_id, campo.chave);

  return chaves;
}

/** Nome exibido de um registro: o valor do campo de exibição, ou "Registro #id". */
export function rotuloDoRegistro(id: bigint, dados: string, chave: string | undefined) {
  const valor = chave ? lerDados(dados)[chave] : null;

  return valor === null || valor === undefined || valor === '' ? `Registro #${id}` : String(valor);
}
