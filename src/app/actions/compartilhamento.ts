'use server';

import type { EstadoAcao } from '@/app/actions/areas';
import { escaparLike } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { alvoSchema, buscaUsuarioSchema, compartilharSchema, type Permissao, removerCompartilhamentoSchema } from '@/lib/schemas/compartilhamento';
import { revalidatePath } from 'next/cache';
import type { z } from 'zod';

const SESSAO_EXPIRADA = 'Sua sessão expirou. Entre novamente.';
const SEM_PERMISSAO = 'Só o dono pode compartilhar este item.';
const FALHA = 'Não foi possível alterar o compartilhamento. Tente novamente.';

export type Pessoa = { id: string; nome: string; email: string };

export type PessoaComAcesso = Pessoa & { permissao: Permissao };

export type ResultadoCompartilhamento =
  | { erro: string }
  | {
      lista_pessoa: PessoaComAcesso[];
      /** Quem já acessa o item por ter recebido a área inteira. */
      lista_pessoa_area: PessoaComAcesso[];
      /** Entidades de fora do item que a pessoa também passa a ver, pelos campos de objeto (um nível). */
      lista_entidade_visivel: string[];
    };

type Alvo = z.output<typeof alvoSchema>;

const selecaoPessoa = { select: { id: true, nome: true, email: true } } as const;

const paraPessoa = (usuario: { id: bigint; nome: string; email: string }, permissao: Permissao): PessoaComAcesso => ({
  id: usuario.id.toString(),
  nome: usuario.nome,
  email: usuario.email,
  permissao,
});

/** Área do item, se o usuário for o dono dela; `null` se não for ou se o item não existir (respondem igual). */
async function areaDono({ tipo, id }: Alvo, usuarioId: bigint): Promise<bigint | null> {
  const espaco_trabalho = { Usuario_criador_id: usuarioId };

  if (tipo === 'area') return (await prisma.espaco_trabalho.findFirst({ where: { id, ...espaco_trabalho }, select: { id: true } }))?.id ?? null;

  const entidade = await prisma.entidade.findFirst({
    where: { espaco_trabalho, ...(tipo === 'entidade' ? { id } : { lista_formulario: { some: { id } } }) },
    select: { Espaco_trabalho_id: true },
  });

  return entidade?.Espaco_trabalho_id ?? null;
}

/** Entidades para as quais o item aponta: quem o recebe pesquisa os registros delas. */
async function listarEntidadeVisivel({ tipo, id }: Alvo) {
  const campo = {
    area: { entidade: { Espaco_trabalho_id: id } },
    entidade: { Entidade_id: id },
    formulario: { lista_campo_formulario: { some: { Formulario_id: id } } },
  }[tipo];
  // O que já vem no próprio item não precisa de aviso.
  const fora = { area: { Espaco_trabalho_id: { not: id } }, entidade: { id: { not: id } }, formulario: {} }[tipo];
  const lista_entidade = await prisma.entidade.findMany({
    where: { ...fora, lista_campo_referencia: { some: { excluido_em: null, ...campo } } },
    orderBy: { nome: 'asc' },
    select: { nome: true },
  });

  return lista_entidade.map((entidade) => entidade.nome);
}

/** Pessoas com acesso ao item. Só o dono consulta. */
export async function listarCompartilhamento(entrada: unknown): Promise<ResultadoCompartilhamento> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const resultado = alvoSchema.safeParse(entrada);
  const alvo = resultado.data;
  const areaId = alvo ? await areaDono(alvo, usuario.id) : null;

  if (!alvo || !areaId) return { erro: SEM_PERMISSAO };

  const orderBy = { usuario: { nome: 'asc' } } as const;
  const lista_entidade_visivel = await listarEntidadeVisivel(alvo);
  const lista_membro = (
    await prisma.membro_espaco.findMany({ where: { Espaco_trabalho_id: areaId }, orderBy, select: { permissao: true, usuario: selecaoPessoa } })
  ).map((membro) => paraPessoa(membro.usuario, membro.permissao));

  if (alvo.tipo === 'area') return { lista_pessoa: lista_membro, lista_pessoa_area: [], lista_entidade_visivel };

  if (alvo.tipo === 'entidade') {
    const lista_item = await prisma.compartilhamento_entidade.findMany({ where: { Entidade_id: alvo.id }, orderBy, select: { usuario: selecaoPessoa } });

    return { lista_pessoa: lista_item.map((item) => paraPessoa(item.usuario, 'leitura')), lista_pessoa_area: lista_membro, lista_entidade_visivel };
  }

  const lista_item = await prisma.compartilhamento_formulario.findMany({ where: { Formulario_id: alvo.id }, orderBy, select: { usuario: selecaoPessoa } });

  return { lista_pessoa: lista_item.map((item) => paraPessoa(item.usuario, 'edicao')), lista_pessoa_area: lista_membro, lista_entidade_visivel };
}

/** Procura funcionários pelo nome ou e-mail, para compartilhar com eles. */
export async function buscarUsuario(entrada: unknown): Promise<Pessoa[]> {
  const usuario = await verificarSessao();
  const resultado = buscaUsuarioSchema.safeParse(entrada);

  if (!usuario || !resultado.success) return [];

  // Sem o `contains` do Prisma: ele gera `CONCAT('%', ?, '%')`, que o banco da hospedagem recusa (erro 1267, collations misturadas).
  const trecho = `%${escaparLike(resultado.data)}%`;
  const lista_usuario = await prisma.$queryRaw<{ id: bigint; nome: string; email: string }[]>`
    SELECT id, nome, email FROM usuario
    WHERE id <> ${usuario.id} AND desativado_em IS NULL AND (nome LIKE ${trecho} OR email LIKE ${trecho})
    ORDER BY nome LIMIT 8`;

  return lista_usuario.map(({ id, nome, email }) => ({ id: id.toString(), nome, email }));
}

/**
 * Compartilha o item com uma pessoa, ou muda a permissão dela na área. Só o dono compartilha.
 * Entidade = só leitura; formulário = ver e alterar os registros por ele.
 */
export async function compartilhar(entrada: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const resultado = compartilharSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Dados inválidos.' };

  const { alvo, Usuario_id, permissao } = resultado.data;

  if (!(await areaDono(alvo, usuario.id))) return { erro: SEM_PERMISSAO };
  if (Usuario_id === usuario.id) return { erro: 'Você já é o dono deste item.' };
  if (!(await prisma.usuario.count({ where: { id: Usuario_id, desativado_em: null } }))) return { erro: 'Pessoa não encontrada.' };

  try {
    if (alvo.tipo === 'area')
      await prisma.membro_espaco.upsert({
        where: { Espaco_trabalho_id_Usuario_id: { Espaco_trabalho_id: alvo.id, Usuario_id } },
        create: { Espaco_trabalho_id: alvo.id, Usuario_id, permissao },
        update: { permissao },
      });
    else if (alvo.tipo === 'entidade')
      await prisma.compartilhamento_entidade.upsert({
        where: { Entidade_id_Usuario_id: { Entidade_id: alvo.id, Usuario_id } },
        create: { Entidade_id: alvo.id, Usuario_id },
        update: {},
      });
    else
      await prisma.compartilhamento_formulario.upsert({
        where: { Formulario_id_Usuario_id: { Formulario_id: alvo.id, Usuario_id } },
        create: { Formulario_id: alvo.id, Usuario_id },
        update: {},
      });
  } catch {
    return { erro: FALHA };
  }

  revalidatePath('/dashboard', 'layout');
}

/** Retira o acesso de uma pessoa ao item. Os registros que ela cadastrou continuam. */
export async function removerCompartilhamento(entrada: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const resultado = removerCompartilhamentoSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Dados inválidos.' };

  const { alvo, Usuario_id } = resultado.data;

  if (!(await areaDono(alvo, usuario.id))) return { erro: SEM_PERMISSAO };

  try {
    if (alvo.tipo === 'area') await prisma.membro_espaco.deleteMany({ where: { Espaco_trabalho_id: alvo.id, Usuario_id } });
    else if (alvo.tipo === 'entidade') await prisma.compartilhamento_entidade.deleteMany({ where: { Entidade_id: alvo.id, Usuario_id } });
    else await prisma.compartilhamento_formulario.deleteMany({ where: { Formulario_id: alvo.id, Usuario_id } });
  } catch {
    return { erro: FALHA };
  }

  revalidatePath('/dashboard', 'layout');
}
