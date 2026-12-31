import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import type { FluxoEntidade } from '@/components/registros/tipos';
import { calcular } from '@/lib/calculos';
import { agora } from '@/lib/datas';
import { indexarNovo, indexarRegistro, refazerIndice, reindexarCalculo, temIndice } from '@/lib/indices';
import { type Banco, disputar, emPedaco, emPedacoTexto, ErroIntegridade, listarVinculoRecebido, travarEntidade } from '@/lib/integridade';
import type { Aviso } from '@/lib/notificacoes';
import { prisma } from '@/lib/prisma';
import {
  aplicarMudanca,
  type CampoEntidade,
  criarVinculo,
  gravarVinculo,
  lerDados,
  lerValores,
  listarCampo,
  type Mudanca,
  testeMudou,
  testeRegistro,
  travarRegistro,
  type Valores,
} from '@/lib/registros';
import { lerCalculo } from '@/lib/schemas/calculos';
import { ehOpcao, lerFormato, type TipoCampo, tipoCompativel } from '@/lib/schemas/entidades';
import { type ColunaFluxo, type Gatilho, lerConfiguracaoFluxo, listarChaveTravada } from '@/lib/schemas/fluxos';
import type { ValorRegistro } from '@/lib/schemas/registros';
import { resolverPadrao } from '@/lib/schemas/regras';
import { listarSoma, type Soma, somarRegistro } from '@/lib/somas';

/**
 * O que uma mudança num registro causa nas outras entidades. São dois caminhos:
 *
 * - **fluxos:** cada registro da origem vira uma linha no destino, uma para uma;
 * - **somas:** uma coluna do destino guarda o total dos registros que apontam para cada linha dele.
 *
 * Valem para os dois:
 *
 * - **Cópia, não consulta.** O resultado fica gravado no destino, na mesma transação em que a origem
 *   muda. Para o destino é um valor como outro qualquer: filtros, ordem, resumos, formatação e
 *   exportação funcionam sem saber de onde ele veio.
 * - **Travas na direção da mudança.** Sempre a origem antes do destino. Como fluxos e somas não formam
 *   ciclo, duas gravações nunca esperam uma pela outra. Criar ou mudar um deles exige as duas
 *   entidades em modo exclusivo; por isso eles não mudam durante uma gravação.
 * - **Tudo o que muda passa por aqui**, tenha fluxo e soma ou não: é daqui que saem as notificações de
 *   cada entidade alcançada (`aviso`, em `notificacoes.ts`).
 *
 * Nos fluxos, o banco garante uma linha por registro (chave primária de `fluxo_registro`) e que o
 * registro de origem não some enquanto a linha dele existir (RESTRICT).
 */

const selecaoFluxo = {
  id: true,
  Entidade_origem_id: true,
  Entidade_destino_id: true,
  gatilho: true,
  configuracao: true,
  origem: { select: { nome: true } },
  destino: { select: { nome: true } },
} satisfies Prisma.fluxoSelect;

export async function listarFluxo(db: Banco, where: Prisma.fluxoWhereInput) {
  const lista_fluxo = await db.fluxo.findMany({ where, orderBy: { id: 'asc' }, select: selecaoFluxo });

  return lista_fluxo.map((fluxo) => ({ ...fluxo, gatilho: fluxo.gatilho as Gatilho, configuracao: lerConfiguracaoFluxo(fluxo.configuracao) }));
}

export type Fluxo = Awaited<ReturnType<typeof listarFluxo>>[number];

/** "Vendas → Conferência", para as mensagens. */
export const nomearFluxo = (fluxo: Pick<Fluxo, 'origem' | 'destino'>) => `${fluxo.origem.nome} → ${fluxo.destino.nome}`;

export const paraColuna = ({
  chave,
  nome,
  tipo,
  formato,
  unico,
  calculo,
  Entidade_destino_id,
  destinoNome,
}: Omit<CampoEntidade, 'lista_atributo'>): ColunaFluxo => ({
  chave,
  nome,
  tipo,
  formato,
  unico,
  calculado: !!calculo,
  destinoId: Entidade_destino_id?.toString() ?? null,
  destinoNome,
});

/** Fluxos que chegam e que saem da entidade, para a tela de registros. */
export async function listarFluxoEntidade(entidadeId: bigint, db: Banco = prisma): Promise<FluxoEntidade> {
  const lista_fluxo = await listarFluxo(db, { OR: [{ Entidade_origem_id: entidadeId }, { Entidade_destino_id: entidadeId }] });

  return {
    lista_entrada: lista_fluxo
      .filter((fluxo) => fluxo.Entidade_destino_id === entidadeId)
      .map((fluxo) => ({ id: fluxo.id.toString(), nome: fluxo.origem.nome, lista_chave: listarChaveTravada(fluxo.configuracao) })),
    lista_saida: lista_fluxo.filter((fluxo) => fluxo.Entidade_origem_id === entidadeId).map((fluxo) => ({ id: fluxo.id.toString(), nome: fluxo.destino.nome })),
  };
}

// ---------------------------------------------------------------- o que a linha recebe

/** Um fluxo pronto para gravar: o destino já travado e as colunas das duas entidades. */
type Ligacao = { fluxo: Fluxo; origemPorChave: Map<string, CampoEntidade>; destinoPorChave: Map<string, CampoEntidade>; lista_campo_destino: CampoEntidade[] };

const porChave = (lista_campo: CampoEntidade[]) => new Map(lista_campo.map((campo) => [campo.chave, campo]));

async function ligar(
  tx: Prisma.TransactionClient,
  fluxo: Fluxo,
  lista_campo_origem: CampoEntidade[],
  modo: 'compartilhada' | 'exclusiva' = 'compartilhada'
): Promise<Ligacao> {
  await travarEntidade(tx, fluxo.Entidade_destino_id, modo);

  const lista_campo_destino = await listarCampo(fluxo.Entidade_destino_id, tx);

  return { fluxo, origemPorChave: porChave(lista_campo_origem), destinoPorChave: porChave(lista_campo_destino), lista_campo_destino };
}

/** Valor de uma coluna da origem como ele fica no destino. Listas de opções levam o texto da opção. */
function copiarValor({ tipo, formato }: CampoEntidade, valor: unknown): ValorRegistro {
  if (tipo === 'opcao') return ehOpcao(formato, valor) ? formato.rotuloPorOpcao[valor] : null;

  return (valor as ValorRegistro | undefined) ?? null;
}

/** As colunas trazidas, com os valores atuais do registro de origem. */
function copiar({ fluxo: { configuracao }, origemPorChave, destinoPorChave }: Ligacao, origem: Valores): Mudanca {
  const copia: Mudanca = { valorPorChave: {}, destinoPorCampo: new Map() };

  for (const [chave, chaveOrigem] of Object.entries(configuracao.origemPorDestino)) {
    const de = origemPorChave.get(chaveOrigem);
    const para = destinoPorChave.get(chave);

    if (!de || !para) continue;
    if (de.tipo === 'relacionamento') copia.destinoPorCampo.set(para.id, origem.destinoPorCampo.get(de.id) ?? null);
    else copia.valorPorChave[chave] = copiarValor(de, origem.dados[chaveOrigem]);
  }

  if (configuracao.rotulo) copia.valorPorChave[configuracao.rotulo.chave] = configuracao.rotulo.opcao;

  return copia;
}

/** Valores fixos definidos no fluxo, com "hoje" e "agora" contados no momento informado. */
function resolverFixo({ destinoPorChave }: Ligacao, fixoPorChave: Record<string, string>, momento: Date): Mudanca {
  const momentoLocal = agora(momento);

  return {
    valorPorChave: Object.fromEntries(
      Object.entries(fixoPorChave).flatMap(([chave, valor]) => {
        const campo = destinoPorChave.get(chave);

        return campo ? [[chave, resolverPadrao(campo.tipo, valor, momentoLocal)]] : [];
      })
    ),
    destinoPorCampo: new Map(),
  };
}

/** O registro deve virar uma linha sozinho, sem ninguém enviar? */
function testeGatilho({ gatilho, configuracao: { lista_condicao } }: Fluxo, lista_campo: CampoEntidade[]): (registro: Valores) => boolean {
  // Uma regra sem condições não diz nada: nenhum registro é enviado sozinho por ela.
  if (gatilho !== 'regra' || !lista_condicao.length) return () => gatilho === 'cadastro';

  return testeRegistro(lista_condicao, lista_campo);
}

// ---------------------------------------------------------------- criar linhas

/** Quem criou e alterou o registro, e quando. A linha criada a partir dele herda tudo isso. */
type Autoria = { criado_em: Date; atualizado_em: Date; Usuario_criador_id: bigint; Usuario_atualizador_id: bigint };

export type RegistroNovo = Valores & Autoria & { id: bigint };

const autoriaDe = (usuarioId: bigint, momento = new Date()): Autoria => ({
  criado_em: momento,
  atualizado_em: momento,
  Usuario_criador_id: usuarioId,
  Usuario_atualizador_id: usuarioId,
});

async function criarLinha(tx: Prisma.TransactionClient, aviso: Aviso, ligacao: Ligacao, lista_origem: RegistroNovo[]) {
  const { fluxo, lista_campo_destino } = ligacao;
  const lista_preparada = lista_origem.map((origem) => {
    const preenchido = aplicarMudanca(
      aplicarMudanca({ dados: {}, destinoPorCampo: new Map() }, resolverFixo(ligacao, fluxo.configuracao.inicialPorChave, origem.criado_em)),
      copiar(ligacao, origem)
    );
    const valores: Valores = { ...preenchido, dados: calcular(lista_campo_destino, preenchido.dados) };

    return { origem, valores, texto: JSON.stringify(valores.dados) };
  });

  for (const pedaco of emPedacoTexto(lista_preparada)) {
    const lista_id = await tx.$queryRaw<{ id: bigint }[]>`
      INSERT INTO registro (Entidade_id, dados, Usuario_criador_id, Usuario_atualizador_id, criado_em, atualizado_em)
      VALUES ${Prisma.join(
        pedaco.map(
          ({ origem, texto }) =>
            Prisma.sql`(${fluxo.Entidade_destino_id}, ${texto}, ${origem.Usuario_criador_id}, ${origem.Usuario_atualizador_id}, ${origem.criado_em}, ${origem.atualizado_em})`
        )
      )}
      RETURNING id`;
    const lista_nova = pedaco.map(({ origem, valores }, i): RegistroNovo => ({ ...origem, ...valores, id: BigInt(lista_id[i].id) }));

    await tx.fluxo_registro.createMany({
      data: lista_nova.map((linha, i) => ({ Fluxo_id: fluxo.id, Registro_origem_id: pedaco[i].origem.id, Registro_destino_id: linha.id })),
    });

    const lista_vinculo = lista_nova.flatMap((linha) =>
      [...linha.destinoPorCampo].map(([campoId, destinoId]) => ({ Campo_entidade_id: campoId, Registro_origem_id: linha.id, Registro_destino_id: destinoId }))
    );

    await criarVinculo(tx, lista_vinculo);

    await indexarNovo(tx, lista_campo_destino, lista_nova);
    // O destino pode ser a origem de outro fluxo.
    await aoCadastrar(tx, aviso, fluxo.Entidade_destino_id, lista_campo_destino, lista_nova, fluxo);
  }
}

/**
 * O que acontece depois que registros são cadastrados: as notificações da entidade, as linhas deles nos
 * fluxos automáticos e os totais que eles aumentam. Precisa da entidade travada, na transação do cadastro.
 *
 * @param fluxoOrigem Fluxo que criou estes registros; `null` = alguém os cadastrou aqui.
 */
export async function aoCadastrar(
  tx: Prisma.TransactionClient,
  aviso: Aviso,
  entidadeId: bigint,
  lista_campo: CampoEntidade[],
  lista_novo: RegistroNovo[],
  fluxoOrigem: Fluxo | null = null
) {
  await aviso.cadastro(entidadeId, lista_campo, lista_novo, fluxoOrigem);

  for (const fluxo of await listarFluxo(tx, { Entidade_origem_id: entidadeId })) {
    const lista_enviar = lista_novo.filter(testeGatilho(fluxo, lista_campo));

    if (lista_enviar.length) await criarLinha(tx, aviso, await ligar(tx, fluxo, lista_campo), lista_enviar);
  }

  await atualizarSoma(
    tx,
    aviso,
    entidadeId,
    lista_novo.map((atual) => ({ anterior: null, atual }))
  );
}

/**
 * Cria as linhas de registros que já existem. Precisa da origem travada em modo exclusivo: dois
 * envios ao mesmo tempo tentariam criar a mesma linha.
 *
 * @param manual Alguém escolheu os registros. `false` = como se o fluxo existisse desde o começo:
 * vale a regra dele, e a linha fica com as datas e as pessoas do registro.
 * @returns Quantas linhas foram criadas. Quem já tinha a sua fica como está.
 */
export async function enviar(tx: Prisma.TransactionClient, aviso: Aviso, fluxo: Fluxo, lista_campo: CampoEntidade[], lista_id: bigint[], manual: boolean) {
  const ligacao = await ligar(tx, fluxo, lista_campo);
  const atende = manual ? () => true : testeGatilho(fluxo, lista_campo);
  let total = 0;

  for (const pedaco of emPedaco(lista_id)) {
    const lista_registro = await tx.registro.findMany({
      where: { id: { in: pedaco }, lista_envio: { none: { Fluxo_id: fluxo.id } } },
      // Na ordem de cadastro: os mais recentes também ficam por último no destino.
      orderBy: { id: 'asc' },
      select: {
        id: true,
        dados: true,
        criado_em: true,
        atualizado_em: true,
        Usuario_criador_id: true,
        Usuario_atualizador_id: true,
        lista_relacionamento: { select: { Campo_entidade_id: true, Registro_destino_id: true } },
      },
    });
    const lista_enviar = lista_registro
      .map(({ dados, lista_relacionamento, ...registro }) => ({
        ...registro,
        ...lerValores(dados, lista_relacionamento),
        ...(manual && autoriaDe(aviso.usuarioId)),
      }))
      .filter(atende);

    await criarLinha(tx, aviso, ligacao, lista_enviar);
    total += lista_enviar.length;
  }

  return total;
}

// ---------------------------------------------------------------- acompanhar a origem

/** Um registro antes e depois de mudar. */
export type Alteracao = { anterior: Valores; atual: Valores & { id: bigint } };

/**
 * O que acontece depois que registros são alterados: as notificações da entidade, a mudança nas linhas
 * deles e nos totais em que eles entram. As colunas trazidas acompanham o valor novo e valem as regras
 * de mudança do fluxo. Se um registro ainda não tem linha e passou a atender à regra, ela é criada.
 * Precisa da entidade e dos registros travados, na transação da edição.
 *
 * @param fluxoOrigem Fluxo que levou a mudança até estes registros; `null` = alguém os alterou aqui, ou um total deles mudou.
 */
export async function aoEditar(
  tx: Prisma.TransactionClient,
  aviso: Aviso,
  entidadeId: bigint,
  lista_campo: CampoEntidade[],
  lista_alteracao: Alteracao[],
  fluxoOrigem: Fluxo | null = null
) {
  for (const { anterior, atual } of lista_alteracao) await aviso.alteracao(entidadeId, lista_campo, anterior, atual, fluxoOrigem);

  const lista_fluxo = await listarFluxo(tx, { Entidade_origem_id: entidadeId });
  const lista_ligacao: { Fluxo_id: bigint; Registro_origem_id: bigint; Registro_destino_id: bigint }[] = [];

  if (lista_fluxo.length)
    for (const pedaco of emPedaco(lista_alteracao))
      lista_ligacao.push(
        ...(await tx.fluxo_registro.findMany({
          where: { Registro_origem_id: { in: pedaco.map(({ atual }) => atual.id) } },
          select: { Fluxo_id: true, Registro_origem_id: true, Registro_destino_id: true },
        }))
      );

  for (const fluxo of lista_fluxo) {
    const { origemPorDestino, lista_mudanca } = fluxo.configuracao;
    const linhaPorRegistro = new Map(
      lista_ligacao.flatMap((item) => (item.Fluxo_id === fluxo.id ? [[item.Registro_origem_id, item.Registro_destino_id]] : []))
    );
    const atende = fluxo.gatilho === 'regra' ? testeGatilho(fluxo, lista_campo) : () => false;
    const lista_criar = lista_alteracao.filter(({ atual }) => !linhaPorRegistro.has(atual.id) && atende(atual));
    const lista_atualizar = lista_alteracao.flatMap(({ anterior, atual }) => {
      const linhaId = linhaPorRegistro.get(atual.id);

      if (!linhaId) return [];

      const mudou = testeMudou(lista_campo, anterior, atual);
      const lista_fixo = lista_mudanca.filter((regra) => regra.lista_chave.some(mudou)).map((regra) => regra.valorPorChave);

      return lista_fixo.length || Object.values(origemPorDestino).some(mudou) ? [{ linhaId, atual, lista_fixo }] : [];
    });

    if (!lista_criar.length && !lista_atualizar.length) continue;

    const ligacao = await ligar(tx, fluxo, lista_campo);

    if (lista_criar.length)
      await criarLinha(
        tx,
        aviso,
        ligacao,
        lista_criar.map(({ atual }) => ({ ...atual, ...autoriaDe(aviso.usuarioId) }))
      );
    for (const { linhaId, atual, lista_fixo } of lista_atualizar) await atualizarLinha(tx, aviso, ligacao, linhaId, atual, lista_fixo);
  }

  await atualizarSoma(tx, aviso, entidadeId, lista_alteracao);
}

async function atualizarLinha(
  tx: Prisma.TransactionClient,
  aviso: Aviso,
  ligacao: Ligacao,
  linhaId: bigint,
  origem: Valores,
  lista_fixo: Record<string, string>[]
) {
  const { fluxo, lista_campo_destino } = ligacao;
  // Espera quem estiver salvando esta linha. Quem salvar depois precisa ter visto os valores novos (ver `editarRegistro`).
  const anterior = await travarRegistro(tx, linhaId);

  if (!anterior) return;

  const momento = new Date();
  // Se duas regras mexem na mesma coluna, vale a última.
  const { dados: preenchido, destinoPorCampo } = [copiar(ligacao, origem), ...lista_fixo.map((fixo) => resolverFixo(ligacao, fixo, momento))].reduce(
    aplicarMudanca,
    anterior
  );
  const dados = calcular(lista_campo_destino, preenchido);

  await tx.registro.update({ where: { id: linhaId }, data: { dados: JSON.stringify(dados), Usuario_atualizador_id: aviso.usuarioId } });
  await indexarRegistro(tx, linhaId, lista_campo_destino, dados);
  await gravarVinculo(tx, linhaId, anterior.destinoPorCampo, destinoPorCampo);
  await aoEditar(tx, aviso, fluxo.Entidade_destino_id, lista_campo_destino, [{ anterior, atual: { id: linhaId, dados, destinoPorCampo } }], fluxo);
}

/**
 * Regrava as colunas trazidas em todas as linhas do fluxo: quando o dono muda as colunas, ou o texto
 * de uma opção na origem. Precisa da origem travada em modo exclusivo.
 *
 * Não é uma alteração do registro: data e autor da linha ficam, e as regras de mudança não valem.
 *
 * @param lista_assumida Colunas que o fluxo não preenchia até agora. O que alguém escreveu nelas não pode se perder.
 * @throws ErroIntegridade se alguma linha tiver, numa dessas colunas, um valor diferente do que viria da origem.
 */
export async function sincronizar(tx: Prisma.TransactionClient, fluxo: Fluxo, lista_campo: CampoEntidade[], lista_assumida: string[] = []) {
  const ligacao = await ligar(tx, fluxo, lista_campo, 'exclusiva');
  const { origemPorChave, destinoPorChave, lista_campo_destino } = ligacao;
  const totalPorColuna = new Map<string, number>();
  const contarPerda = (chave: string, total = 1) => totalPorColuna.set(chave, (totalPorColuna.get(chave) ?? 0) + total);

  for (let ultimo = BigInt(0); ;) {
    const lista_linha = await tx.fluxo_registro.findMany({
      where: { Fluxo_id: fluxo.id, Registro_origem_id: { gt: ultimo } },
      orderBy: { Registro_origem_id: 'asc' },
      take: 2_000,
      select: { Registro_origem_id: true, Registro_destino_id: true, origem: { select: { dados: true } }, destino: { select: { dados: true } } },
    });

    if (!lista_linha.length) break;

    ultimo = lista_linha[lista_linha.length - 1].Registro_origem_id;

    const lista_nova = lista_linha.flatMap(({ Registro_destino_id, origem, destino }) => {
      // Os objetos ficam para depois do laço: aqui, só o que está em `dados`.
      const anterior = lerValores(destino.dados);
      const { dados: preenchido } = aplicarMudanca(anterior, copiar(ligacao, lerValores(origem.dados)));
      const dados = calcular(lista_campo_destino, preenchido);
      const texto = JSON.stringify(dados);

      for (const chave of lista_assumida) if (chave in anterior.dados && anterior.dados[chave] !== dados[chave]) contarPerda(chave);

      return texto === destino.dados ? [] : [{ id: Registro_destino_id.toString(), texto }];
    });

    await regravar(tx, lista_nova);
  }

  // Objetos: os vínculos da coluna são refeitos a partir dos da origem.
  for (const [chave, chaveOrigem] of Object.entries(fluxo.configuracao.origemPorDestino)) {
    const de = origemPorChave.get(chaveOrigem);
    const para = destinoPorChave.get(chave);

    if (de?.tipo !== 'relacionamento' || !para) continue;

    if (lista_assumida.includes(chave)) {
      const [perda] = await tx.$queryRaw<{ total: bigint }[]>`
        SELECT COUNT(*) AS total
        FROM fluxo_registro fr
        JOIN registro_relacionamento atual ON atual.Registro_origem_id = fr.Registro_destino_id AND atual.Campo_entidade_id = ${para.id}
        LEFT JOIN registro_relacionamento novo
          ON novo.Registro_origem_id = fr.Registro_origem_id AND novo.Campo_entidade_id = ${de.id} AND novo.Registro_destino_id = atual.Registro_destino_id
        WHERE fr.Fluxo_id = ${fluxo.id} AND novo.id IS NULL`;

      if (Number(perda.total)) contarPerda(chave, Number(perda.total));
    }

    await tx.$executeRaw`
      DELETE rr FROM registro_relacionamento rr
      JOIN fluxo_registro fr ON fr.Registro_destino_id = rr.Registro_origem_id
      WHERE fr.Fluxo_id = ${fluxo.id} AND rr.Campo_entidade_id = ${para.id}`;
    await tx.$executeRaw`
      INSERT INTO registro_relacionamento (Campo_entidade_id, Registro_origem_id, Registro_destino_id, ordem)
      SELECT ${para.id}, fr.Registro_destino_id, rr.Registro_destino_id, rr.ordem
      FROM fluxo_registro fr
      JOIN registro_relacionamento rr ON rr.Registro_origem_id = fr.Registro_origem_id AND rr.Campo_entidade_id = ${de.id}
      WHERE fr.Fluxo_id = ${fluxo.id}`;
  }

  for (const [chave, total] of totalPorColuna)
    throw new ErroIntegridade(
      `A coluna "${destinoPorChave.get(chave)!.nome}" já foi preenchida em ${total.toLocaleString('pt-BR')} ${total === 1 ? 'linha' : 'linhas'} deste fluxo, e esses valores se perderiam. Crie uma coluna nova ou escolha outra.`
    );

  await refazerIndice(
    tx,
    fluxo.Entidade_destino_id,
    lista_campo_destino.filter((campo) => temIndice(campo) && Object.hasOwn(fluxo.configuracao.origemPorDestino, campo.chave))
  );

  await aoRegravar(tx, fluxo.Entidade_destino_id, lista_campo_destino);
}

/** Troca o conteúdo de vários registros. Sem `usuarioId`, não conta como alteração: data e autor ficam. */
async function regravar(tx: Prisma.TransactionClient, lista_nova: { id: string; texto: string }[], usuarioId?: bigint) {
  const autoria = usuarioId ? Prisma.sql`, r.Usuario_atualizador_id = ${usuarioId}, r.atualizado_em = ${new Date()}` : Prisma.empty;

  for (const pedaco of emPedacoTexto(lista_nova))
    await tx.$executeRaw`
      UPDATE registro r
      JOIN JSON_TABLE(${JSON.stringify(pedaco)}, '$[*]' COLUMNS (id BIGINT PATH '$.id', texto LONGTEXT PATH '$.texto')) nova ON nova.id = r.id
      SET r.dados = nova.texto${autoria}`;
}

/** Os registros da entidade foram regravados em massa: as linhas deles e os totais em que eles entram também são refeitos. */
async function aoRegravar(tx: Prisma.TransactionClient, entidadeId: bigint, lista_campo: CampoEntidade[]) {
  for (const fluxo of await listarFluxo(tx, { Entidade_origem_id: entidadeId })) await sincronizar(tx, fluxo, lista_campo);

  const lista_soma = await listarSoma(tx, { origemId: entidadeId });

  for (const destinoId of new Set(lista_soma.map((soma) => soma.destinoId))) {
    await travarEntidade(tx, destinoId, 'exclusiva');
    await recalcular(tx, destinoId);
  }
}

// ---------------------------------------------------------------- colunas calculadas

const ordenarId = (lista_id: Iterable<bigint>) => [...lista_id].sort((a, b) => (a < b ? -1 : 1));

/**
 * Refaz os totais de que estes registros participam, nas outras entidades: o que entrou, saiu, mudou de
 * valor ou passou a apontar para outro registro. Precisa da entidade deles travada.
 *
 * @param lista_mudanca `anterior` nulo = acabou de ser criado; `atual` nulo = foi excluído.
 */
async function atualizarSoma(
  tx: Prisma.TransactionClient,
  aviso: Aviso,
  entidadeId: bigint,
  lista_mudanca: { anterior: Valores | null; atual: Valores | null }[]
) {
  for (const [destinoId, lista_soma] of Map.groupBy(await listarSoma(tx, { origemId: entidadeId }), (soma) => soma.destinoId)) {
    const lista_id = new Set<bigint>();

    for (const { campoId, valor } of lista_soma)
      for (const { anterior, atual } of lista_mudanca) {
        const [de, para] = [anterior, atual].map((valores) => valores?.destinoPorCampo.get(campoId));

        if (de === para && (anterior?.dados[valor] ?? 0) === (atual?.dados[valor] ?? 0)) continue;
        for (const id of [de, para]) if (id) lista_id.add(id);
      }

    if (lista_id.size) await regravarSoma(tx, aviso, destinoId, lista_soma, ordenarId(lista_id));
  }
}

/**
 * Regrava os totais destes registros e o que depende deles: as condições do próprio registro, as linhas
 * dele e os totais seguintes. Para as notificações, quem mudou o registro foi quem fez a ação.
 */
async function regravarSoma(tx: Prisma.TransactionClient, aviso: Aviso, entidadeId: bigint, lista_soma: Soma[], lista_id: bigint[]) {
  disputar(tx, lista_id);
  await travarEntidade(tx, entidadeId, 'compartilhada');

  const lista_campo = await listarCampo(entidadeId, tx);

  for (const pedaco of emPedaco(lista_id)) {
    // Dois pagamentos da mesma dívida ao mesmo tempo: o segundo espera aqui, e o banco o recusa, porque ele leu o total de antes.
    const lista_linha = await tx.$queryRaw<{ id: bigint; dados: string }[]>`
      SELECT id, dados FROM registro WHERE id IN (${Prisma.join(pedaco)}) ORDER BY id FOR UPDATE`;
    const totalPorRegistro = await somarRegistro(tx, lista_soma, pedaco);
    const lista_vinculo = await tx.registro_relacionamento.findMany({
      where: { Registro_origem_id: { in: pedaco } },
      select: { Registro_origem_id: true, Campo_entidade_id: true, Registro_destino_id: true },
    });
    const vinculoPorRegistro = Map.groupBy(lista_vinculo, (vinculo) => vinculo.Registro_origem_id);
    const lista_alteracao = lista_linha.flatMap((linha): Alteracao[] => {
      const id = BigInt(linha.id);
      const anterior = lerValores(linha.dados, vinculoPorRegistro.get(id));
      const dados = calcular(lista_campo, anterior.dados, totalPorRegistro.get(id));

      return JSON.stringify(dados) === JSON.stringify(anterior.dados) ? [] : [{ anterior, atual: { id, dados, destinoPorCampo: anterior.destinoPorCampo } }];
    });

    if (!lista_alteracao.length) continue;

    await regravar(
      tx,
      lista_alteracao.map(({ atual }) => ({ id: atual.id.toString(), texto: JSON.stringify(atual.dados) })),
      aviso.usuarioId
    );
    await reindexarCalculo(
      tx,
      lista_campo,
      lista_alteracao.map(({ atual }) => atual)
    );
    await aoEditar(tx, aviso, entidadeId, lista_campo, lista_alteracao);
  }
}

/**
 * Refaz as colunas calculadas de todos os registros da entidade: quando o dono muda a conta, ou quando os
 * registros somados foram regravados. Precisa da entidade travada em modo exclusivo; se a conta mudou, as
 * entidades que ela soma também (ver `listarEntidadeSomada`).
 *
 * Como em `sincronizar`, não é uma alteração do registro: data e autor ficam, e ninguém é avisado.
 */
export async function recalcular(tx: Prisma.TransactionClient, entidadeId: bigint) {
  const lista_campo = await listarCampo(entidadeId, tx);
  const lista_soma = await listarSoma(tx, { destinoId: entidadeId });
  let mudou = false;

  for (let ultimo = BigInt(0); ;) {
    const lista_registro = await tx.registro.findMany({
      where: { Entidade_id: entidadeId, id: { gt: ultimo } },
      orderBy: { id: 'asc' },
      take: 2_000,
      select: { id: true, dados: true },
    });

    if (!lista_registro.length) break;

    ultimo = lista_registro[lista_registro.length - 1].id;

    const totalPorRegistro = await somarRegistro(
      tx,
      lista_soma,
      lista_registro.map((registro) => registro.id)
    );
    const lista_nova = lista_registro.flatMap(({ id, dados }) => {
      const texto = JSON.stringify(calcular(lista_campo, lerDados(dados), totalPorRegistro.get(id)));

      return texto === dados ? [] : [{ id: id.toString(), texto }];
    });

    await regravar(tx, lista_nova);
    mudou ||= lista_nova.length > 0;
  }

  await refazerIndice(
    tx,
    entidadeId,
    lista_campo.filter((campo) => campo.calculo && temIndice(campo))
  );
  if (mudou) await aoRegravar(tx, entidadeId, lista_campo);
}

// ---------------------------------------------------------------- exclusão

/**
 * Apaga registros de uma entidade e refaz os totais em que eles entravam. Vínculos vindos da própria
 * entidade (inclusive de um registro para si mesmo) saem junto: o campo fica vazio em quem apontava
 * para eles. Precisa da entidade travada.
 *
 * @param fluxo Fluxo que criou estas linhas, quando elas saem porque o registro de origem vai sair.
 */
export async function apagarRegistro(tx: Prisma.TransactionClient, aviso: Aviso, entidadeId: bigint, lista_id: bigint[], fluxo: Fluxo | null = null) {
  if (!lista_id.length) return;

  disputar(tx, lista_id);
  await aviso.exclusao(entidadeId, lista_id, fluxo);

  const lista_soma = await listarSoma(tx, { origemId: entidadeId });
  /** Registros que perdem uma parcela do total, por entidade. Depois de apagar, não dá mais para saber. */
  const somadoPorEntidade = new Map<bigint, Set<bigint>>();

  for (const pedaco of emPedaco(lista_id)) {
    for (const { campoId, destinoId } of lista_soma) {
      const lista_vinculo = await tx.registro_relacionamento.findMany({
        where: { Registro_origem_id: { in: pedaco }, Campo_entidade_id: campoId },
        select: { Registro_destino_id: true },
      });
      const lista_somado = somadoPorEntidade.get(destinoId) ?? new Set();

      for (const vinculo of lista_vinculo) lista_somado.add(vinculo.Registro_destino_id);
      somadoPorEntidade.set(destinoId, lista_somado);
    }

    await tx.registro_relacionamento.deleteMany({ where: { Registro_destino_id: { in: pedaco }, campo_entidade: { Entidade_id: entidadeId } } });
    await tx.registro.deleteMany({ where: { id: { in: pedaco }, Entidade_id: entidadeId } });
  }

  for (const [destinoId, lista_somado] of somadoPorEntidade)
    if (lista_somado.size)
      await regravarSoma(
        tx,
        aviso,
        destinoId,
        lista_soma.filter((soma) => soma.destinoId === destinoId),
        ordenarId(lista_somado)
      );
}

/**
 * Exclui as linhas criadas a partir destes registros, que vão ser excluídos em seguida. Uma linha
 * que alguém já alterou, ou que outra entidade usa, segura o registro dela: o trabalho feito no
 * destino não some porque a origem foi apagada.
 *
 * @returns Registros que não podem ser excluídos, com o nome da entidade da linha que os segura. As linhas deles ficam.
 */
export async function excluirLinha(tx: Prisma.TransactionClient, aviso: Aviso, lista_id: bigint[]) {
  const bloqueioPorRegistro = new Map<bigint, string>();
  const fluxoPorId = new Map<bigint, Fluxo>();
  /** Linhas a excluir, por nível: o destino de um fluxo pode ser a origem de outro. `raiz` é o registro pedido. */
  const lista_nivel: { id: bigint; raiz: bigint; fluxo: Fluxo }[][] = [];
  let raizPorId = new Map(lista_id.map((id) => [id, id]));

  while (raizPorId.size) {
    const lista_linha: (typeof lista_nivel)[number] = [];

    for (const pedaco of emPedaco([...raizPorId.keys()])) {
      const lista_ligacao = await tx.fluxo_registro.findMany({
        where: { Registro_origem_id: { in: pedaco } },
        select: { Fluxo_id: true, Registro_origem_id: true, Registro_destino_id: true, alterado: true },
      });
      const lista_id_fluxo = [...new Set(lista_ligacao.map((ligacao) => ligacao.Fluxo_id))].filter((id) => !fluxoPorId.has(id));

      if (lista_id_fluxo.length) for (const fluxo of await listarFluxo(tx, { id: { in: lista_id_fluxo } })) fluxoPorId.set(fluxo.id, fluxo);

      for (const { Fluxo_id, Registro_origem_id, Registro_destino_id, alterado } of lista_ligacao) {
        const linha = { id: Registro_destino_id, raiz: raizPorId.get(Registro_origem_id)!, fluxo: fluxoPorId.get(Fluxo_id)! };

        if (alterado) bloqueioPorRegistro.set(linha.raiz, linha.fluxo.destino.nome);
        lista_linha.push(linha);
      }
    }

    raizPorId = new Map(lista_linha.map((linha) => [linha.id, linha.raiz]));
    if (lista_linha.length) lista_nivel.push(lista_linha);
  }

  for (const lista_linha of lista_nivel)
    for (const [entidadeId, lista] of Map.groupBy(lista_linha, (linha) => linha.fluxo.Entidade_destino_id)) {
      await travarEntidade(tx, entidadeId, 'compartilhada');

      const linhaPorId = new Map(lista.map((linha) => [linha.id, linha]));

      for (const vinculo of await listarVinculoRecebido(tx, entidadeId, [...linhaPorId.keys()])) {
        const { raiz, fluxo } = linhaPorId.get(vinculo.destino)!;

        bloqueioPorRegistro.set(raiz, fluxo.destino.nome);
      }
    }

  // Do último nível para o primeiro: uma linha só sai depois das que vieram dela.
  for (const lista_linha of lista_nivel.reverse())
    for (const [fluxo, lista] of Map.groupBy(lista_linha, (linha) => linha.fluxo))
      await apagarRegistro(
        tx,
        aviso,
        fluxo.Entidade_destino_id,
        lista.filter((linha) => !bloqueioPorRegistro.has(linha.raiz)).map((linha) => linha.id),
        fluxo
      );

  return bloqueioPorRegistro;
}

// ---------------------------------------------------------------- estrutura das entidades

/** Colunas da entidade que o fluxo usa e, nas listas de opções, quais opções. */
function listarUso({ Entidade_origem_id, configuracao }: Fluxo, entidadeId: bigint): { chave: string; lista_opcao: string[] }[] {
  const { origemPorDestino, rotulo, inicialPorChave, lista_condicao, lista_mudanca } = configuracao;
  // As colunas das notificações (`lista_aviso`) são sempre colunas trazidas: já estão em `origemPorDestino`.
  const fixo = (valorPorChave: Record<string, string>) => Object.entries(valorPorChave).map(([chave, valor]) => ({ chave, lista_opcao: valor ? [valor] : [] }));

  if (Entidade_origem_id === entidadeId)
    return [
      ...Object.values(origemPorDestino).map((chave) => ({ chave, lista_opcao: [] })),
      ...lista_condicao.map(({ chave, ids }) => ({ chave, lista_opcao: ids ?? [] })),
      ...lista_mudanca.flatMap((regra) => regra.lista_chave.map((chave) => ({ chave, lista_opcao: [] }))),
    ];

  return [
    ...Object.keys(origemPorDestino).map((chave) => ({ chave, lista_opcao: [] })),
    ...(rotulo ? [{ chave: rotulo.chave, lista_opcao: [rotulo.opcao] }] : []),
    ...fixo(inicialPorChave),
    ...lista_mudanca.flatMap((regra) => fixo(regra.valorPorChave)),
  ];
}

type DefinicaoCampo = { nome: string; tipo: string; unico: boolean; Entidade_destino_id: bigint | null; configuracao: string | null };

const mudouTipo = (atual: DefinicaoCampo, novo: DefinicaoCampo) =>
  !tipoCompativel(atual.tipo as TipoCampo, novo.tipo as TipoCampo) || atual.Entidade_destino_id !== novo.Entidade_destino_id;

/**
 * Recusa uma mudança de estrutura que quebraria um fluxo ou uma soma: excluir ou trocar o tipo de uma
 * coluna que eles usam; tornar única ou calculada uma que o fluxo preenche; ou tirar uma opção dele.
 * Precisa da entidade travada em modo exclusivo.
 *
 * @param campoPorChave Os campos que mudam, como estão e como ficam (`null` = excluído).
 * @param excluindoId Entidade que vai ser excluída: as somas dela saem junto.
 */
export async function conferirEstrutura(
  tx: Prisma.TransactionClient,
  entidadeId: bigint,
  campoPorChave: Map<string, { atual: DefinicaoCampo; novo: DefinicaoCampo | null }>,
  excluindoId: bigint | null = null
) {
  for (const fluxo of await listarFluxo(tx, { OR: [{ Entidade_origem_id: entidadeId }, { Entidade_destino_id: entidadeId }] }))
    for (const { chave, lista_opcao } of listarUso(fluxo, entidadeId)) {
      const campo = campoPorChave.get(chave);

      if (!campo) continue;

      const { atual, novo } = campo;
      const formatoNovo = novo && lerFormato(novo.configuracao);
      const recebe = fluxo.Entidade_destino_id === entidadeId;
      const problema = !novo
        ? 'não pode ser excluído'
        : mudouTipo(atual, novo)
          ? 'não pode mudar de tipo'
          : recebe && novo.unico
            ? 'não pode ser único'
            : recebe && lerCalculo(novo.configuracao)
              ? 'não pode ser calculado'
              : novo.tipo === 'opcao' && lista_opcao.some((opcao) => !ehOpcao(formatoNovo!, opcao))
                ? 'perderia uma opção em uso'
                : null;

      if (problema) throw new ErroIntegridade(`O campo "${atual.nome}" ${problema}: ele faz parte do fluxo ${nomearFluxo(fluxo)}. Altere o fluxo antes.`);
    }

  for (const { campo: objeto, valor, nome, destinoId, destinoNome } of await listarSoma(tx, { origemId: entidadeId }))
    for (const chave of destinoId === excluindoId ? [] : [objeto, valor]) {
      const campo = campoPorChave.get(chave);

      if (campo && (!campo.novo || mudouTipo(campo.atual, campo.novo)))
        throw new ErroIntegridade(
          `O campo "${campo.atual.nome}" não pode ${campo.novo ? 'mudar de tipo' : 'ser excluído'}: a coluna "${nome}" de ${destinoNome} soma os registros por ele. Altere essa coluna antes.`
        );
    }
}

/** Depois de renomear opções: as linhas que receberam o texto delas são regravadas. Precisa da entidade travada em modo exclusivo. */
export async function aoRenomearOpcao(tx: Prisma.TransactionClient, entidadeId: bigint, lista_chave: string[]) {
  if (!lista_chave.length) return;

  const lista_campo = await listarCampo(entidadeId, tx);

  for (const fluxo of await listarFluxo(tx, { Entidade_origem_id: entidadeId }))
    if (Object.values(fluxo.configuracao.origemPorDestino).some((chave) => lista_chave.includes(chave))) await sincronizar(tx, fluxo, lista_campo);
}

/** Por que a entidade não pode ser excluída, se algum fluxo passa por ela ou se outra soma os registros dela; `null` se nada depende dela. */
export async function bloqueioEntidade(db: Banco, entidadeId: bigint) {
  const [fluxo] = await listarFluxo(db, { OR: [{ Entidade_origem_id: entidadeId }, { Entidade_destino_id: entidadeId }] });

  if (fluxo) return `Esta entidade faz parte do fluxo ${nomearFluxo(fluxo)}. Exclua o fluxo antes.`;

  const [soma] = await listarSoma(db, { origemId: entidadeId });

  return soma ? `A coluna "${soma.nome}" de ${soma.destinoNome} soma os registros desta entidade. Altere essa coluna antes.` : null;
}
