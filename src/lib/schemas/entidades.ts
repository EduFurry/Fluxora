import { calculoSchema } from '@/lib/schemas/calculos';
import { textoOpcional } from '@/lib/schemas/comum';
import { type Cor, LISTA_COR } from '@/lib/schemas/cores';
import { comparavel } from '@/lib/texto';
import { z } from 'zod';

export const LISTA_TIPO_CAMPO = ['texto', 'texto_longo', 'numero', 'moeda', 'percentual', 'data', 'data_hora', 'opcao', 'relacionamento'] as const;

export type TipoCampo = (typeof LISTA_TIPO_CAMPO)[number];

export const ROTULO_TIPO_CAMPO: Record<TipoCampo, string> = {
  texto: 'Texto',
  texto_longo: 'Texto longo',
  numero: 'Número',
  moeda: 'Moeda',
  percentual: 'Percentual',
  data: 'Data',
  data_hora: 'Data e hora',
  opcao: 'Lista de opções',
  relacionamento: 'Objeto (entidade)',
};

/** Tipos guardados como número. Trocar um pelo outro não altera os valores, só a exibição (15 → R$ 15,00 → 15%). */
export const LISTA_TIPO_NUMERICO: TipoCampo[] = ['numero', 'moeda', 'percentual'];

export const ehNumerico = (tipo: TipoCampo) => LISTA_TIPO_NUMERICO.includes(tipo);

export const ehData = (tipo: TipoCampo) => tipo === 'data' || tipo === 'data_hora';

/**
 * Tipos que podem ser únicos ou indexados. Texto longo e lista de opções não têm uso para isso,
 * e objetos já são vínculos indexados em `registro_relacionamento`.
 */
export const aceitaIndice = (tipo: TipoCampo) => tipo === 'texto' || ehNumerico(tipo) || ehData(tipo);

/** O tipo pode mudar mesmo com valores cadastrados? Só quando o valor guardado continua o mesmo. */
export const tipoCompativel = (de: TipoCampo, para: TipoCampo) => de === para || (ehNumerico(de) && ehNumerico(para));

export const LISTA_MOEDA = ['BRL', 'USD', 'EUR'] as const;

export type Moeda = (typeof LISTA_MOEDA)[number];

export const ROTULO_MOEDA: Record<Moeda, string> = { BRL: 'Real (R$)', USD: 'Dólar (US$)', EUR: 'Euro (€)' };

export const SIMBOLO_MOEDA: Record<Moeda, string> = { BRL: 'R$', USD: 'US$', EUR: '€' };

export const MAXIMO_CASA_DECIMAL = 6;

const formatoNumericoSchema = z.object({
  /** Casas decimais exibidas; `null` = automático. O valor guardado nunca é arredondado. */
  casas: z.number().int().min(0).max(MAXIMO_CASA_DECIMAL).nullable().default(null),
  moeda: z.enum(LISTA_MOEDA, 'Moeda inválida.').default('BRL'),
});

/** Chave de uma opção: um UUID gerado no servidor, como a chave do campo. Nunca muda nem é reaproveitada. */
export const CHAVE_OPCAO = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const formatoSchema = formatoNumericoSchema.extend({
  /**
   * Opções do campo, na ordem definida pelo dono: chave aleatória → texto. O registro guarda a
   * chave; o texto é ao mesmo tempo o valor e o que aparece. Renomear uma opção vale para todos
   * os registros que a usam.
   */
  rotuloPorOpcao: z.record(z.string().regex(CHAVE_OPCAO), z.string()).default({}),
  /** Bandeira de cada opção, nas que têm uma. Ausente ou ilegível não tira as opções do campo. */
  corPorOpcao: z.record(z.string(), z.enum(LISTA_COR)).catch({}),
});

/** Como o valor é exibido. Fica em `campo_entidade.configuracao` e vale para tabela, formulários e exportação. */
export type FormatoCampo = z.infer<typeof formatoSchema>;

export const FORMATO_PADRAO: FormatoCampo = { casas: null, moeda: 'BRL', rotuloPorOpcao: {}, corPorOpcao: {} };

/** A opção existe neste campo? */
export const ehOpcao = (formato: FormatoCampo, chave: unknown): chave is string => typeof chave === 'string' && Object.hasOwn(formato.rotuloPorOpcao, chave);

/** Cor da bandeira da opção, se ela tiver uma. */
export const corOpcao = ({ corPorOpcao }: FormatoCampo, chave: unknown): Cor | undefined =>
  typeof chave === 'string' && Object.hasOwn(corPorOpcao, chave) ? corPorOpcao[chave] : undefined;

/** Opções do campo no formato das listas de escolha da interface. */
export const listarOpcao = (formato: FormatoCampo) =>
  Object.entries(formato.rotuloPorOpcao).map(([valor, rotulo]) => ({ valor, rotulo, cor: corOpcao(formato, valor) }));

export const MAXIMO_OPCAO = 50;

/** Lê o formato guardado; ausente ou inválido vira o padrão. */
export function lerFormato(configuracao: string | null): FormatoCampo {
  try {
    return formatoSchema.parse(JSON.parse(configuracao ?? '{}'));
  } catch {
    return FORMATO_PADRAO;
  }
}

/**
 * Forma normalizada do nome (sem acentos, minúsculas, sem pontuação), usada só para
 * detectar nomes repetidos — "Cidade" e "cidade" contam como o mesmo nome.
 * Não é a identidade do campo: a chave é um UUID gerado no servidor.
 */
export function normalizarNome(nome: string) {
  return nome
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const campoSchema = z
  .object({
    /** ID do campo já existente (só na edição); ausente = campo novo. */
    id: z.string().nullish(),
    /** Como as condições desta entrada citam o campo: um novo ainda não tem chave. */
    uid: z.string().max(40).nullish(),
    nome: z.string('Informe o nome do campo.').trim().min(1, 'Todos os campos precisam de um nome.').max(150, 'Nome de campo muito longo (máx. 150).'),
    tipo: z.enum(LISTA_TIPO_CAMPO, 'Tipo de campo inválido.'),
    obrigatorio: z.boolean(),
    /** O valor não se repete entre os registros. Ignorado nos tipos sem índice (ver {@link aceitaIndice}). */
    unico: z.boolean().default(false),
    /** Filtros por este campo usam o índice. Campos únicos são sempre indexados. */
    indexado: z.boolean().default(false),
    Entidade_destino_id: z.string().nullish(),
    formato: formatoNumericoSchema.default(FORMATO_PADRAO),
    /** Opções, na ordem de exibição. `chave` só nas que já existem: a das novas é gerada no servidor. */
    lista_opcao: z
      .array(
        z.object({
          uid: z.string().max(40).nullish(),
          chave: z.string().max(36).nullish(),
          rotulo: z.string().trim().min(1, 'Preencha o texto de todas as opções.').max(100, 'Opção muito longa (máx. 100 caracteres).'),
          cor: z.enum(LISTA_COR, 'Cor inválida.').nullish(),
        })
      )
      .max(MAXIMO_OPCAO, `Máximo de ${MAXIMO_OPCAO} opções por campo.`)
      .default([]),
    /** `null` = as pessoas preenchem o campo. As condições citam campos e opções pelo `uid`. */
    calculo: calculoSchema.nullable().default(null),
  })
  .superRefine((campo, ctx) => {
    if (campo.tipo === 'relacionamento' && !campo.Entidade_destino_id)
      ctx.addIssue({ code: 'custom', message: `Escolha a entidade relacionada do campo "${campo.nome}".`, path: ['Entidade_destino_id'] });
    if (campo.tipo !== 'opcao') return;
    if (!campo.lista_opcao.length) ctx.addIssue({ code: 'custom', message: `Adicione pelo menos uma opção ao campo "${campo.nome}".`, path: ['lista_opcao'] });

    // O texto é o valor da opção: duas iguais não teriam como ser diferenciadas.
    const lista_rotulo = campo.lista_opcao.map((opcao) => comparavel(opcao.rotulo));
    const repetida = campo.lista_opcao.find((_, i) => lista_rotulo.indexOf(lista_rotulo[i]) !== i);

    if (repetida) ctx.addIssue({ code: 'custom', message: `O campo "${campo.nome}" tem mais de uma opção "${repetida.rotulo}".`, path: ['lista_opcao'] });
  });

/** Um campo como a tela o envia, já conferido. */
export type CampoInformado = z.output<typeof campoSchema>;

/** Nomes repetidos entre os campos visíveis. Campos ocultos não contam: um novo campo com o mesmo nome ganha outra identidade. */
function validarNomeUnico(entidade: { lista_campo: { nome: string }[] }, ctx: z.RefinementCtx) {
  const lista_nome = new Set<string>();

  entidade.lista_campo.forEach((campo, indice) => {
    const nome = normalizarNome(campo.nome);

    if (lista_nome.has(nome))
      ctx.addIssue({ code: 'custom', message: `Há mais de um campo com o nome "${campo.nome}".`, path: ['lista_campo', indice, 'nome'] });
    lista_nome.add(nome);
  });
}

const nomeEntidade = z.string('Informe o nome da entidade.').trim().min(1, 'Informe o nome da entidade.').max(150, 'Nome muito longo (máx. 150 caracteres).');
const descricaoEntidade = textoOpcional(2000, 'Descrição muito longa (máx. 2000 caracteres).');
const listaCampoSchema = z.array(campoSchema).min(1, 'A entidade precisa de pelo menos um campo.').max(100, 'Máximo de 100 campos.');

export const novaEntidadeSchema = z
  .object({ Espaco_trabalho_id: z.string('Área inválida.'), nome: nomeEntidade, descricao: descricaoEntidade, lista_campo: listaCampoSchema })
  .superRefine(validarNomeUnico);

export type NovaEntidadeInput = z.input<typeof novaEntidadeSchema>;

/**
 * Edição: `lista_campo` são os campos que continuam visíveis (existentes com `id`, novos sem);
 * `lista_excluir` são os IDs dos campos existentes que serão ocultados. Todo campo visível precisa
 * aparecer em uma das duas listas — assim uma tela desatualizada não oculta nada sem querer.
 */
export const edicaoEntidadeSchema = z
  .object({ nome: nomeEntidade, descricao: descricaoEntidade, lista_campo: listaCampoSchema, lista_excluir: z.array(z.string()).max(100) })
  .superRefine(validarNomeUnico);

export type EdicaoEntidadeInput = z.input<typeof edicaoEntidadeSchema>;
