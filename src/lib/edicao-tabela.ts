import type { CampoPreenchimento, LayoutPreenchimento } from '@/components/registros/tipos';

/** Como a pessoa cadastra e edita: pelo formulário ou direto na tabela. */
export const LISTA_MODO = ['formulario', 'tabela'] as const;

export type ModoPreenchimento = (typeof LISTA_MODO)[number];

/** A escolha fica num cookie, e não no `localStorage`, para o servidor já montar a tela certa. */
export const COOKIE_MODO = 'fluxora_modo';

export const lerModo = (valor: string | undefined): ModoPreenchimento => LISTA_MODO.find((modo) => modo === valor) ?? 'formulario';

/** Campo como a tabela o edita. `formulario` é o ID de onde vêm as regras dele (`null` = só as da entidade). */
export type CampoTabela = CampoPreenchimento & { formulario: string | null };

/**
 * Campos que a pessoa pode alterar direto na tabela. Usada no navegador e no servidor, para os dois
 * conferirem o mesmo:
 *
 * - os do formulário em uso, com todas as regras dele;
 * - os que só estão em outro formulário dela, com as regras de valor de lá. Deixá-los vazios é
 *   permitido, porque o formulário em uso não os pede;
 * - os avulsos, que não estão em nenhum formulário.
 *
 * Um campo calculado que está num formulário só aparece nele: na tabela, ninguém o altera.
 */
export function listarCampoTabela(layout: LayoutPreenchimento, lista_layout: LayoutPreenchimento[], lista_avulso: CampoPreenchimento[]): CampoTabela[] {
  const campoPorChave = new Map<string, CampoTabela>();

  for (const item of [layout, ...lista_layout])
    for (const campo of item.lista_linha.flat())
      if (!campo.calculado && !campoPorChave.has(campo.chave))
        campoPorChave.set(campo.chave, { ...campo, formulario: item.id, obrigatorio: campo.obrigatorio && item.id === layout.id });

  return [...campoPorChave.values(), ...lista_avulso.map((campo) => ({ ...campo, formulario: null }))];
}
