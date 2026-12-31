import { type FormatoCampo, normalizarNome, type TipoCampo, tipoCompativel } from '@/lib/schemas/entidades';
import { condicaoSchema } from '@/lib/schemas/filtros';
import { LISTA_AVISO_PADRAO, listaRegraNotificacaoSchema, regraNotificacaoSchema } from '@/lib/schemas/notificacoes';
import { z } from 'zod';

/**
 * Fluxo entre duas entidades: cada registro da origem (uma venda) vira uma linha no destino (a
 * conferência dela). O dono define quando a linha é criada, quais colunas ela traz e o que
 * acontece com ela se o registro mudar. Quem aplica é `src/lib/fluxos.ts`.
 */

/** Quando a linha é criada. Em qualquer um, também dá para enviar à mão. */
export const LISTA_GATILHO = ['cadastro', 'regra', 'manual'] as const;

export type Gatilho = (typeof LISTA_GATILHO)[number];

export const ROTULO_GATILHO: Record<Gatilho, string> = {
  cadastro: 'Assim que for cadastrado',
  regra: 'Quando atender a uma regra',
  manual: 'Só quando alguém enviar',
};

/** Coluna de uma das duas entidades do fluxo. */
export type ColunaFluxo = {
  chave: string;
  nome: string;
  tipo: TipoCampo;
  formato: FormatoCampo;
  unico: boolean;
  /** Ninguém preenche: o valor sai de uma conta. */
  calculado: boolean;
  /** Entidade para a qual o objeto aponta. */
  destinoId: string | null;
  destinoNome: string | null;
};

type TipoColuna = Pick<ColunaFluxo, 'tipo' | 'unico' | 'calculado' | 'destinoId'>;

/**
 * A coluna do destino pode receber os valores desta coluna da origem? Listas de opções levam o texto
 * da opção: cada origem tem a sua lista, e todas podem cair na mesma coluna.
 */
export function aceitaColuna(destino: TipoColuna, origem: TipoColuna) {
  // O valor de uma coluna única não pode se repetir, e aqui quem escolhe os valores é a origem.
  if (destino.unico || destino.calculado) return false;
  if (origem.tipo === 'relacionamento' || destino.tipo === 'relacionamento') return origem.tipo === destino.tipo && origem.destinoId === destino.destinoId;
  if (origem.tipo === 'opcao' || origem.tipo === 'texto') return destino.tipo === 'texto' || destino.tipo === 'texto_longo';

  return tipoCompativel(origem.tipo, destino.tipo);
}

/** O fluxo pode preencher esta coluna com um valor fixo? Um objeto fixo poderia ser excluído, e um valor único não se repete. */
export const aceitaValorFixo = (coluna: Omit<TipoColuna, 'destinoId'>) => coluna.tipo !== 'relacionamento' && !coluna.unico && !coluna.calculado;

/** Nome da coluna criada para mostrar de qual entidade a linha veio. */
export const NOME_COLUNA_ORIGEM = 'Origem';

/** Limites do nome de uma coluna e do texto de uma opção (ver `campoSchema`). */
export const TAMANHO_COLUNA = 150;
export const TAMANHO_OPCAO = 100;

/**
 * Nomes para o que o fluxo vai criar, na ordem pedida. Os que já existem ganham um complemento:
 * "Situação" vira "Situação (Vendas)".
 */
export function nomearNovo(lista_nome: string[], complemento: string, lista_existente: string[], tamanho = TAMANHO_COLUNA) {
  const lista_usado = new Set(lista_existente.map(normalizarNome));

  return lista_nome.map((nome) => {
    for (let vez = 0; ; vez++) {
      const sufixo = vez ? ` (${complemento.slice(0, 40)}${vez > 1 ? ` ${vez}` : ''})` : '';
      const candidato = nome.slice(0, tamanho - sufixo.length) + sufixo;

      if (lista_usado.has(normalizarNome(candidato))) continue;

      lista_usado.add(normalizarNome(candidato));
      return candidato;
    }
  });
}

/** Duas entidades ligadas: o que muda na origem muda o destino. Por um fluxo ou por uma coluna que soma os registros da outra. */
export type ParFluxo = { origem: string; destino: string };

/** Com este par, uma mudança na origem voltaria a ela depois de passar pelas outras entidades? */
export function fechaCirculo(lista_par: ParFluxo[], { origem, destino }: ParFluxo) {
  /** Tudo o que se alcança a partir do destino. O laço passa também pelo que é acrescentado durante ele. */
  const lista_alcance = new Set([destino]);

  for (const entidade of lista_alcance) for (const par of lista_par) if (par.origem === entidade) lista_alcance.add(par.destino);

  return lista_alcance.has(origem);
}

/**
 * Por que estas duas entidades não podem ser ligadas por um fluxo novo, ou `null`.
 *
 * @param lista_soma Entidades ligadas por uma soma: podem ter também um fluxo, mas não no sentido contrário.
 */
export function impedimentoPar(lista_par: ParFluxo[], lista_soma: ParFluxo[], par: ParFluxo): string | null {
  if (par.origem === par.destino) return 'Escolha duas entidades diferentes.';
  if (lista_par.some(({ origem, destino }) => origem === par.origem && destino === par.destino))
    return 'Já existe um fluxo entre estas duas entidades. Altere o que já existe.';
  if (fechaCirculo(lista_par, par)) return 'Já existe um fluxo no sentido contrário. Os dois juntos criariam linhas sem fim.';

  return fechaCirculo([...lista_par, ...lista_soma], par)
    ? 'Uma coluna calculada já soma registros no sentido contrário. Com este fluxo, uma mudança levaria à outra sem fim.'
    : null;
}

const chaveSchema = z.string().max(36);
/** Valor fixo, normalizado como um valor padrão (`hoje+1`, chave da opção...). Vazio = a coluna fica vazia. */
const valorSchema = z.string().trim().max(500, 'Valor muito longo (máx. 500 caracteres).');
const valorPorChaveSchema = z.record(chaveSchema, valorSchema);

export const MAXIMO_MUDANCA = 20;

const configuracaoSchema = z.object({
  /** Colunas trazidas: chave no destino → chave na origem. */
  origemPorDestino: z.record(chaveSchema, chaveSchema),
  /** Coluna que mostra de onde a linha veio, e a opção deste fluxo nela. */
  rotulo: z.object({ chave: chaveSchema, opcao: chaveSchema }).nullable(),
  /** O que preencher nas outras colunas ao criar a linha. */
  inicialPorChave: valorPorChaveSchema,
  /** Gatilho `regra`: o registro precisa cumprir todas. */
  lista_condicao: z.array(condicaoSchema),
  /** Se uma destas colunas mudar na origem, estas passam a valer isto no destino. */
  lista_mudanca: z.array(z.object({ lista_chave: z.array(chaveSchema), valorPorChave: valorPorChaveSchema })),
  /** O que avisa quem vê o destino. Ausente = o dono ainda não definiu. As colunas são as da origem. Ilegível, não impede o fluxo de copiar. */
  lista_aviso: z.array(regraNotificacaoSchema).default(LISTA_AVISO_PADRAO).catch([]),
});

export type ConfiguracaoFluxo = z.infer<typeof configuracaoSchema>;

/** Lê `fluxo.configuracao`. Ilegível vira um fluxo que não traz nada, em vez de impedir a gravação dos registros. */
export function lerConfiguracaoFluxo(texto: string): ConfiguracaoFluxo {
  try {
    return configuracaoSchema.parse(JSON.parse(texto));
  } catch {
    return { origemPorDestino: {}, rotulo: null, inicialPorChave: {}, lista_condicao: [], lista_mudanca: [], lista_aviso: [] };
  }
}

/** Colunas do destino que, nas linhas do fluxo, só mudam pela origem. */
export const listarChaveTravada = ({ origemPorDestino, rotulo }: ConfiguracaoFluxo) => [...Object.keys(origemPorDestino), ...(rotulo ? [rotulo.chave] : [])];

/** Colunas do destino que a origem pode mudar: as trazidas e as que as regras de mudança alteram. */
export const listarChaveAcompanhada = (configuracao: ConfiguracaoFluxo) => [
  ...new Set([...listarChaveTravada(configuracao), ...configuracao.lista_mudanca.flatMap((regra) => Object.keys(regra.valorPorChave))]),
];

/** O que a tela envia ao criar ou editar um fluxo. */
export const fluxoSchema = z.object({
  Entidade_origem_id: z.string('Escolha de qual entidade vêm os registros.'),
  Entidade_destino_id: z.string('Escolha em qual entidade as linhas são criadas.'),
  gatilho: z.enum(LISTA_GATILHO, 'Escolha quando a linha é criada.'),
  lista_condicao: z.array(condicaoSchema).max(20, 'Máximo de 20 condições.'),
  /** `destino` nulo = criar a coluna no destino. */
  lista_coluna: z.array(z.object({ origem: chaveSchema, destino: chaveSchema.nullable() })).max(100),
  /** Coluna com o nome da origem (`destino` nulo = criar), ou `null` para não ter. */
  rotulo: z.object({ destino: chaveSchema.nullable() }).nullable(),
  inicialPorChave: valorPorChaveSchema,
  lista_mudanca: z
    .array(
      z.object({
        lista_chave: z.array(chaveSchema).min(1, 'Escolha quais colunas disparam cada regra de mudança.').max(100),
        valorPorChave: valorPorChaveSchema.refine((valorPorChave) => Object.keys(valorPorChave).length > 0, 'Diga o que cada regra de mudança altera.'),
      })
    )
    .max(MAXIMO_MUDANCA, `Máximo de ${MAXIMO_MUDANCA} regras de mudança.`),
  lista_aviso: listaRegraNotificacaoSchema,
  /** Criar também as linhas dos registros que já existem. */
  enviarExistente: z.boolean(),
});

export type FluxoEntrada = z.input<typeof fluxoSchema>;

export type FluxoValidado = z.output<typeof fluxoSchema>;
