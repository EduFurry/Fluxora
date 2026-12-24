'use server';

import { Prisma } from '@/../prisma/prisma/client';
import type { ColunaTabela } from '@/components/registros/tipos';
import { papelNaEntidade } from '@/lib/acesso';
import { escaparLike } from '@/lib/consulta-registros';
import { verifySession } from '@/lib/dal';
import { caminhoDoCampo } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { camposDaEntidade, chavesDeExibicao, lerDados, rotuloDoRegistro } from '@/lib/registros';
import { z } from 'zod';

export type LinhaPesquisa = { id: string; rotulo: string; valores: Record<string, unknown> };

export type ResultadoPesquisa =
  | { erro: string }
  | { destino: string; colunas: ColunaTabela[]; linhas: LinhaPesquisa[]; total: number; pagina: number; totalPaginas: number; porPagina: number };

const POR_PAGINA = 10;

/** Colunas da entidade de destino mostradas na janela de pesquisa. */
const MAXIMO_COLUNAS = 5;

const entradaSchema = z.object({
  /** Chave do campo de relacionamento (da entidade que está sendo preenchida ou filtrada). */
  chave: z.string().max(36),
  termo: z.string().trim().max(100).default(''),
  pagina: z.number().int().min(1).max(1_000_000).default(1),
});

const NAO_ENCONTRADO = 'Campo não encontrado. Recarregue a página.';

/**
 * Pesquisa registros da entidade de destino de um campo de relacionamento, com paginação no
 * banco. Quem acessa a entidade do campo pode pesquisar o destino (um nível, como no
 * compartilhamento). Procura o termo nos campos visíveis do destino e no número do registro.
 */
export async function pesquisarRegistros(entrada: unknown): Promise<ResultadoPesquisa> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = entradaSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Pesquisa inválida.' };

  const { chave, termo } = resultado.data;
  const campo = await prisma.campos_entidade.findUnique({
    where: { chave },
    select: { Entidade_id: true, Entidade_destino_id: true, tipo: true, excluido_em: true, entidade_destino: { select: { nome: true } } },
  });
  const destinoId = campo?.tipo === 'relacionamento' && !campo.excluido_em ? campo.Entidade_destino_id : null;

  // Campo inexistente, oculto ou sem acesso respondem igual.
  if (!destinoId || !(await papelNaEntidade(campo!.Entidade_id, usuario.id))) return { erro: NAO_ENCONTRADO };

  const camposDestino = (await camposDaEntidade(destinoId)).filter((item) => item.tipo !== 'relacionamento');
  const condicoes = [Prisma.sql`r.Entidade_id = ${destinoId}`];

  if (termo) {
    const busca: Prisma.Sql[] = [];
    const numero = /^#?(\d{1,18})$/.exec(termo);

    // Todos os valores visíveis numa lista JSON, comparada sem diferenciar maiúsculas nem acentos.
    if (camposDestino.length)
      busca.push(
        Prisma.sql`JSON_EXTRACT(r.dados, ${Prisma.join(camposDestino.map((item) => caminhoDoCampo(item.chave)))}) COLLATE utf8mb4_uca1400_ai_ci LIKE ${`%${escaparLike(termo)}%`}`
      );
    if (numero) busca.push(Prisma.sql`r.id = ${BigInt(numero[1])}`);

    condicoes.push(busca.length ? Prisma.sql`(${Prisma.join(busca, ' OR ')})` : Prisma.sql`FALSE`);
  }

  const where = Prisma.join(condicoes, ' AND ');
  const [contagem] = await prisma.$queryRaw<{ total: unknown }[]>`SELECT COUNT(*) AS total FROM registros r WHERE ${where}`;
  const total = Number(String(contagem?.total ?? 0));
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const pagina = Math.min(resultado.data.pagina, totalPaginas);
  const registros = await prisma.$queryRaw<{ id: bigint; dados: string }[]>`
    SELECT r.id, r.dados FROM registros r WHERE ${where} ORDER BY r.id DESC LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`;
  const exibicao = (await chavesDeExibicao([destinoId])).get(destinoId);
  const colunas = camposDestino.slice(0, MAXIMO_COLUNAS);

  return {
    destino: campo!.entidade_destino?.nome ?? 'Registros',
    colunas: colunas.map((item) => ({ chave: item.chave, nome: item.nome, tipo: item.tipo })),
    linhas: registros.map((registro) => {
      const id = BigInt(registro.id);
      const dados = lerDados(typeof registro.dados === 'string' ? registro.dados : JSON.stringify(registro.dados));

      return {
        id: id.toString(),
        rotulo: rotuloDoRegistro(id, JSON.stringify(dados), exibicao),
        valores: Object.fromEntries(colunas.filter((item) => item.chave in dados).map((item) => [item.chave, dados[item.chave]])),
      };
    }),
    total,
    pagina,
    totalPaginas,
    porPagina: POR_PAGINA,
  };
}
