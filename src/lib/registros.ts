import 'server-only';

import type { Prisma } from '@/../prisma/prisma/client';
import type { CampoPreenchimento, LayoutPreenchimento } from '@/components/registros/tipos';
import { montarTesteCondicao } from '@/lib/filtro-tela';
import { type Banco, disputar } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type Calculo, lerCalculo } from '@/lib/schemas/calculos';
import { type FormatoCampo, lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { type CondicaoFiltro, filtroCondicao, sanitizarFiltro } from '@/lib/schemas/filtros';
import { type Largura, TOTAL_COLUNA_GRADE } from '@/lib/schemas/formularios';
import type { ValorRegistro } from '@/lib/schemas/registros';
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
  /** `null` = as pessoas preenchem. Só no servidor: a tela recebe apenas que a coluna é calculada. */
  calculo: Calculo | null;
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

/** Valores de um registro: `registro.dados` e o registro escolhido em cada objeto, pelo ID do campo. */
export type Valores = { dados: Record<string, unknown>; destinoPorCampo: Map<bigint, bigint> };

/** O que muda num registro (`null` = fica vazio). O que não aparece aqui continua como está. */
export type Mudanca = { valorPorChave: Record<string, ValorRegistro>; destinoPorCampo: Map<bigint, bigint | null> };

type Vinculo = { Campo_entidade_id: bigint; Registro_destino_id: bigint };

export const lerValores = (dados: string, lista_vinculo: Vinculo[] = []): Valores => ({
  dados: lerDados(dados),
  destinoPorCampo: new Map(lista_vinculo.map((vinculo) => [vinculo.Campo_entidade_id, vinculo.Registro_destino_id])),
});

/**
 * Trava o registro até o fim da transação e lê os valores dele: duas alterações ao mesmo tempo não
 * se sobrescrevem. `dados` vem da própria leitura que trava, que é sempre a versão mais nova.
 *
 * @returns `null` se o registro não existe mais.
 */
export async function travarRegistro(tx: Prisma.TransactionClient, registroId: bigint): Promise<Valores | null> {
  disputar(tx, [registroId]);

  const [registro] = await tx.$queryRaw<{ dados: string }[]>`SELECT dados FROM registro WHERE id = ${registroId} FOR UPDATE`;

  if (!registro) return null;

  const lista_vinculo = await tx.registro_relacionamento.findMany({
    where: { Registro_origem_id: registroId },
    select: { Campo_entidade_id: true, Registro_destino_id: true },
  });

  return lerValores(registro.dados, lista_vinculo);
}

export function aplicarMudanca(valores: Valores, mudanca: Mudanca): Valores {
  const dados = { ...valores.dados };
  const destinoPorCampo = new Map(valores.destinoPorCampo);

  for (const [chave, valor] of Object.entries(mudanca.valorPorChave))
    if (valor === null) delete dados[chave];
    else dados[chave] = valor;

  for (const [campoId, destinoId] of mudanca.destinoPorCampo)
    if (destinoId === null) destinoPorCampo.delete(campoId);
    else destinoPorCampo.set(campoId, destinoId);

  return { dados, destinoPorCampo };
}

/** O valor da coluna é diferente nos dois momentos do registro? */
export function testeMudou(lista_campo: CampoEntidade[], anterior: Valores, atual: Valores) {
  const campoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo]));

  return (chave: string) => {
    const campo = campoPorChave.get(chave);

    if (campo?.tipo === 'relacionamento') return anterior.destinoPorCampo.get(campo.id) !== atual.destinoPorCampo.get(campo.id);

    return !!campo && (anterior.dados[chave] ?? null) !== (atual.dados[chave] ?? null);
  };
}

/**
 * O registro cumpre todas as condições de uma regra do dono? Se alguma deixou de valer (a coluna foi
 * excluída ou mudou de tipo), nenhum registro cumpre: ignorá-la afrouxaria a regra.
 */
export function testeRegistro(lista_condicao: CondicaoFiltro[], lista_campo: CampoEntidade[]): (registro: Valores) => boolean {
  const { condicoes: lista_valida } = sanitizarFiltro(filtroCondicao(lista_condicao), lista_campo);

  if (lista_valida.length !== lista_condicao.length) return () => false;
  if (!lista_valida.length) return () => true;

  const cumpre = montarTesteCondicao(lista_valida, lista_campo);
  const lista_objeto = lista_campo.filter((campo) => campo.tipo === 'relacionamento');

  return ({ dados, destinoPorCampo }) =>
    cumpre({
      valorPorChave: dados,
      relacionamentoPorChave: Object.fromEntries(
        lista_objeto.flatMap((campo) => (destinoPorCampo.has(campo.id) ? [[campo.chave, { id: destinoPorCampo.get(campo.id)!.toString() }]] : []))
      ),
    });
}

/** Grava vínculos novos. O banco confere se o registro escolhido ainda existe, e para isso espera quem o estiver mudando. */
export async function criarVinculo(tx: Prisma.TransactionClient, lista_vinculo: (Vinculo & { Registro_origem_id: bigint })[]) {
  if (!lista_vinculo.length) return;

  disputar(
    tx,
    lista_vinculo.map((vinculo) => vinculo.Registro_destino_id)
  );
  await tx.registro_relacionamento.createMany({ data: lista_vinculo });
}

/** Grava os registros escolhidos nos objetos. Só mexe no que mudou: apagar o que não existe travaria gravações vizinhas (deadlock). */
export async function gravarVinculo(tx: Prisma.TransactionClient, registroId: bigint, anterior: Map<bigint, bigint>, atual: Map<bigint, bigint>) {
  const lista_id_antigo = [...anterior].flatMap(([campoId, destinoId]) => (atual.get(campoId) === destinoId ? [] : [campoId]));
  const lista_novo = [...atual].flatMap(([campoId, destinoId]) =>
    anterior.get(campoId) === destinoId ? [] : [{ Campo_entidade_id: campoId, Registro_origem_id: registroId, Registro_destino_id: destinoId }]
  );

  if (lista_id_antigo.length)
    await tx.registro_relacionamento.deleteMany({ where: { Registro_origem_id: registroId, Campo_entidade_id: { in: lista_id_antigo } } });
  await criarVinculo(tx, lista_novo);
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
    calculo: lerCalculo(configuracao),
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
    calculado: !!campo.calculo,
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
 * Layout usado enquanto a entidade não tem formulário: todos os campos que se preenchem, dois por
 * linha; texto longo (e quem sobrar sozinho na linha) ocupa a linha inteira.
 */
export function layoutPadrao(lista_campo: CampoEntidade[]): LayoutPreenchimento {
  const lista_linha: CampoPreenchimento[][] = [];
  let atual: CampoPreenchimento[] = [];
  let ocupado = 0;

  for (const campo of lista_campo) {
    if (campo.calculo) continue;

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

/** Campos que não estão em nenhum formulário: na tabela, quem usa todos os formulários também os altera. Valem só as regras da entidade. */
export function listarCampoAvulso(lista_campo: CampoEntidade[], lista_layout: LayoutPreenchimento[]): CampoPreenchimento[] {
  const lista_chave = new Set(lista_layout.flatMap((layout) => layout.lista_linha.flat().map((campo) => campo.chave)));

  return lista_campo.filter((campo) => !campo.calculo && !lista_chave.has(campo.chave)).map((campo) => paraPreenchimento(campo));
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
        // O formulário só pode endurecer a regra da entidade, nunca afrouxar. Num campo calculado não há o que preencher.
        obrigatorio: !campo.calculo && (campo.obrigatorio || item.obrigatorio === true),
        ...lerConfig(campo.calculo ? null : item.configuracao, campo),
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
 * Campo usado para identificar os registros de uma entidade nas listas de relacionamento e nas
 * notificações: o primeiro campo de texto; sem nenhum, o primeiro campo simples. Listas de opções ficam
 * de fora: o texto se repete entre os registros e não identifica nenhum.
 *
 * @param lista_campo Campos visíveis da entidade, na ordem definida pelo dono.
 */
export function campoExibicao(lista_campo: { chave: string; tipo: string }[]) {
  const lista_simples = lista_campo.filter(({ tipo }) => tipo !== 'relacionamento' && tipo !== 'opcao');

  return (lista_simples.find(({ tipo }) => tipo === 'texto') ?? lista_simples[0])?.chave;
}

/** O {@link campoExibicao} de cada entidade. */
export async function chaveExibicao(lista_id_entidade: bigint[], db: Banco = prisma): Promise<Map<bigint, string>> {
  if (!lista_id_entidade.length) return new Map();

  const lista_campo = await db.campo_entidade.findMany({
    where: { Entidade_id: { in: lista_id_entidade }, tipo: { notIn: ['relacionamento', 'opcao'] }, excluido_em: null },
    orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
    select: { Entidade_id: true, chave: true, tipo: true },
  });

  return new Map([...Map.groupBy(lista_campo, (campo) => campo.Entidade_id)].map(([entidadeId, lista]) => [entidadeId, campoExibicao(lista)!]));
}

/** Nome exibido de um registro: o valor do campo de exibição, ou "Registro #id". */
export function rotuloRegistro(id: bigint, dados: string | Record<string, unknown>, chave: string | undefined) {
  const valor = chave ? (typeof dados === 'string' ? lerDados(dados) : dados)[chave] : null;

  return valor === null || valor === undefined || valor === '' ? `Registro #${id}` : String(valor);
}
