import 'server-only';

import type { Prisma } from '@/../prisma/prisma/client';
import type { CampoPreenchimento, LayoutPreenchimento } from '@/components/registros/tipos';
import type { Banco } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type FormatoCampo, lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { type Largura, TOTAL_COLUNA_GRADE } from '@/lib/schemas/formularios';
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
  lista_atributo: Atributo[];
};

/** Lê `registro.dados`; qualquer coisa que não seja um objeto JSON vira `{}`. */
export function lerDados(texto: string): Record<string, unknown> {
  try {
    const dados = JSON.parse(texto);

    return dados && typeof dados === 'object' && !Array.isArray(dados) ? dados : {};
  } catch {
    return {};
  }
}

/** Campos de uma entidade de destino que podem ser usados em regras de objeto. */
export const selecaoAtributo = {
  where: { excluido_em: null, tipo: { not: 'relacionamento' } },
  orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
  select: { chave: true, nome: true, tipo: true, configuracao: true },
} satisfies Prisma.entidade$lista_campoArgs;

export const listarAtributo = (lista_campo: { chave: string; nome: string; tipo: string; configuracao: string | null }[]): Atributo[] =>
  lista_campo.map(({ chave, nome, tipo, configuracao }) => ({ chave, nome, tipo: tipo as TipoCampo, formato: lerFormato(configuracao) }));

/** Campos visíveis da entidade (os excluídos ficam ocultos), na ordem definida pelo dono. */
export async function listarCampo(entidadeId: bigint, db: Banco = prisma): Promise<CampoEntidade[]> {
  const lista_campo = await db.campo_entidade.findMany({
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
      entidade_destino: { select: { nome: true, lista_campo: selecaoAtributo } },
    },
  });

  return lista_campo.map(({ entidade_destino, configuracao, ...campo }) => ({
    ...campo,
    tipo: campo.tipo as TipoCampo,
    formato: lerFormato(configuracao),
    destinoNome: entidade_destino?.nome ?? null,
    lista_atributo: campo.tipo === 'relacionamento' ? listarAtributo(entidade_destino?.lista_campo ?? []) : [],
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
    lista_regra: [],
    lista_atributo: campo.lista_atributo,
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
export function layoutPadrao(lista_campo: CampoEntidade[]): LayoutPreenchimento {
  const lista_linha: CampoPreenchimento[][] = [];
  let atual: CampoPreenchimento[] = [];
  let ocupado = 0;

  for (const campo of lista_campo) {
    const largura: Largura = campo.tipo === 'texto_longo' ? 12 : 6;

    if (ocupado + largura > TOTAL_COLUNA_GRADE) {
      lista_linha.push(atual);
      atual = [];
      ocupado = 0;
    }

    atual.push(paraPreenchimento(campo, { largura }));
    ocupado += largura;
  }

  if (atual.length) lista_linha.push(atual);

  return {
    id: null,
    nome: 'Formulário padrão',
    descricao: '',
    lista_linha: lista_linha.map((linha) => (linha.length === 1 ? [{ ...linha[0], largura: 12 }] : linha)),
  };
}

const selecaoFormulario = {
  id: true,
  nome: true,
  descricao: true,
  lista_campo: {
    orderBy: [{ linha: 'asc' }, { ordem: 'asc' }],
    select: { Campo_entidade_id: true, rotulo: true, placeholder: true, descricao: true, obrigatorio: true, configuracao: true, linha: true, largura: true },
  },
} satisfies Prisma.formularioSelect;

type FormularioSalvo = {
  id: bigint;
  nome: string;
  descricao: string | null;
  lista_campo: {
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

function montarLayout(formulario: FormularioSalvo, lista_campo: CampoEntidade[]): LayoutPreenchimento {
  const campoPorId = new Map(lista_campo.map((campo) => [campo.id, campo]));
  const itemPorLinha = new Map<number, CampoPreenchimento[]>();

  for (const item of formulario.lista_campo) {
    const campo = campoPorId.get(item.Campo_entidade_id);

    if (!campo) continue;

    const lista_item = itemPorLinha.get(item.linha) ?? [];

    lista_item.push(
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
    itemPorLinha.set(item.linha, lista_item);
  }

  return { id: formulario.id.toString(), nome: formulario.nome, descricao: formulario.descricao ?? '', lista_linha: [...itemPorLinha.values()] };
}

/** Formulários da entidade prontos para preencher; sem nenhum, o layout padrão. */
export async function listarLayout(entidadeId: bigint, lista_campo: CampoEntidade[], db: Banco = prisma): Promise<LayoutPreenchimento[]> {
  const lista_formulario = await db.formulario.findMany({ where: { Entidade_id: entidadeId }, orderBy: { id: 'asc' }, select: selecaoFormulario });

  return lista_formulario.length ? lista_formulario.map((formulario) => montarLayout(formulario, lista_campo)) : [layoutPadrao(lista_campo)];
}

/**
 * Layout usado numa gravação. Sem `formularioId`, só vale o layout padrão quando a
 * entidade não tem formulário — assim ninguém contorna as regras de um formulário.
 *
 * @returns `null` se o formulário não existir ou não for da entidade.
 */
export async function layoutPreenchimento(entidadeId: bigint, formularioId: bigint | null, lista_campo: CampoEntidade[], db: Banco = prisma) {
  if (!formularioId) return (await db.formulario.count({ where: { Entidade_id: entidadeId } })) ? null : layoutPadrao(lista_campo);

  const formulario = await db.formulario.findFirst({ where: { id: formularioId, Entidade_id: entidadeId }, select: selecaoFormulario });

  return formulario ? montarLayout(formulario, lista_campo) : null;
}

/**
 * Campo usado para identificar os registros de cada entidade nas listas de
 * relacionamento: o primeiro campo de texto; sem nenhum, o primeiro campo simples. Listas de
 * opções ficam de fora: o texto se repete entre os registros e não identifica nenhum.
 */
export async function chaveExibicao(lista_id_entidade: bigint[], db: Banco = prisma): Promise<Map<bigint, string>> {
  if (!lista_id_entidade.length) return new Map();

  const lista_campo = await db.campo_entidade.findMany({
    where: { Entidade_id: { in: lista_id_entidade }, tipo: { notIn: ['relacionamento', 'opcao'] }, excluido_em: null },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    select: { Entidade_id: true, chave: true, tipo: true },
  });
  const chavePorEntidade = new Map<bigint, string>();

  for (const campo of lista_campo) if (campo.tipo === 'texto' && !chavePorEntidade.has(campo.Entidade_id)) chavePorEntidade.set(campo.Entidade_id, campo.chave);
  for (const campo of lista_campo) if (!chavePorEntidade.has(campo.Entidade_id)) chavePorEntidade.set(campo.Entidade_id, campo.chave);

  return chavePorEntidade;
}

/** Nome exibido de um registro: o valor do campo de exibição, ou "Registro #id". */
export function rotuloRegistro(id: bigint, dados: string, chave: string | undefined) {
  const valor = chave ? lerDados(dados)[chave] : null;

  return valor === null || valor === undefined || valor === '' ? `Registro #${id}` : String(valor);
}
