'use server';

import { Prisma } from '@/../prisma/prisma/client';
import type { ColunaTabela } from '@/components/registros/tipos';
import { papelNaEntidade } from '@/lib/acesso';
import { escaparLike } from '@/lib/consulta-registros';
import { verifySession } from '@/lib/dal';
import { hoje } from '@/lib/datas';
import { caminhoDoCampo } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { camposDaEntidade, chavesDeExibicao, layoutDoPreenchimento, lerDados, rotuloDoRegistro } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { problemaDoValor } from '@/lib/schemas/regras';
import { z } from 'zod';

export type LinhaPesquisa = {
  id: string;
  rotulo: string;
  valores: Record<string, unknown>;
  /** Regra do formulário que impede escolher este registro. */ impedimento: string | null;
};

export type ResultadoPesquisa =
  | { erro: string }
  | { destino: string; colunas: ColunaTabela[]; linhas: LinhaPesquisa[]; total: number; pagina: number; totalPaginas: number; porPagina: number };

const POR_PAGINA = 10;

/** Colunas da entidade de destino mostradas na janela de pesquisa. */
const MAXIMO_COLUNAS = 5;

const entradaSchema = z.object({
  /** Chave do campo de relacionamento (da entidade que está sendo preenchida ou filtrada). */
  chave: z.string().max(36),
  /** Formulário em preenchimento (`null` = layout padrão), para aplicar as regras do objeto. Ausente = filtro, sem regras. */
  formulario: z.string().max(20).nullish(),
  termo: z.string().trim().max(100).default(''),
  pagina: z.number().int().min(1).max(1_000_000).default(1),
});

/** Campo como está no formulário em preenchimento, com as regras; `null` fora de um formulário. */
async function campoDoFormulario(entidadeId: bigint, formulario: string | null | undefined, chave: string) {
  const formularioId = parseId(formulario);

  // Sem formulário (filtro ou layout padrão) não há regras.
  if (!formularioId) return null;

  const layout = await layoutDoPreenchimento(entidadeId, formularioId, await camposDaEntidade(entidadeId));

  return layout?.linhas.flat().find((campo) => campo.chave === chave) ?? null;
}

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
  const campoComRegras = await campoDoFormulario(campo!.Entidade_id, resultado.data.formulario, chave);
  // Colunas usadas nas regras vêm sempre: a pessoa vê por que um registro não pode ser escolhido.
  const nasRegras = new Set(campoComRegras?.regras.map((regra) => regra.atributo));
  const colunas = camposDestino.filter((item, i) => i < MAXIMO_COLUNAS || nasRegras.has(item.chave));

  return {
    destino: campo!.entidade_destino?.nome ?? 'Registros',
    colunas: colunas.map((item) => ({ chave: item.chave, nome: item.nome, tipo: item.tipo, formato: item.formato })),
    linhas: registros.map((registro) => {
      const id = BigInt(registro.id);
      const dados = lerDados(typeof registro.dados === 'string' ? registro.dados : JSON.stringify(registro.dados));

      return {
        id: id.toString(),
        rotulo: rotuloDoRegistro(id, JSON.stringify(dados), exibicao),
        valores: Object.fromEntries(colunas.filter((item) => item.chave in dados).map((item) => [item.chave, dados[item.chave]])),
        impedimento: campoComRegras && problemaDoValor(campoComRegras, id, [hoje()], dados),
      };
    }),
    total,
    pagina,
    totalPaginas,
    porPagina: POR_PAGINA,
  };
}
