'use server';

import type { EstadoAcao } from '@/app/actions/areas';
import type { LoteNotificacao } from '@/components/notificacoes/tipos';
import { acessoEntidade } from '@/lib/acesso';
import { verificarSessao } from '@/lib/dal';
import { conflitoConcorrencia, emTransacao, ErroIntegridade, MENSAGEM_CONFLITO, travarEntidade } from '@/lib/integridade';
import { listarNotificacao, marcarVista } from '@/lib/notificacoes';
import { listarCampo } from '@/lib/registros';
import { idSchema, parseId } from '@/lib/schemas/comum';
import { ehOpcao } from '@/lib/schemas/entidades';
import { filtroCondicao, sanitizarFiltro } from '@/lib/schemas/filtros';
import { LISTA_CATEGORIA, listaRegraNotificacaoSchema, LOTE_NOTIFICACAO, marcacaoNotificacaoSchema } from '@/lib/schemas/notificacoes';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

const SESSAO_EXPIRADA = 'Sua sessão expirou. Entre novamente.';
const SEM_PERMISSAO = 'Só o dono da entidade define as notificações dela.';
const COLUNA_SUMIU = 'Uma das colunas escolhidas não existe mais. Confira as notificações.';

/**
 * Substitui as regras de notificação da entidade. Só o dono altera; quem vê a entidade é avisado. As
 * notificações que já existem continuam com a aparência e o prazo de quando foram criadas.
 */
export async function salvarRegraNotificacao(entidadeIdTexto: unknown, entrada: unknown): Promise<{ erro: string } | { ok: true }> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const entidadeId = parseId(entidadeIdTexto);
  const acesso = entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || acesso?.papel !== 'dono') return { erro: SEM_PERMISSAO };

  const resultado = listaRegraNotificacaoSchema.safeParse(entrada);

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Notificações inválidas.' };

  try {
    await emTransacao(async (tx) => {
      // Trava compartilhada, como as gravações de layout: espera mudanças de estrutura em andamento.
      if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const lista_campo = await listarCampo(entidadeId, tx);
      const campoPorChave = new Map(lista_campo.map((campo) => [campo.chave, campo]));
      const lista_regra = resultado.data.map(({ evento, categoria, titulo, retencao, avisarAutor, ...regra }, ordem) => {
        const lista_chave = evento === 'alteracao' && regra.lista_chave ? [...new Set(regra.lista_chave)] : null;

        if ([...(lista_chave ?? []), ...regra.lista_condicao.map((condicao) => condicao.chave)].some((chave) => !campoPorChave.has(chave)))
          throw new ErroIntegridade(COLUNA_SUMIU);
        if (sanitizarFiltro(filtroCondicao(regra.lista_condicao), lista_campo).condicoes.length !== regra.lista_condicao.length)
          throw new ErroIntegridade('Uma das condições está incompleta. Complete ou remova.');

        for (const { chave, ids } of regra.lista_condicao) {
          const { nome, tipo, formato } = campoPorChave.get(chave)!;

          if (tipo === 'opcao' && ids?.some((opcao) => !ehOpcao(formato, opcao)))
            throw new ErroIntegridade(`Uma das opções escolhidas em "${nome}" não existe mais.`);
        }

        return {
          Entidade_id: entidadeId,
          evento,
          categoria,
          titulo,
          retencao,
          avisar_autor: avisarAutor,
          configuracao: JSON.stringify({ lista_chave, lista_condicao: regra.lista_condicao }),
          ordem,
        };
      });

      // Apagar o que não existe travaria gravações vizinhas.
      if (await tx.regra_notificacao.count({ where: { Entidade_id: entidadeId } }))
        await tx.regra_notificacao.deleteMany({ where: { Entidade_id: entidadeId } });
      if (lista_regra.length) await tx.regra_notificacao.createMany({ data: lista_regra });
    });
  } catch (erro) {
    if (erro instanceof ErroIntegridade) return { erro: erro.message };

    return { erro: conflitoConcorrencia(erro) ? MENSAGEM_CONFLITO : 'Não foi possível salvar as notificações. Tente novamente.' };
  }

  revalidatePath(`/dashboard/areas/${acesso.areaId}/entidades/${entidadeId}`);

  return { ok: true };
}

/** Marca notificações como vistas, só para quem pediu. */
export async function marcarNotificacao(entrada: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const resultado = marcacaoNotificacaoSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Dados inválidos.' };

  try {
    await marcarVista(usuario.id, resultado.data);
  } catch {
    return { erro: 'Não foi possível marcar como vista. Tente novamente.' };
  }
}

const pedidoSchema = z.object({ antes: idSchema, soNova: z.boolean(), categoria: z.enum(LISTA_CATEGORIA).nullable() });

/** Próximas notificações da lista, mais antigas que `antes`. */
export async function carregarNotificacao(entrada: unknown): Promise<LoteNotificacao | { erro: string }> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const resultado = pedidoSchema.safeParse(entrada);

  return resultado.success ? listarNotificacao(usuario.id, resultado.data, LOTE_NOTIFICACAO) : { erro: 'Dados inválidos.' };
}
