'use server';

import { papelNaArea } from '@/lib/acesso';
import { verifySession } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { favoritarAreaSchema, novaAreaSchema } from '@/lib/schemas/areas';
import { parseId } from '@/lib/schemas/comum';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

export type EstadoAcao = { erro: string } | undefined;

/**
 * Cria uma área de trabalho particular, tendo o usuário logado como dono,
 * e abre a área criada.
 */
export async function criarArea(_estado: EstadoAcao, formData: FormData): Promise<EstadoAcao> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = novaAreaSchema.safeParse({ nome: formData.get('nome'), descricao: formData.get('descricao') });

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Dados inválidos.' };

  let areaId: bigint;

  try {
    const area = await prisma.espacos_trabalho.create({ data: { ...resultado.data, Usuario_criador_id: usuario.id }, select: { id: true } });
    areaId = area.id;
  } catch {
    return { erro: 'Não foi possível criar a área. Tente novamente.' };
  }

  revalidatePath('/dashboard', 'layout');
  redirect(`/dashboard/areas/${areaId}`);
}

/**
 * Marca o acesso do usuário à área, para o "Acesso rápido". Não revalida a tela: a barra
 * lateral já se atualiza sozinha, e uma falha aqui não atrapalha a navegação.
 */
export async function registrarAcessoArea(areaIdTexto: unknown): Promise<void> {
  const usuario = await verifySession();
  const areaId = parseId(areaIdTexto);

  if (!usuario || !areaId) return;

  try {
    if (!(await papelNaArea(areaId, usuario.id))) return;

    // Um único comando: abrir a mesma área em duas abas não gera conflito de chave única.
    await prisma.$executeRaw`
      INSERT INTO interacoes_area (Usuario_id, Espaco_trabalho_id, acessado_em) VALUES (${usuario.id}, ${areaId}, UTC_TIMESTAMP(3))
      ON DUPLICATE KEY UPDATE acessado_em = VALUES(acessado_em)`;
  } catch {
    // Só deixa de atualizar o acesso rápido.
  }
}

/** Adiciona ou remove a área das favoritas do usuário. */
export async function favoritarArea(entrada: unknown): Promise<EstadoAcao> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = favoritarAreaSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Dados inválidos.' };

  const { Espaco_trabalho_id: areaId, favorita } = resultado.data;

  try {
    // Sem acesso e inexistente respondem igual, para não revelar que a área existe.
    if (!(await papelNaArea(areaId, usuario.id))) return { erro: 'Área não encontrada.' };

    await prisma.$executeRaw`
      INSERT INTO interacoes_area (Usuario_id, Espaco_trabalho_id, favorita) VALUES (${usuario.id}, ${areaId}, ${favorita})
      ON DUPLICATE KEY UPDATE favorita = VALUES(favorita)`;
  } catch {
    return { erro: 'Não foi possível atualizar as favoritas. Tente novamente.' };
  }
}
