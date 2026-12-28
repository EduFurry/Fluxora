'use server';

import { acessoEntidade } from '@/lib/acesso';
import { verificarSessao } from '@/lib/dal';
import { conflitoConcorrencia, emTransacao, ErroIntegridade, MENSAGEM_CONFLITO, travarEntidade } from '@/lib/integridade';
import { listarCampo } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { listaRegraSchema, normalizarRegra } from '@/lib/schemas/formatacao';
import { revalidatePath } from 'next/cache';

export type ResultadoFormatacao = { erro: string } | { ok: true };

const SEM_PERMISSAO = 'Só o dono da entidade altera a formatação das colunas.';

/**
 * Substitui as regras de formatação condicional da entidade. Só o dono altera; as regras
 * valem para todos que veem os registros. Cada regra precisa apontar para um campo visível
 * e ter valores compatíveis com o tipo dele.
 */
export async function salvarFormatacao(entidadeIdTexto: unknown, entrada: unknown): Promise<ResultadoFormatacao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const entidadeId = parseId(entidadeIdTexto);
  const acesso = entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || acesso?.papel !== 'dono') return { erro: SEM_PERMISSAO };

  const resultado = listaRegraSchema.safeParse(entrada);

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Regras inválidas.' };

  try {
    await emTransacao(async (tx) => {
      // Trava compartilhada, como as gravações de layout: espera mudanças de estrutura em andamento.
      if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const campoPorChave = new Map((await listarCampo(entidadeId, tx)).map((campo) => [campo.chave, campo]));
      const lista_regra = resultado.data.map((bruta, ordem) => {
        const campo = campoPorChave.get(bruta.chave);

        if (!campo) throw new ErroIntegridade('Uma das colunas não existe mais. Recarregue a página.');

        const normalizada = normalizarRegra(bruta, campo.tipo, campo.nome);

        if ('erro' in normalizada) throw new ErroIntegridade(normalizada.erro);

        const { operador, valor, valor2, cor, negrito } = normalizada.regra;

        return { Campo_entidade_id: campo.id, operador, valor: valor ?? null, valor2: valor2 ?? null, cor, negrito, ordem };
      });

      await tx.regra_formatacao.deleteMany({ where: { campo_entidade: { Entidade_id: entidadeId } } });
      if (lista_regra.length) await tx.regra_formatacao.createMany({ data: lista_regra });
    });
  } catch (erro) {
    if (erro instanceof ErroIntegridade) return { erro: erro.message };

    return { erro: conflitoConcorrencia(erro) ? MENSAGEM_CONFLITO : 'Não foi possível salvar a formatação. Tente novamente.' };
  }

  revalidatePath(`/dashboard/areas/${acesso.areaId}/entidades/${entidadeId}`);

  return { ok: true };
}
