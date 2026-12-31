import 'server-only';

import { prisma } from '@/lib/prisma';

/**
 * Papel do usuário em uma área de trabalho:
 * - `dono`: criou a área; único que altera a estrutura.
 * - `leitura` / `edicao`: recebeu a área inteira por compartilhamento.
 */
export type PapelArea = 'dono' | 'leitura' | 'edicao';

/**
 * Descobre o papel do usuário na área.
 *
 * @returns O papel, ou `null` se a área não existir ou o usuário não tiver acesso
 *          (os dois casos são tratados igual, para não revelar a existência da área).
 */
export async function papelArea(areaId: bigint, usuarioId: bigint): Promise<PapelArea | null> {
  const area = await prisma.espaco_trabalho.findUnique({
    where: { id: areaId },
    select: { Usuario_criador_id: true, lista_membro: { where: { Usuario_id: usuarioId }, select: { permissao: true } } },
  });

  if (!area) return null;
  if (area.Usuario_criador_id === usuarioId) return 'dono';

  return area.lista_membro[0]?.permissao ?? null;
}

/** O que o usuário pode fazer em uma entidade, somando todas as formas de compartilhamento. */
export type AcessoEntidade = {
  areaId: bigint;
  papel: PapelArea;
  /** Papel na área inteira; `null` para quem recebeu só um item dela. */
  papelArea: PapelArea | null;
  /** Formulários que o usuário pode usar para gravar; `null` = todos. */
  lista_id_formulario: Set<bigint> | null;
  /** Campos que o usuário pode ver; `null` = todos. */
  lista_id_campo: Set<bigint> | null;
};

/**
 * Acesso do usuário à entidade. Vale a soma do que ele recebeu:
 *
 * - **área:** o papel na área, com todos os campos e formulários;
 * - **entidade:** leitura de todos os campos;
 * - **formulário:** edição, só pelos formulários recebidos e só com os campos deles;
 * - **objeto de um formulário recebido:** leitura, calculada aqui (não é gravada). Só um nível:
 *   os campos que apontam para outras entidades ficam de fora.
 *
 * @returns `null` se a entidade não existir ou o usuário não tiver acesso.
 */
export async function acessoEntidade(entidadeId: bigint, usuarioId: bigint): Promise<AcessoEntidade | null> {
  const recebido = { some: { Usuario_id: usuarioId } };
  const entidade = await prisma.entidade.findUnique({
    where: { id: entidadeId },
    select: {
      Espaco_trabalho_id: true,
      lista_compartilhamento: { where: { Usuario_id: usuarioId }, select: { id: true } },
      lista_formulario: { where: { lista_compartilhamento: recebido }, select: { id: true, lista_campo: { select: { Campo_entidade_id: true } } } },
    },
  });

  if (!entidade) return null;

  const areaId = entidade.Espaco_trabalho_id;
  const papelNaArea = await papelArea(areaId, usuarioId);

  if (papelNaArea && podeEditarRegistro(papelNaArea))
    return { areaId, papel: papelNaArea, papelArea: papelNaArea, lista_id_formulario: null, lista_id_campo: null };

  const lista_formulario = entidade.lista_formulario;
  const comum = {
    areaId,
    papel: lista_formulario.length ? ('edicao' as const) : ('leitura' as const),
    papelArea: papelNaArea,
    lista_id_formulario: new Set(lista_formulario.map((formulario) => formulario.id)),
  };

  if (papelNaArea || entidade.lista_compartilhamento.length) return { ...comum, lista_id_campo: null };

  const lista_id_campo = new Set(lista_formulario.flatMap((formulario) => formulario.lista_campo.map((campo) => campo.Campo_entidade_id)));
  const objetoRecebido = await prisma.campo_formulario.findFirst({
    where: { campo_entidade: { Entidade_destino_id: entidadeId, excluido_em: null }, formulario: { lista_compartilhamento: recebido } },
    select: { id: true },
  });

  if (!objetoRecebido && !lista_formulario.length) return null;

  if (objetoRecebido) {
    const lista_campo = await prisma.campo_entidade.findMany({ where: { Entidade_id: entidadeId, tipo: { not: 'relacionamento' } }, select: { id: true } });

    for (const campo of lista_campo) lista_id_campo.add(campo.id);
  }

  return { ...comum, lista_id_campo };
}

/** Só os campos que o usuário pode ver. Use em tudo que lê, filtra ou exporta registros. */
export const filtrarCampo = <C extends { id: bigint }>(acesso: AcessoEntidade, lista_campo: C[]) =>
  lista_campo.filter((campo) => !acesso.lista_id_campo || acesso.lista_id_campo.has(campo.id));

/** O usuário pode gravar por este formulário? `null` (layout padrão) só vale para quem acessa todos. */
export function podeUsarFormulario(acesso: AcessoEntidade, formularioId: bigint | null) {
  if (!podeEditarRegistro(acesso.papel)) return false;

  return !acesso.lista_id_formulario || (formularioId !== null && acesso.lista_id_formulario.has(formularioId));
}

/** Só os formulários pelos quais o usuário pode gravar. */
export const filtrarLayout = <L extends { id: string | null }>(acesso: AcessoEntidade, lista_layout: L[]) =>
  lista_layout.filter((layout) => podeUsarFormulario(acesso, layout.id === null ? null : BigInt(layout.id)));

/** Dono, membros com edição e quem recebeu um formulário criam, editam e excluem registros. */
export const podeEditarRegistro = (papel: PapelArea) => papel !== 'leitura';

/** Áreas que o usuário acessa (próprias e compartilhadas), com favorita e último acesso, para a navegação. */
export async function listarArea(usuarioId: bigint) {
  const lista_area = await prisma.espaco_trabalho.findMany({
    where: { OR: [{ Usuario_criador_id: usuarioId }, { lista_membro: { some: { Usuario_id: usuarioId } } }] },
    orderBy: { nome: 'asc' },
    select: { id: true, nome: true, cor: true, lista_interacao: { where: { Usuario_id: usuarioId }, select: { favorita: true, acessado_em: true } } },
  });

  return lista_area.map(({ id, nome, cor, lista_interacao: [interacao] }) => ({
    id: id.toString(),
    nome,
    cor,
    favorita: interacao?.favorita ?? false,
    acessadoEm: interacao?.acessado_em?.getTime() ?? null,
  }));
}

export type AreaNavegacao = Awaited<ReturnType<typeof listarArea>>[number];
