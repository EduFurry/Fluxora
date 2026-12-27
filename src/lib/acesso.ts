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

/**
 * Papel do usuário na área da entidade, junto com o ID da área.
 *
 * @returns `null` se a entidade não existir ou o usuário não tiver acesso.
 */
export async function papelEntidade(entidadeId: bigint, usuarioId: bigint) {
  const entidade = await prisma.entidade.findUnique({ where: { id: entidadeId }, select: { Espaco_trabalho_id: true } });

  if (!entidade) return null;

  const papel = await papelArea(entidade.Espaco_trabalho_id, usuarioId);

  return papel ? { papel, areaId: entidade.Espaco_trabalho_id } : null;
}

/** Dono e membros com permissão de edição criam, editam e excluem registros. */
export const podeEditarRegistro = (papel: PapelArea) => papel !== 'leitura';

/** Áreas que o usuário acessa (próprias e compartilhadas), com favorita e último acesso, para a navegação. */
export async function listarArea(usuarioId: bigint) {
  const lista_area = await prisma.espaco_trabalho.findMany({
    where: { OR: [{ Usuario_criador_id: usuarioId }, { lista_membro: { some: { Usuario_id: usuarioId } } }] },
    orderBy: { nome: 'asc' },
    select: { id: true, nome: true, lista_interacao: { where: { Usuario_id: usuarioId }, select: { favorita: true, acessado_em: true } } },
  });

  return lista_area.map(({ id, nome, lista_interacao: [interacao] }) => ({
    id: id.toString(),
    nome,
    favorita: interacao?.favorita ?? false,
    acessadoEm: interacao?.acessado_em?.getTime() ?? null,
  }));
}

export type AreaNavegacao = Awaited<ReturnType<typeof listarArea>>[number];
