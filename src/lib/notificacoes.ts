import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import type { LoteNotificacao, NotificacaoTela, ResumoNotificacao } from '@/components/notificacoes/tipos';
import type { Fluxo } from '@/lib/fluxos';
import { formatarNumero, formatarValor } from '@/lib/formatos';
import { formatarDataHora } from '@/lib/helpers';
import { type Banco, emPedaco, emTransacao } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import {
  type CampoEntidade,
  campoExibicao,
  chaveExibicao,
  lerDados,
  lerValores,
  listarCampo,
  rotuloRegistro,
  testeMudou,
  testeRegistro,
  type Valores,
} from '@/lib/registros';
import { type FormatoCampo, lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { MAXIMO_REGISTRO_FILTRO } from '@/lib/schemas/filtros';
import {
  type Categoria,
  type EventoNotificacao,
  LISTA_CATEGORIA,
  maisGrave,
  type MarcacaoNotificacao,
  type RegraNotificacao,
  regraNotificacaoSchema,
  tituloAutomatico,
} from '@/lib/schemas/notificacoes';
import { z } from 'zod';

/**
 * Notificações: avisam quem vê uma entidade do que aconteceu nela, conforme as regras do dono.
 *
 * - **Na transação do evento** (`aoCadastrar`, `aoEditar` e `apagarRegistro`, em `fluxos.ts`): se a
 *   gravação é desfeita, o aviso não existe.
 * - **Uma por ação e entidade:** enviar 500 registros gera uma notificação, não 500. Se a ação altera
 *   só alguns, cada um tem a sua, com o antes e o depois.
 * - **Quem recebe é calculado na leitura**, como todo acesso: quem perde o compartilhamento para de
 *   ver na hora. Quem só vê alguns campos não é avisado dos outros, nem de que uma regra sobre eles
 *   disparou.
 * - **Vista é por pessoa.** Enquanto ninguém viu a última notificação de um registro, a mudança
 *   seguinte da mesma pessoa toma o lugar dela: preencher dez células não gera dez avisos. A nova tem
 *   outro ID, então quem marcar a antiga como vista não deixa de ver a nova.
 * - **Prazo:** a leitura ignora as vencidas, e o próximo login as apaga. Não há rotina periódica.
 */

/** Tempo para juntar as mudanças seguidas de uma pessoa no mesmo registro. */
const JUNTAR_ATE = 10 * 60_000;

/** Registros de uma entidade que uma ação altera com um aviso para cada um. Acima disso, um só reúne todos. */
const MAXIMO_ALTERACAO = 20;

/** Tamanho de cada valor guardado: o aviso mostra o que mudou, não é uma cópia do registro. */
const TAMANHO_VALOR = 200;

const CORTE = '…';

const valorSchema = z.union([z.string(), z.number(), z.null()]);

const mudancaSchema = z.object({
  chave: z.string(),
  /** Como em `registro.dados`; nos objetos, o nome do registro escolhido. */
  de: valorSchema,
  para: valorSchema,
  /** ID do registro escolhido, nos objetos: dois podem ter o mesmo nome. */
  idDe: z.string().nullish(),
  idPara: z.string().nullish(),
});

const detalheSchema = z.object({
  /** Como o registro se chamava, e a coluna de onde veio o nome. */
  nome: z.string(),
  chaveNome: z.string().nullable(),
  lista_mudanca: z.array(mudancaSchema),
  /** Os registros, quando são vários: no máximo {@link MAXIMO_REGISTRO_FILTRO}, os mais recentes. */
  lista_id: z.array(z.string()),
  /** Regras que dispararam, da mais grave para a menos grave. */
  lista_regra: z.array(
    z.object({
      categoria: z.enum(LISTA_CATEGORIA),
      titulo: z.string(),
      /** Colunas alteradas que dispararam a regra. Só é avisado quem vê alguma. */
      lista_gatilho: z.array(z.string()),
      /** Colunas das condições. Só é avisado quem vê todas. */
      lista_exigida: z.array(z.string()),
    })
  ),
});

type Mudanca = z.infer<typeof mudancaSchema>;
type Detalhe = z.infer<typeof detalheSchema>;

type RegistroEvento = Valores & { id: bigint };

/** Regras de notificação da entidade, na ordem do dono. Uma ilegível é ignorada, em vez de impedir a gravação dos registros. */
export async function listarRegraNotificacao(entidadeId: bigint, db: Banco = prisma): Promise<RegraNotificacao[]> {
  const lista_regra = await db.regra_notificacao.findMany({ where: { Entidade_id: entidadeId }, orderBy: [{ ordem: 'asc' }, { id: 'asc' }] });

  return lista_regra.flatMap(({ evento, categoria, titulo, retencao, avisar_autor, configuracao }) => {
    const resultado = regraNotificacaoSchema.safeParse({ ...lerDados(configuracao), evento, categoria, titulo, retencao, avisarAutor: avisar_autor });

    return resultado.success ? [resultado.data] : [];
  });
}

// ---------------------------------------------------------------- gravar

/** Regra pronta para conferir numa entidade. */
type RegraAtiva = RegraNotificacao & {
  /** A coluna, desta entidade, conta para a regra? Sempre `true` fora da alteração. */
  conta: (chave: string) => boolean;
  cumpre: (registro: Valores) => boolean;
};

/** Registros criados ou excluídos por uma ação, numa entidade. */
type Grupo = {
  evento: EventoNotificacao;
  entidadeId: bigint;
  /** Fluxo que levou a ação até a entidade; `null` = foi nela mesma. */
  fluxo: Fluxo | null;
  lista_campo: CampoEntidade[];
  lista_ativa: RegraAtiva[];
  lista_disparada: Set<RegraAtiva>;
  total: number;
  lista_id: bigint[];
  primeiro: RegistroEvento | null;
};

type Alteracao = Pick<Grupo, 'entidadeId' | 'fluxo' | 'lista_campo' | 'lista_ativa'> & {
  lista_mudou: CampoEntidade[];
  anterior: Valores;
  atual: RegistroEvento;
};

/** Identifica o que uma ação fez numa entidade, pelo mesmo caminho. */
const chaveEvento = (evento: EventoNotificacao, entidadeId: bigint, fluxo: Fluxo | null) => `${evento}|${entidadeId}|${fluxo?.id ?? ''}`;

function cortar(valor: unknown): string | number | null {
  if (typeof valor === 'number') return valor;

  const texto = String(valor ?? '');

  if (!texto) return null;

  return texto.length > TAMANHO_VALOR ? texto.slice(0, TAMANHO_VALOR) + CORTE : texto;
}

/** Depois de juntar duas mudanças, a coluna voltou ao que era? De um texto cortado não dá para saber. */
const voltou = ({ de, para, idDe, idPara }: Mudanca) =>
  idDe !== undefined ? idDe === idPara : de === para && !(typeof de === 'string' && de.length > TAMANHO_VALOR);

/**
 * Junta o que uma ação causou nas entidades e, no fim, grava as notificações. Abra um por transação,
 * passe às funções de `fluxos.ts` e termine com `gravar`.
 *
 * @param usuarioId Quem fez a ação.
 */
export function abrirAviso(tx: Prisma.TransactionClient, usuarioId: bigint) {
  const regraPorEntidade = new Map<bigint, RegraNotificacao[]>();
  const ativaPorChave = new Map<string, Pick<Grupo, 'lista_campo' | 'lista_ativa'>>();
  const grupoPorChave = new Map<string, Grupo>();
  const lista_alteracao: Alteracao[] = [];

  /** Regras da entidade e do fluxo para um evento. Os campos só são lidos se houver alguma. */
  async function listarAtiva(evento: EventoNotificacao, entidadeId: bigint, fluxo: Fluxo | null, lista_campo?: CampoEntidade[]) {
    const chaveAtiva = chaveEvento(evento, entidadeId, fluxo);
    const existente = ativaPorChave.get(chaveAtiva);

    if (existente) return existente;

    const lista_regra = regraPorEntidade.get(entidadeId) ?? (await listarRegraNotificacao(entidadeId, tx));

    regraPorEntidade.set(entidadeId, lista_regra);

    // No fluxo, o dono escolhe colunas da origem: aqui valem as que as recebem.
    const origemPorDestino = fluxo?.configuracao.origemPorDestino ?? {};
    const lista_escolhida = [
      ...lista_regra.map((regra) => ({ regra, chaveDe: (chave: string) => chave })),
      ...(fluxo?.configuracao.lista_aviso ?? []).map((regra) => ({ regra, chaveDe: (chave: string) => origemPorDestino[chave] })),
    ].filter(({ regra }) => regra.evento === evento);
    const lista_campo_evento = lista_escolhida.length ? (lista_campo ?? (await listarCampo(entidadeId, tx))) : [];
    const ativa = {
      lista_campo: lista_campo_evento,
      lista_ativa: lista_escolhida.map(({ regra, chaveDe }): RegraAtiva => ({
        ...regra,
        conta: (chave) => evento !== 'alteracao' || !regra.lista_chave || regra.lista_chave.includes(chaveDe(chave)),
        cumpre: testeRegistro(regra.lista_condicao, lista_campo_evento),
      })),
    };

    ativaPorChave.set(chaveAtiva, ativa);

    return ativa;
  }

  async function abrirGrupo(evento: EventoNotificacao, entidadeId: bigint, fluxo: Fluxo | null, lista_campo?: CampoEntidade[]) {
    const chave = chaveEvento(evento, entidadeId, fluxo);
    const grupo = grupoPorChave.get(chave) ?? {
      evento,
      entidadeId,
      fluxo,
      ...(await listarAtiva(evento, entidadeId, fluxo, lista_campo)),
      lista_disparada: new Set<RegraAtiva>(),
      total: 0,
      lista_id: [],
      primeiro: null,
    };

    grupoPorChave.set(chave, grupo);

    return grupo;
  }

  function contar(grupo: Grupo, lista_registro: RegistroEvento[]) {
    if (!grupo.lista_ativa.length) return;

    const lista_id: bigint[] = [];

    for (const registro of lista_registro) {
      const lista_disparada = grupo.lista_ativa.filter((ativa) => ativa.cumpre(registro));

      if (!lista_disparada.length) continue;
      for (const ativa of lista_disparada) grupo.lista_disparada.add(ativa);

      grupo.primeiro ??= registro;
      lista_id.push(registro.id);
    }

    grupo.total += lista_id.length;
    grupo.lista_id = [...grupo.lista_id, ...lista_id.slice(-MAXIMO_REGISTRO_FILTRO)].slice(-MAXIMO_REGISTRO_FILTRO);
  }

  /** Registros que acabaram de ser criados. */
  async function cadastro(entidadeId: bigint, lista_campo: CampoEntidade[], lista_registro: RegistroEvento[], fluxo: Fluxo | null) {
    contar(await abrirGrupo('cadastro', entidadeId, fluxo, lista_campo), lista_registro);
  }

  /** Um registro que acabou de mudar. */
  async function alteracao(entidadeId: bigint, lista_campo: CampoEntidade[], anterior: Valores, atual: RegistroEvento, fluxo: Fluxo | null) {
    const mudou = testeMudou(lista_campo, anterior, atual);
    const lista_mudou = lista_campo.filter((campo) => mudou(campo.chave));

    if (!lista_mudou.length) return;

    const { lista_ativa } = await listarAtiva('alteracao', entidadeId, fluxo, lista_campo);

    if (lista_ativa.some((ativa) => lista_mudou.some((campo) => ativa.conta(campo.chave))))
      lista_alteracao.push({ entidadeId, fluxo, lista_campo, lista_ativa, lista_mudou, anterior, atual });
  }

  /** Registros que vão ser excluídos em seguida: depois não há mais o que ler deles. */
  async function exclusao(entidadeId: bigint, lista_id: bigint[], fluxo: Fluxo | null) {
    const grupo = await abrirGrupo('exclusao', entidadeId, fluxo);

    if (!grupo.lista_ativa.length) return;

    async function ler(lista: bigint[]) {
      const lista_registro = await tx.registro.findMany({
        where: { id: { in: lista } },
        select: { id: true, dados: true, lista_relacionamento: { select: { Campo_entidade_id: true, Registro_destino_id: true } } },
      });

      return lista_registro.map(({ id, dados, lista_relacionamento }) => ({ id, ...lerValores(dados, lista_relacionamento) }));
    }

    // Sem condições, todos contam: só o primeiro precisa ser lido, para dar nome ao aviso.
    if (grupo.lista_ativa.every((ativa) => !ativa.lista_condicao.length)) {
      contar(grupo, await ler(lista_id.slice(0, 1)));
      grupo.total += lista_id.length - 1;
      return;
    }

    for (const pedaco of emPedaco(lista_id)) contar(grupo, await ler(pedaco));
  }

  /** Valores de antes e de depois das colunas que mudaram. */
  async function descreverMudanca({ lista_mudou, anterior, atual }: Alteracao): Promise<Mudanca[]> {
    const lista_objeto = lista_mudou.filter((campo) => campo.tipo === 'relacionamento');
    const lista_id = lista_objeto.flatMap(({ id }) => [anterior, atual].flatMap(({ destinoPorCampo }) => destinoPorCampo.get(id) ?? []));
    const lista_registro = lista_id.length
      ? await tx.registro.findMany({ where: { id: { in: lista_id } }, select: { id: true, Entidade_id: true, dados: true } })
      : [];
    const exibicao = await chaveExibicao([...new Set(lista_registro.map((registro) => registro.Entidade_id))], tx);
    const nomePorId = new Map(lista_registro.map(({ id, Entidade_id, dados }) => [id, cortar(rotuloRegistro(id, dados, exibicao.get(Entidade_id)))]));

    return lista_mudou.map(({ id, chave, tipo }) => {
      if (tipo !== 'relacionamento') return { chave, de: cortar(anterior.dados[chave]), para: cortar(atual.dados[chave]) };

      const [de, para] = [anterior.destinoPorCampo.get(id), atual.destinoPorCampo.get(id)];

      return {
        chave,
        de: de ? (nomePorId.get(de) ?? null) : null,
        para: para ? (nomePorId.get(para) ?? null) : null,
        idDe: de?.toString() ?? null,
        idPara: para?.toString() ?? null,
      };
    });
  }

  /**
   * Se a última notificação do registro é uma mudança recente desta mesma pessoa e ninguém a viu, tira-a
   * do lugar: a nova conta as duas, do valor de antes da primeira ao de depois desta.
   */
  async function juntar(registroId: bigint, fluxo: Fluxo | null, lista_mudanca: Mudanca[]): Promise<Mudanca[]> {
    const ultima = await tx.notificacao.findFirst({
      where: { Registro_id: registroId, expira_em: { gt: new Date() } },
      orderBy: { id: 'desc' },
      select: {
        id: true,
        evento: true,
        Fluxo_id: true,
        Usuario_id: true,
        criado_em: true,
        detalhe: true,
        lista_leitura: { take: 1, select: { lida_em: true } },
      },
    });

    if (
      ultima?.evento !== 'alteracao' ||
      ultima.Usuario_id !== usuarioId ||
      ultima.Fluxo_id !== (fluxo?.id ?? null) ||
      ultima.lista_leitura.length ||
      ultima.criado_em.getTime() < Date.now() - JUNTAR_ATE
    )
      return lista_mudanca;

    await tx.notificacao.deleteMany({ where: { id: ultima.id } });

    const mudancaPorChave = new Map(lerDetalhe(ultima.detalhe).lista_mudanca.map((mudanca) => [mudanca.chave, mudanca]));

    for (const mudanca of lista_mudanca) {
      const primeira = mudancaPorChave.get(mudanca.chave) ?? mudanca;

      mudancaPorChave.set(mudanca.chave, { ...mudanca, de: primeira.de, idDe: primeira.idDe });
    }

    return [...mudancaPorChave.values()].filter((mudanca) => !voltou(mudanca));
  }

  type Disparo = { regra: RegraNotificacao; lista_gatilho: string[] };

  function montar(
    { evento, entidadeId, fluxo, lista_campo }: Pick<Grupo, 'evento' | 'entidadeId' | 'fluxo' | 'lista_campo'>,
    registro: RegistroEvento,
    lista_disparo: Disparo[],
    { total, ...resto }: Pick<Detalhe, 'lista_id' | 'lista_mudanca'> & { total: number }
  ): Prisma.notificacaoCreateManyInput {
    const gravidade = ({ regra }: Disparo) => LISTA_CATEGORIA.indexOf(regra.categoria);
    const chaveNome = campoExibicao(lista_campo);
    const momento = new Date();
    const detalhe: Detalhe = {
      nome: String(cortar(rotuloRegistro(registro.id, registro.dados, chaveNome))),
      chaveNome: chaveNome ?? null,
      lista_regra: lista_disparo
        .toSorted((a, b) => gravidade(b) - gravidade(a))
        .map(({ regra: { categoria, titulo, lista_condicao }, lista_gatilho }) => ({
          categoria,
          titulo,
          lista_gatilho,
          lista_exigida: [...new Set(lista_condicao.map((condicao) => condicao.chave))],
        })),
      ...resto,
    };

    return {
      Entidade_id: entidadeId,
      Fluxo_id: fluxo?.id ?? null,
      Registro_id: total === 1 && evento !== 'exclusao' ? registro.id : null,
      Usuario_id: usuarioId,
      evento,
      categoria: detalhe.lista_regra[0].categoria,
      avisar_autor: lista_disparo.some(({ regra }) => regra.avisarAutor),
      total,
      detalhe: JSON.stringify(detalhe),
      criado_em: momento,
      // Várias regras: fica pelo maior prazo, para não sumir antes do que alguma pediu.
      expira_em: new Date(momento.getTime() + Math.max(...lista_disparo.map(({ regra }) => regra.retencao)) * 3_600_000),
    };
  }

  /** @returns `null` se, somada às mudanças anteriores, ela não dispara nada: a pessoa desfez o que tinha feito. */
  async function montarAlteracao(item: Alteracao) {
    const { fluxo, lista_campo, lista_ativa, atual } = item;
    const posicao = ({ chave }: Mudanca) => lista_campo.findIndex((campo) => campo.chave === chave);
    const lista_mudanca = (await juntar(atual.id, fluxo, await descreverMudanca(item))).toSorted((a, b) => posicao(a) - posicao(b));
    const lista_disparo = lista_ativa
      .filter((ativa) => ativa.cumpre(atual))
      .map((regra) => ({ regra, lista_gatilho: lista_mudanca.map((mudanca) => mudanca.chave).filter(regra.conta) }))
      .filter((disparo) => disparo.lista_gatilho.length);

    if (!lista_disparo.length) return null;

    const lista_contada = new Set(lista_disparo.flatMap((disparo) => disparo.lista_gatilho));
    // Num fluxo, mostra também o que as regras dele mudaram por causa disso: "Situação: Conferida → Não conferida".
    const mostrar = ({ chave }: Mudanca) => lista_contada.has(chave) || (!!fluxo && !Object.hasOwn(fluxo.configuracao.origemPorDestino, chave));

    return montar({ ...item, evento: 'alteracao' }, atual, lista_disparo, { total: 1, lista_id: [], lista_mudanca: lista_mudanca.filter(mostrar) });
  }

  /** Colunas que fazem a regra disparar para este registro. */
  const listarGatilho = (regra: RegraAtiva, { atual, lista_mudou }: Alteracao) =>
    regra.cumpre(atual) ? lista_mudou.map((campo) => campo.chave).filter(regra.conta) : [];

  /** Um aviso para muitos registros alterados de uma vez, como as dívidas de 300 pagamentos excluídos. Sem o antes e o depois de cada um. */
  function montarVarios(lista_item: Alteracao[]) {
    const [primeiro] = lista_item;
    const lista_disparo = primeiro.lista_ativa
      .map((regra) => ({ regra, lista_gatilho: [...new Set(lista_item.flatMap((item) => listarGatilho(regra, item)))] }))
      .filter((disparo) => disparo.lista_gatilho.length);

    return montar({ ...primeiro, evento: 'alteracao' }, primeiro.atual, lista_disparo, {
      total: lista_item.length,
      lista_id: lista_item.slice(-MAXIMO_REGISTRO_FILTRO).map((item) => item.atual.id.toString()),
      lista_mudanca: [],
    });
  }

  async function gravar() {
    const lista_nova = [...grupoPorChave.values()].flatMap((grupo) => {
      const { primeiro, total, lista_id, lista_disparada } = grupo;

      if (!primeiro) return [];

      return montar(
        grupo,
        primeiro,
        [...lista_disparada].map((regra) => ({ regra, lista_gatilho: [] })),
        { total, lista_id: total > 1 && grupo.evento !== 'exclusao' ? lista_id.map(String) : [], lista_mudanca: [] }
      );
    });

    for (const lista_todo of Map.groupBy(lista_alteracao, (item) => chaveEvento('alteracao', item.entidadeId, item.fluxo)).values()) {
      const lista_item =
        lista_todo.length > MAXIMO_ALTERACAO ? lista_todo.filter((item) => item.lista_ativa.some((regra) => listarGatilho(regra, item).length)) : lista_todo;

      if (lista_item.length > MAXIMO_ALTERACAO) {
        lista_nova.push(montarVarios(lista_item));
        continue;
      }

      for (const item of lista_item) {
        const nova = await montarAlteracao(item);

        if (nova) lista_nova.push(nova);
      }
    }

    if (lista_nova.length) await tx.notificacao.createMany({ data: lista_nova });
  }

  return { usuarioId, cadastro, alteracao, exclusao, gravar };
}

export type Aviso = ReturnType<typeof abrirAviso>;

// ---------------------------------------------------------------- ler

function lerDetalhe(texto: string): Detalhe {
  const resultado = detalheSchema.safeParse(lerDados(texto));

  return resultado.success ? resultado.data : { nome: '', chaveNome: null, lista_mudanca: [], lista_id: [], lista_regra: [] };
}

/** O que a pessoa vê das notificações de uma entidade. */
type Acesso = {
  nome: string;
  areaId: bigint;
  areaNome: string;
  /** A área é dela. */
  minha: boolean;
  /** Colunas que ela vê; `null` = todas. */
  lista_chave: Set<string> | null;
};

/**
 * Entidades de que a pessoa é avisada, entre estas: as das áreas dela e as que recebeu, inclusive por
 * um formulário (só as colunas dele). Quem apenas pesquisa a entidade por um campo de objeto não é
 * avisado do que acontece nela.
 */
async function listarAcesso(usuarioId: bigint, lista_id: bigint[]): Promise<Map<bigint, Acesso>> {
  if (!lista_id.length) return new Map();

  const recebido = { some: { Usuario_id: usuarioId } };
  const lista_entidade = await prisma.entidade.findMany({
    where: {
      id: { in: lista_id },
      OR: [
        { espaco_trabalho: { OR: [{ Usuario_criador_id: usuarioId }, { lista_membro: recebido }] } },
        { lista_compartilhamento: recebido },
        { lista_formulario: { some: { lista_compartilhamento: recebido } } },
      ],
    },
    select: {
      id: true,
      nome: true,
      Espaco_trabalho_id: true,
      espaco_trabalho: { select: { nome: true, Usuario_criador_id: true, lista_membro: { where: { Usuario_id: usuarioId }, select: { id: true } } } },
      lista_compartilhamento: { where: { Usuario_id: usuarioId }, select: { id: true } },
      lista_formulario: { where: { lista_compartilhamento: recebido }, select: { lista_campo: { select: { campo_entidade: { select: { chave: true } } } } } },
    },
  });

  return new Map(
    lista_entidade.flatMap(({ id, nome, Espaco_trabalho_id: areaId, espaco_trabalho, lista_compartilhamento, lista_formulario }): [bigint, Acesso][] => {
      // O Prisma lê cada relação numa consulta: excluídos entre uma e outra, a área e os campos vêm nulos.
      if (!espaco_trabalho) return [];

      const minha = espaco_trabalho.Usuario_criador_id === usuarioId;
      const completo = minha || espaco_trabalho.lista_membro.length > 0 || lista_compartilhamento.length > 0;
      const lista_chave = completo
        ? null
        : new Set(lista_formulario.flatMap(({ lista_campo }) => lista_campo.flatMap(({ campo_entidade }) => campo_entidade?.chave ?? [])));

      return [[id, { nome, areaId, areaNome: espaco_trabalho.nome, minha, lista_chave }]];
    })
  );
}

/** Entidades com alguma notificação dentro do prazo. */
async function listarEntidadeAvisada() {
  const lista_grupo = await prisma.notificacao.groupBy({ by: ['Entidade_id'], where: { expira_em: { gt: new Date() } } });

  return lista_grupo.map((grupo) => grupo.Entidade_id);
}

/** Tira do detalhe o que a pessoa não pode ver. `null` = ela não é avisada deste evento. */
function filtrarDetalhe(detalhe: Detalhe, { lista_chave }: Acesso): (Omit<Detalhe, 'nome'> & { nome: string | null }) | null {
  if (!lista_chave) return detalhe.lista_regra.length ? detalhe : null;

  const lista_regra = detalhe.lista_regra.filter(
    ({ lista_gatilho, lista_exigida }) =>
      lista_exigida.every((chave) => lista_chave.has(chave)) && (!lista_gatilho.length || lista_gatilho.some((chave) => lista_chave.has(chave)))
  );

  if (!lista_regra.length) return null;

  return {
    ...detalhe,
    lista_regra,
    nome: detalhe.chaveNome && lista_chave.has(detalhe.chaveNome) ? detalhe.nome : null,
    lista_mudanca: detalhe.lista_mudanca.filter((mudanca) => lista_chave.has(mudanca.chave)),
  };
}

/** As que a pessoa ainda não viu e que são para ela, nestas entidades. */
const sqlNaoVista = (usuarioId: bigint, lista_id_entidade: bigint[]) => Prisma.sql`
  FROM notificacao n
  LEFT JOIN leitura_notificacao l ON l.Notificacao_id = n.id AND l.Usuario_id = ${usuarioId}
  WHERE n.Entidade_id IN (${Prisma.join(lista_id_entidade)})
    AND n.expira_em > ${new Date()}
    AND (n.Usuario_id <> ${usuarioId} OR n.avisar_autor = 1)
    AND l.Notificacao_id IS NULL`;

/** Quantas são conferidas uma a uma para quem só vê algumas colunas. A tela mostra "99+" bem antes. */
const MAXIMO_CONFERIDA = 1_000;

/** Quantas notificações a pessoa ainda não viu em cada entidade, e a mais grave delas. */
export async function resumirNotificacao(usuarioId: bigint): Promise<ResumoNotificacao> {
  const acessoPorEntidade = await listarAcesso(usuarioId, await listarEntidadeAvisada());
  const lista_completa = [...acessoPorEntidade].flatMap(([id, acesso]) => (acesso.lista_chave ? [] : [id]));
  const lista_parcial = [...acessoPorEntidade].flatMap(([id, acesso]) => (acesso.lista_chave ? [id] : []));
  const sinalPorEntidade: ResumoNotificacao['sinalPorEntidade'] = {};
  let ultima = BigInt(0);

  function somar(entidadeId: bigint, categoria: Categoria, total: number, id: bigint) {
    const { areaId, minha } = acessoPorEntidade.get(entidadeId)!;
    const sinal = sinalPorEntidade[entidadeId.toString()];

    sinalPorEntidade[entidadeId.toString()] = {
      total: (sinal?.total ?? 0) + total,
      categoria: maisGrave([categoria, ...(sinal ? [sinal.categoria] : [])]),
      ultima: (sinal && BigInt(sinal.ultima) > id ? sinal.ultima : id).toString(),
      areaId: areaId.toString(),
      minha,
    };
    if (id > ultima) ultima = id;
  }

  if (lista_completa.length) {
    const lista_linha = await prisma.$queryRaw<{ Entidade_id: bigint; categoria: Categoria; total: bigint; ultima: bigint }[]>`
      SELECT n.Entidade_id, n.categoria, COUNT(*) AS total, MAX(n.id) AS ultima ${sqlNaoVista(usuarioId, lista_completa)} GROUP BY n.Entidade_id, n.categoria`;

    for (const linha of lista_linha) somar(BigInt(linha.Entidade_id), linha.categoria, Number(linha.total), BigInt(linha.ultima));
  }

  if (lista_parcial.length) {
    const lista_linha = await prisma.$queryRaw<{ id: bigint; Entidade_id: bigint; detalhe: string }[]>`
      SELECT n.id, n.Entidade_id, n.detalhe ${sqlNaoVista(usuarioId, lista_parcial)} ORDER BY n.id DESC LIMIT ${MAXIMO_CONFERIDA}`;

    for (const linha of lista_linha) {
      const entidadeId = BigInt(linha.Entidade_id);
      const detalhe = filtrarDetalhe(lerDetalhe(linha.detalhe), acessoPorEntidade.get(entidadeId)!);

      if (detalhe) somar(entidadeId, detalhe.lista_regra[0].categoria, 1, BigInt(linha.id));
    }
  }

  return { sinalPorEntidade, ultima: ultima.toString() };
}

type ColunaAviso = { nome: string; tipo: TipoCampo; formato: FormatoCampo };

/** Valores de antes e de depois como texto, no formato atual da coluna. */
function formatarMudanca({ de, para, idDe, idPara }: Mudanca, { tipo, formato }: ColunaAviso) {
  const texto = (valor: Mudanca['de']) => (valor === null ? '' : tipo === 'relacionamento' ? String(valor) : formatarValor(tipo, valor, formato));
  const [antes, depois] = [texto(de), texto(para)];

  if (antes !== depois || !antes) return { de: antes, para: depois };
  // Ficaram iguais na tela: dois registros de mesmo nome, ou uma diferença além das casas decimais exibidas.
  if (tipo === 'relacionamento') return { de: `${antes} (#${idDe})`, para: `${depois} (#${idPara})` };
  if (typeof de !== 'number' || typeof para !== 'number') return { de: antes, para: depois };

  const exato = { ...formato, casas: null };

  return { de: formatarNumero(tipo, de, exato), para: formatarNumero(tipo, para, exato) };
}

const VERBO_EVENTO: Record<EventoNotificacao, string> = { cadastro: 'adicionou', alteracao: 'alterou', exclusao: 'excluiu' };

/** Notificações lidas do banco a cada vez, ao montar uma lista. */
const PEDACO = 200;

/** E no total: quem quase não vê as colunas que mudam faria a lista percorrer tudo o que está guardado. */
const MAXIMO_LIDA = 5_000;

export type FiltroNotificacao = {
  entidadeId?: bigint;
  soNova?: boolean;
  categoria?: Categoria | null;
  /** Só as mais antigas ou mais novas que este ID. */
  antes?: bigint | null;
  depois?: bigint | null;
};

/** Notificações da pessoa, da mais nova à mais antiga. Com `proxima`, a lista continua de onde parou. */
export async function listarNotificacao(
  usuarioId: bigint,
  { entidadeId, soNova = false, categoria = null, antes = null, depois = null }: FiltroNotificacao,
  limite: number
): Promise<LoteNotificacao> {
  const acessoPorEntidade = await listarAcesso(usuarioId, entidadeId ? [entidadeId] : await listarEntidadeAvisada());
  const lista_id_completa = [...acessoPorEntidade].flatMap(([id, acesso]) => (acesso.lista_chave ? [] : [id]));
  // Quem só vê algumas colunas pode ver a notificação numa categoria menos grave que a gravada, nunca mais.
  const daCategoria: Prisma.notificacaoWhereInput | null = categoria && {
    OR: [
      { categoria, Entidade_id: { in: lista_id_completa } },
      { categoria: { in: LISTA_CATEGORIA.slice(LISTA_CATEGORIA.indexOf(categoria)) }, Entidade_id: { notIn: lista_id_completa } },
    ],
  };
  const lerPedaco = (cursor: bigint | null) =>
    prisma.notificacao.findMany({
      where: {
        Entidade_id: { in: [...acessoPorEntidade.keys()] },
        expira_em: { gt: new Date() },
        AND: [{ OR: [{ Usuario_id: { not: usuarioId } }, { avisar_autor: true }] }, ...(daCategoria ? [daCategoria] : [])],
        id: { ...(cursor && { lt: cursor }), ...(depois && { gt: depois }) },
        ...(soNova && { lista_leitura: { none: { Usuario_id: usuarioId } } }),
      },
      orderBy: { id: 'desc' },
      take: PEDACO,
      select: {
        id: true,
        Entidade_id: true,
        Registro_id: true,
        Usuario_id: true,
        evento: true,
        total: true,
        detalhe: true,
        criado_em: true,
        expira_em: true,
        autor: { select: { nome: true } },
        fluxo: { select: { origem: { select: { nome: true } } } },
        lista_leitura: { where: { Usuario_id: usuarioId }, select: { lida_em: true } },
      },
    });
  type Linha = Awaited<ReturnType<typeof lerPedaco>>[number];
  const lista_linha: { linha: Linha; detalhe: NonNullable<ReturnType<typeof filtrarDetalhe>> }[] = [];
  let proxima: bigint | null = null;

  // O que a pessoa pode ver, e com qual categoria, só se sabe depois de ler: busca até encher a lista.
  for (let cursor = antes, totalLido = 0; acessoPorEntidade.size;) {
    const pedaco = await lerPedaco(cursor);

    for (const linha of pedaco) {
      const detalhe = filtrarDetalhe(lerDetalhe(linha.detalhe), acessoPorEntidade.get(linha.Entidade_id)!);

      if (detalhe && (!categoria || detalhe.lista_regra[0].categoria === categoria)) lista_linha.push({ linha, detalhe });
    }

    if (lista_linha.length > limite) {
      proxima = lista_linha[limite - 1].linha.id;
      break;
    }
    if (pedaco.length < PEDACO) break;

    cursor = pedaco[pedaco.length - 1].id;
    totalLido += pedaco.length;

    if (totalLido >= MAXIMO_LIDA) {
      proxima = cursor;
      break;
    }
  }

  const lista_visivel = lista_linha.slice(0, limite);
  const lista_chave = [...new Set(lista_visivel.flatMap(({ detalhe }) => detalhe.lista_mudanca.map((mudanca) => mudanca.chave)))];
  const lista_campo = lista_chave.length
    ? await prisma.campo_entidade.findMany({
        where: { chave: { in: lista_chave }, excluido_em: null },
        select: { chave: true, nome: true, tipo: true, configuracao: true },
      })
    : [];
  const colunaPorChave = new Map(
    lista_campo.map(({ chave, nome, tipo, configuracao }): [string, ColunaAviso] => [
      chave,
      { nome, tipo: tipo as TipoCampo, formato: lerFormato(configuracao) },
    ])
  );

  return {
    lista_notificacao: lista_visivel.map(({ linha, detalhe }): NotificacaoTela => {
      const { nome, areaId, areaNome } = acessoPorEntidade.get(linha.Entidade_id)!;
      const evento = linha.evento as EventoNotificacao;
      const [regra] = detalhe.lista_regra;
      const objeto =
        linha.total > 1
          ? `${linha.total.toLocaleString('pt-BR')} registros`
          : (detalhe.nome ?? (linha.Registro_id ? `Registro #${linha.Registro_id}` : 'um registro'));

      return {
        id: linha.id.toString(),
        evento,
        categoria: regra.categoria,
        titulo: regra.titulo || tituloAutomatico(evento, linha.total, linha.fluxo?.origem?.nome ?? null),
        descricao: `${linha.Usuario_id === usuarioId ? 'Você' : linha.autor.nome} ${VERBO_EVENTO[evento]} ${objeto}`,
        lista_mudanca: detalhe.lista_mudanca.flatMap((mudanca) => {
          const coluna = colunaPorChave.get(mudanca.chave);

          return coluna ? [{ chave: mudanca.chave, coluna: coluna.nome, ...formatarMudanca(mudanca, coluna) }] : [];
        }),
        lista_registro: linha.Registro_id ? [linha.Registro_id.toString()] : detalhe.lista_id,
        entidadeId: linha.Entidade_id.toString(),
        entidadeNome: nome,
        areaId: areaId.toString(),
        areaNome,
        quando: formatarDataHora(linha.criado_em),
        ate: formatarDataHora(linha.expira_em),
        vista: linha.lista_leitura.length > 0,
      };
    }),
    proxima: proxima?.toString() ?? null,
  };
}

// ---------------------------------------------------------------- marcar e apagar

/**
 * Marca como vistas: estas, ou todas até a mais recente que a pessoa tinha na tela. Uma que chegou
 * depois disso continua como não vista.
 */
export async function marcarVista(usuarioId: bigint, pedido: MarcacaoNotificacao) {
  const lista_pedida = !('lista_id' in pedido) && pedido.entidadeId ? [pedido.entidadeId] : await listarEntidadeAvisada();
  const lista_id_entidade = [...(await listarAcesso(usuarioId, lista_pedida)).keys()];

  if (!lista_id_entidade.length) return;

  const alcance = 'lista_id' in pedido ? Prisma.sql`n.id IN (${Prisma.join(pedido.lista_id)})` : Prisma.sql`n.id <= ${pedido.ate}`;
  // Lê antes e grava pelos IDs: um INSERT ... SELECT travaria as notificações que estão sendo gravadas.
  const lista_linha = await prisma.$queryRaw<{ id: bigint }[]>`SELECT n.id ${sqlNaoVista(usuarioId, lista_id_entidade)} AND ${alcance}`;

  // Em transação só para repetir: alguém pode estar substituindo uma destas neste instante (ver `juntar`).
  for (const pedaco of emPedaco(lista_linha))
    await emTransacao((tx) =>
      tx.leitura_notificacao.createMany({
        data: pedaco.map((linha) => ({ Notificacao_id: BigInt(linha.id), Usuario_id: usuarioId })),
        // Já marcada em outra aba, ou apagada neste instante.
        skipDuplicates: true,
      })
    );
}

/** Vencidas apagadas por vez: o resto sai no login seguinte. */
const MAXIMO_LIMPEZA = 10_000;

/** Apaga as notificações vencidas, que a leitura já ignora. */
export async function limparNotificacao() {
  // Lê antes e apaga pelos IDs: um DELETE por data esperaria as gravações em andamento.
  const lista_vencida = await prisma.notificacao.findMany({ where: { expira_em: { lt: new Date() } }, select: { id: true }, take: MAXIMO_LIMPEZA });

  for (const pedaco of emPedaco(lista_vencida)) await prisma.notificacao.deleteMany({ where: { id: { in: pedaco.map(({ id }) => id) } } });
}
