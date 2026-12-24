'use server';

import { papelNaEntidade } from '@/lib/acesso';
import { verifySession } from '@/lib/dal';
import { conflitoDeConcorrencia, emTransacao, ErroIntegridade, MENSAGEM_CONFLITO, travarEntidade } from '@/lib/integridade';
import { camposDaEntidade } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { normalizarRegra, regrasFormatacaoSchema } from '@/lib/schemas/formatacao';
import { revalidatePath } from 'next/cache';

export type ResultadoFormatacao = { erro: string } | { ok: true };

const SEM_PERMISSAO = 'Só o dono da entidade altera a formatação das colunas.';

/**
 * Substitui as regras de formatação condicional da entidade. Só o dono altera; as regras
 * valem para todos que veem os registros. Cada regra precisa apontar para um campo visível
 * e ter valores compatíveis com o tipo dele.
 */
export async function salvarFormatacao(entidadeIdTexto: unknown, regras: unknown): Promise<ResultadoFormatacao> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const entidadeId = parseId(entidadeIdTexto);
  const acesso = entidadeId ? await papelNaEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || acesso?.papel !== 'dono') return { erro: SEM_PERMISSAO };

  const resultado = regrasFormatacaoSchema.safeParse(regras);

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Regras inválidas.' };

  try {
    await emTransacao(async (tx) => {
      // Trava compartilhada, como as gravações de layout: espera mudanças de estrutura em andamento.
      if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const campoPorChave = new Map((await camposDaEntidade(entidadeId, tx)).map((campo) => [campo.chave, campo]));
      const dados = resultado.data.map((bruta, ordem) => {
        const campo = campoPorChave.get(bruta.chave);

        if (!campo) throw new ErroIntegridade('Uma das colunas não existe mais. Recarregue a página.');

        const normalizada = normalizarRegra(bruta, campo.tipo, campo.nome);

        if ('erro' in normalizada) throw new ErroIntegridade(normalizada.erro);

        const { operador, valor, valor2, cor, negrito } = normalizada.regra;

        return { Campo_entidade_id: campo.id, operador, valor: valor ?? null, valor2: valor2 ?? null, cor, negrito, ordem };
      });

      await tx.regras_formatacao.deleteMany({ where: { campos_entidade: { Entidade_id: entidadeId } } });
      if (dados.length) await tx.regras_formatacao.createMany({ data: dados });
    });
  } catch (erro) {
    if (erro instanceof ErroIntegridade) return { erro: erro.message };

    return { erro: conflitoDeConcorrencia(erro) ? MENSAGEM_CONFLITO : 'Não foi possível salvar a formatação. Tente novamente.' };
  }

  revalidatePath(`/dashboard/areas/${acesso.areaId}/entidades/${entidadeId}`);

  return { ok: true };
}
