'use server';

import { Prisma } from '@/../prisma/prisma/client';
import type { ColunaTabela } from '@/components/registros/tipos';
import { acessoEntidade, podeUsarFormulario } from '@/lib/acesso';
import { escaparLike } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { hoje } from '@/lib/datas';
import { caminhoCampo } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { chaveExibicao, layoutPreenchimento, lerDados, listarCampo, rotuloRegistro } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { listarOpcao } from '@/lib/schemas/entidades';
import { problemaValor } from '@/lib/schemas/regras';
import { comparavel } from '@/lib/texto';
import { z } from 'zod';

export type LinhaPesquisa = {
  id: string;
  rotulo: string;
  valorPorChave: Record<string, unknown>;
  /** Regra do formulário que impede escolher este registro. */ impedimento: string | null;
};

export type ResultadoPesquisa =
  | { erro: string }
  | { destino: string; lista_coluna: ColunaTabela[]; lista_linha: LinhaPesquisa[]; total: number; pagina: number; totalPagina: number; porPagina: number };

const POR_PAGINA = 10;

/** Colunas da entidade de destino mostradas na janela de pesquisa. */
const MAXIMO_COLUNA = 5;

const entradaSchema = z.object({
  /** Chave do campo de relacionamento (da entidade que está sendo preenchida ou filtrada). */
  chave: z.string().max(36),
  /** Formulário em preenchimento (`null` = layout padrão), para aplicar as regras do objeto. Ausente = filtro, sem regras. */
  formulario: z.string().max(20).nullish(),
  termo: z.string().trim().max(100).default(''),
  pagina: z.number().int().min(1).max(1_000_000).default(1),
});

/** Campo como está no formulário em preenchimento, com as regras; `null` fora de um formulário. */
async function campoFormulario(entidadeId: bigint, formulario: string | null | undefined, chave: string) {
  const formularioId = parseId(formulario);

  // Sem formulário (filtro ou layout padrão) não há regras.
  if (!formularioId) return null;

  const layout = await layoutPreenchimento(entidadeId, formularioId, await listarCampo(entidadeId));

  return layout?.lista_linha.flat().find((campo) => campo.chave === chave) ?? null;
}

const NAO_ENCONTRADO = 'Campo não encontrado. Recarregue a página.';

/**
 * Pesquisa registros da entidade de destino de um campo de relacionamento, com paginação no
 * banco. Quem vê o campo pode pesquisar o destino (um nível, como no
 * compartilhamento). Procura o termo nos campos visíveis do destino e no número do registro.
 */
export async function pesquisarRegistro(entrada: unknown): Promise<ResultadoPesquisa> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = entradaSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Pesquisa inválida.' };

  const { chave, termo } = resultado.data;
  const campo = await prisma.campo_entidade.findUnique({
    where: { chave },
    select: { id: true, Entidade_id: true, Entidade_destino_id: true, tipo: true, excluido_em: true, entidade_destino: { select: { nome: true } } },
  });
  const destinoId = campo?.tipo === 'relacionamento' && !campo.excluido_em ? campo.Entidade_destino_id : null;

  const acesso = destinoId ? await acessoEntidade(campo!.Entidade_id, usuario.id) : null;

  // Campo inexistente, oculto ou sem acesso respondem igual.
  if (!destinoId || !acesso || (acesso.lista_id_campo && !acesso.lista_id_campo.has(campo!.id))) return { erro: NAO_ENCONTRADO };

  const lista_campo_destino = (await listarCampo(destinoId)).filter((item) => item.tipo !== 'relacionamento');
  const lista_condicao = [Prisma.sql`r.Entidade_id = ${destinoId}`];

  if (termo) {
    const lista_busca: Prisma.Sql[] = [];
    const numero = /^#?(\d{1,18})$/.exec(termo);
    const lista_campo_texto = lista_campo_destino.filter((item) => item.tipo !== 'opcao');

    // Todos os valores visíveis numa lista JSON, comparada sem diferenciar maiúsculas nem acentos.
    if (lista_campo_texto.length)
      lista_busca.push(
        Prisma.sql`JSON_EXTRACT(r.dados, ${Prisma.join(lista_campo_texto.map((item) => caminhoCampo(item.chave)))}) COLLATE utf8mb4_uca1400_ai_ci LIKE ${`%${escaparLike(termo)}%`}`
      );

    // Nas listas de opções o registro guarda a chave: o termo é procurado no texto das opções.
    for (const { chave: chaveOpcao, tipo, formato } of lista_campo_destino) {
      if (tipo !== 'opcao') continue;

      const lista_achada = listarOpcao(formato).filter((opcao) => comparavel(opcao.rotulo).includes(comparavel(termo)));

      if (lista_achada.length)
        lista_busca.push(Prisma.sql`JSON_VALUE(r.dados, ${caminhoCampo(chaveOpcao)}) IN (${Prisma.join(lista_achada.map((opcao) => opcao.valor))})`);
    }

    if (numero) lista_busca.push(Prisma.sql`r.id = ${BigInt(numero[1])}`);

    lista_condicao.push(lista_busca.length ? Prisma.sql`(${Prisma.join(lista_busca, ' OR ')})` : Prisma.sql`FALSE`);
  }

  const where = Prisma.join(lista_condicao, ' AND ');
  const [contagem] = await prisma.$queryRaw<{ total: unknown }[]>`SELECT COUNT(*) AS total FROM registro r WHERE ${where}`;
  const total = Number(String(contagem?.total ?? 0));
  const totalPagina = Math.max(1, Math.ceil(total / POR_PAGINA));
  const pagina = Math.min(resultado.data.pagina, totalPagina);
  const lista_registro = await prisma.$queryRaw<{ id: bigint; dados: string }[]>`
    SELECT r.id, r.dados FROM registro r WHERE ${where} ORDER BY r.id DESC LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`;
  const exibicao = (await chaveExibicao([destinoId])).get(destinoId);
  const campoComRegra = podeUsarFormulario(acesso, parseId(resultado.data.formulario))
    ? await campoFormulario(campo!.Entidade_id, resultado.data.formulario, chave)
    : null;
  // Colunas usadas nas regras vêm sempre: a pessoa vê por que um registro não pode ser escolhido.
  const lista_chave_regra = new Set(campoComRegra?.lista_regra.map((regra) => regra.atributo));
  const lista_coluna = lista_campo_destino.filter((item, i) => i < MAXIMO_COLUNA || lista_chave_regra.has(item.chave));

  return {
    destino: campo!.entidade_destino?.nome ?? 'Registros',
    lista_coluna: lista_coluna.map((item) => ({ chave: item.chave, nome: item.nome, tipo: item.tipo, formato: item.formato })),
    lista_linha: lista_registro.map((registro) => {
      const id = BigInt(registro.id);
      const dados = lerDados(typeof registro.dados === 'string' ? registro.dados : JSON.stringify(registro.dados));

      return {
        id: id.toString(),
        rotulo: rotuloRegistro(id, JSON.stringify(dados), exibicao),
        valorPorChave: Object.fromEntries(lista_coluna.filter((item) => item.chave in dados).map((item) => [item.chave, dados[item.chave]])),
        impedimento: campoComRegra && problemaValor(campoComRegra, id, [hoje()], dados),
      };
    }),
    total,
    pagina,
    totalPagina,
    porPagina: POR_PAGINA,
  };
}
