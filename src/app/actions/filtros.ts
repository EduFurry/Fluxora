'use server';

import { acessoEntidade, filtrarCampo, podeUsarFormulario } from '@/lib/acesso';
import { estimarFiltro } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { listarCampo } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { filtroSchema, sanitizarFiltro } from '@/lib/schemas/filtros';

export type Estimativa = { /** Registros que o banco precisa examinar. */ total: number; ms: number };

/**
 * Tempo que o banco deve levar para aplicar os filtros que a pessoa está montando, antes de ela
 * decidir se vale a pena. Usa as mesmas permissões da tela de registros.
 *
 * @returns `null` se não der para estimar (a tela só deixa de mostrar o tempo).
 */
export async function estimarTempoFiltro(entidadeIdTexto: unknown, entrada: unknown): Promise<Estimativa | null> {
  const usuario = await verificarSessao();
  const entidadeId = parseId(entidadeIdTexto);
  const resultado = filtroSchema.safeParse(entrada);
  const acesso = usuario && entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || !acesso || !resultado.success) return null;

  const lista_campo = filtrarCampo(acesso, await listarCampo(entidadeId));
  const filtro = sanitizarFiltro(resultado.data, lista_campo);

  // Pendências são de quem pode corrigi-las.
  if (filtro.pendencias && !podeUsarFormulario(acesso, parseId(filtro.pendencias))) filtro.pendencias = null;

  try {
    return await estimarFiltro(entidadeId, lista_campo, filtro, []);
  } catch {
    return null;
  }
}
