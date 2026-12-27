import { textoOpcional } from '@/lib/schemas/comum';
import { configFormularioSchema } from '@/lib/schemas/regras';
import { z } from 'zod';

/** Colunas da grade do formulário. */
export const TOTAL_COLUNA_GRADE = 12;

/** Larguras permitidas, em colunas de uma grade de 12. */
export const LISTA_LARGURA = [3, 4, 6, 8, 9, 12] as const;

export type Largura = (typeof LISTA_LARGURA)[number];

export const ROTULO_LARGURA: Record<Largura, string> = { 3: '1/4', 4: '1/3', 6: '1/2', 8: '2/3', 9: '3/4', 12: 'Inteira' };

/**
 * Classes Tailwind por largura. Precisam estar escritas por extenso para o
 * Tailwind gerá-las. Abaixo de `md` os campos sempre ocupam a linha inteira.
 */
export const CLASSE_LARGURA: Record<Largura, string> = {
  3: 'md:col-span-3',
  4: 'md:col-span-4',
  6: 'md:col-span-6',
  8: 'md:col-span-8',
  9: 'md:col-span-9',
  12: 'md:col-span-12',
};

/** Maior largura permitida que cabe no espaço livre da linha, ou `null` se não couber nenhuma. */
export function maiorLargura(espacoLivre: number): Largura | null {
  return [...LISTA_LARGURA].reverse().find((largura) => largura <= espacoLivre) ?? null;
}

const campoFormularioSchema = z.object({
  Campo_entidade_id: z.string('Campo inválido.'),
  largura: z.literal(LISTA_LARGURA, 'Largura de campo inválida.'),
  rotulo: textoOpcional(150, 'Rótulo muito longo (máx. 150 caracteres).'),
  placeholder: textoOpcional(255, 'Placeholder muito longo (máx. 255 caracteres).'),
  descricao: textoOpcional(500, 'Texto de ajuda muito longo (máx. 500 caracteres).'),
  /** `true` exige o campo neste formulário; `false` mantém a regra da entidade. */
  obrigatorio: z.boolean(),
  /** Valor padrão e regras de preenchimento (conferidos com o tipo do campo no servidor). */
  config: configFormularioSchema,
});

const linhaSchema = z
  .array(campoFormularioSchema)
  .min(1)
  .refine((lista_campo) => lista_campo.reduce((total, campo) => total + campo.largura, 0) <= TOTAL_COLUNA_GRADE, 'Uma das linhas passa da largura máxima.');

/** Usado na criação e na edição: o layout é sempre enviado por inteiro. */
export const formularioSchema = z
  .object({
    Entidade_id: z.string('Escolha a entidade do formulário.'),
    nome: z.string('Informe o nome do formulário.').trim().min(1, 'Informe o nome do formulário.').max(150, 'Nome muito longo (máx. 150 caracteres).'),
    descricao: textoOpcional(2000, 'Descrição muito longa (máx. 2000 caracteres).'),
    lista_linha: z.array(linhaSchema).min(1, 'Adicione pelo menos um campo ao formulário.').max(200, 'Formulário grande demais.'),
  })
  .superRefine((formulario, ctx) => {
    const lista_id_visto = new Set<string>();

    for (const campo of formulario.lista_linha.flat()) {
      if (lista_id_visto.has(campo.Campo_entidade_id))
        ctx.addIssue({ code: 'custom', message: 'Um campo aparece mais de uma vez no formulário.', path: ['lista_linha'] });
      lista_id_visto.add(campo.Campo_entidade_id);
    }
  });

export type FormularioValidado = z.output<typeof formularioSchema>;
