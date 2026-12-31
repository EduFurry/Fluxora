import 'server-only';

import { Prisma } from '@/../prisma/prisma/client';
import type { FluxoEntidade } from '@/components/registros/tipos';
import { agora } from '@/lib/datas';
import { montarTesteCondicao } from '@/lib/filtro-tela';
import { indexarNovo, indexarRegistro, refazerIndice, temIndice } from '@/lib/indices';
import { apagarRegistro, type Banco, emPedaco, emPedacoTexto, ErroIntegridade, listarVinculoRecebido, travarEntidade } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { aplicarMudanca, type CampoEntidade, gravarVinculo, lerValores, listarCampo, type Mudanca, travarRegistro, type Valores } from '@/lib/registros';
import { ehOpcao, lerFormato, type TipoCampo, tipoCompativel } from '@/lib/schemas/entidades';
import { sanitizarFiltro } from '@/lib/schemas/filtros';
import { type ColunaFluxo, type Gatilho, lerConfiguracaoFluxo, listarChaveTravada } from '@/lib/schemas/fluxos';
import type { ValorRegistro } from '@/lib/schemas/registros';
import { resolverPadrao } from '@/lib/schemas/regras';

/**
 * Fluxos entre entidades: cada registro da origem vira uma linha no destino, uma para uma.
 *
 * - **Cópia, não consulta.** As colunas trazidas ficam gravadas na linha, na mesma transação em
 *   que a origem muda. Para o destino é um registro como outro qualquer: filtros, ordem, resumos,
 *   formatação e exportação funcionam sem saber que o fluxo existe.
 * - **Travas na direção do fluxo.** Sempre a origem antes do destino. Como os fluxos não formam
 *   ciclo, duas gravações nunca esperam uma pela outra. Mudar um fluxo exige as duas entidades em
 *   modo exclusivo; por isso ele não muda durante uma gravação.
 * - **O banco garante** uma linha por registro (chave primária de `fluxo_registro`) e que o
 *   registro de origem não some enquanto a linha dele existir (RESTRICT).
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

export const paraColuna = ({ chave, nome, tipo, formato, unico, Entidade_destino_id, destinoNome }: Omit<CampoEntidade, 'lista_atributo'>): ColunaFluxo => ({
  chave,
  nome,
  tipo,
  formato,
  unico,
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
  if (gatilho !== 'regra') return () => gatilho === 'cadastro';

  const { condicoes: lista_valida } = sanitizarFiltro({ periodo: null, condicoes: lista_condicao, pendencias: null }, lista_campo);

  // Uma condição que deixou de valer não pode afrouxar a regra: nada é enviado sozinho.
  if (!lista_valida.length || lista_valida.length !== lista_condicao.length) return () => false;

  const cumpre = montarTesteCondicao(lista_valida, lista_campo);
  const lista_objeto = lista_campo.filter((campo) => campo.tipo === 'relacionamento');

  return ({ dados, destinoPorCampo }) =>
    cumpre({
      valorPorChave: dados,
      relacionamentoPorChave: Object.fromEntries(
        lista_objeto.flatMap((campo) => (destinoPorCampo.has(campo.id) ? [[campo.chave, { id: destinoPorCampo.get(campo.id)!.toString() }]] : []))
      ),
    });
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

async function criarLinha(tx: Prisma.TransactionClient, ligacao: Ligacao, lista_origem: RegistroNovo[]) {
  const { fluxo, lista_campo_destino } = ligacao;
  const lista_preparada = lista_origem.map((origem) => {
    const valores = aplicarMudanca(
      aplicarMudanca({ dados: {}, destinoPorCampo: new Map() }, resolverFixo(ligacao, fluxo.configuracao.inicialPorChave, origem.criado_em)),
      copiar(ligacao, origem)
    );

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

    if (lista_vinculo.length) await tx.registro_relacionamento.createMany({ data: lista_vinculo });

    await indexarNovo(tx, lista_campo_destino, lista_nova);
    // O destino pode ser a origem de outro fluxo.
    await aoCadastrar(tx, fluxo.Entidade_destino_id, lista_campo_destino, lista_nova);
  }
}

/** Cria as linhas de registros recém-cadastrados, nos fluxos automáticos. Precisa da entidade travada, na transação do cadastro. */
export async function aoCadastrar(tx: Prisma.TransactionClient, entidadeId: bigint, lista_campo: CampoEntidade[], lista_novo: RegistroNovo[]) {
  for (const fluxo of await listarFluxo(tx, { Entidade_origem_id: entidadeId })) {
    const lista_enviar = lista_novo.filter(testeGatilho(fluxo, lista_campo));

    if (lista_enviar.length) await criarLinha(tx, await ligar(tx, fluxo, lista_campo), lista_enviar);
  }
}

/**
 * Cria as linhas de registros que já existem. Precisa da origem travada em modo exclusivo: dois
 * envios ao mesmo tempo tentariam criar a mesma linha.
 *
 * @param usuarioId Quem enviou. `null` = como se o fluxo existisse desde o começo: vale a regra
 * dele, e a linha fica com as datas e as pessoas do registro.
 * @returns Quantas linhas foram criadas. Quem já tinha a sua fica como está.
 */
export async function enviar(tx: Prisma.TransactionClient, fluxo: Fluxo, lista_campo: CampoEntidade[], lista_id: bigint[], usuarioId: bigint | null) {
  const ligacao = await ligar(tx, fluxo, lista_campo);
  const atende = usuarioId ? () => true : testeGatilho(fluxo, lista_campo);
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
        ...(usuarioId && autoriaDe(usuarioId)),
      }))
      .filter(atende);

    await criarLinha(tx, ligacao, lista_enviar);
    total += lista_enviar.length;
  }

  return total;
}

// ---------------------------------------------------------------- acompanhar a origem

/** O valor da coluna é diferente nos dois momentos do registro? */
function testeMudou(lista_campo: CampoEntidade[], anterior: Valores, atual: Valores) {
  const campoPorChave = porChave(lista_campo);

  return (chave: string) => {
    const campo = campoPorChave.get(chave);

    if (campo?.tipo === 'relacionamento') return anterior.destinoPorCampo.get(campo.id) !== atual.destinoPorCampo.get(campo.id);

    return !!campo && (anterior.dados[chave] ?? null) !== (atual.dados[chave] ?? null);
  };
}

/**
 * Leva a alteração de um registro às linhas dele: as colunas trazidas acompanham o valor novo e
 * valem as regras de mudança do fluxo. Se ele ainda não tem linha e passou a atender à regra, ela é
 * criada. Precisa da entidade e do registro travados, na transação da edição.
 */
export async function aoEditar(
  tx: Prisma.TransactionClient,
  usuarioId: bigint,
  entidadeId: bigint,
  lista_campo: CampoEntidade[],
  anterior: Valores,
  atual: Valores & { id: bigint }
) {
  const lista_fluxo = await listarFluxo(tx, { Entidade_origem_id: entidadeId });

  if (!lista_fluxo.length) return;

  const lista_ligacao = await tx.fluxo_registro.findMany({ where: { Registro_origem_id: atual.id }, select: { Fluxo_id: true, Registro_destino_id: true } });
  const linhaPorFluxo = new Map(lista_ligacao.map((ligacao) => [ligacao.Fluxo_id, ligacao.Registro_destino_id]));
  const mudou = testeMudou(lista_campo, anterior, atual);

  for (const fluxo of lista_fluxo) {
    const linhaId = linhaPorFluxo.get(fluxo.id);

    if (!linhaId) {
      if (fluxo.gatilho === 'regra' && testeGatilho(fluxo, lista_campo)(atual))
        await criarLinha(tx, await ligar(tx, fluxo, lista_campo), [{ ...atual, ...autoriaDe(usuarioId) }]);
      continue;
    }

    const { origemPorDestino, lista_mudanca } = fluxo.configuracao;
    const lista_fixo = lista_mudanca.filter((regra) => regra.lista_chave.some(mudou)).map((regra) => regra.valorPorChave);

    if (lista_fixo.length || Object.values(origemPorDestino).some(mudou))
      await atualizarLinha(tx, usuarioId, await ligar(tx, fluxo, lista_campo), linhaId, atual, lista_fixo);
  }
}

async function atualizarLinha(
  tx: Prisma.TransactionClient,
  usuarioId: bigint,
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
  const atual = [copiar(ligacao, origem), ...lista_fixo.map((fixo) => resolverFixo(ligacao, fixo, momento))].reduce(aplicarMudanca, anterior);

  await tx.registro.update({ where: { id: linhaId }, data: { dados: JSON.stringify(atual.dados), Usuario_atualizador_id: usuarioId } });
  await indexarRegistro(tx, linhaId, lista_campo_destino, atual.dados);
  await gravarVinculo(tx, linhaId, anterior.destinoPorCampo, atual.destinoPorCampo);
  await aoEditar(tx, usuarioId, fluxo.Entidade_destino_id, lista_campo_destino, anterior, { id: linhaId, ...atual });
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
      const { dados } = aplicarMudanca(anterior, copiar(ligacao, lerValores(origem.dados)));
      const texto = JSON.stringify(dados);

      for (const chave of lista_assumida) if (chave in anterior.dados && anterior.dados[chave] !== dados[chave]) contarPerda(chave);

      return texto === destino.dados ? [] : [{ id: Registro_destino_id.toString(), texto }];
    });

    for (const pedaco of emPedacoTexto(lista_nova))
      await tx.$executeRaw`
        UPDATE registro r
        JOIN JSON_TABLE(${JSON.stringify(pedaco)}, '$[*]' COLUMNS (id BIGINT PATH '$.id', texto LONGTEXT PATH '$.texto')) nova ON nova.id = r.id
        SET r.dados = nova.texto`;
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

  for (const seguinte of await listarFluxo(tx, { Entidade_origem_id: fluxo.Entidade_destino_id })) await sincronizar(tx, seguinte, lista_campo_destino);
}

// ---------------------------------------------------------------- exclusão

/**
 * Exclui as linhas criadas a partir destes registros, que vão ser excluídos em seguida. Uma linha
 * que alguém já alterou, ou que outra entidade usa, segura o registro dela: o trabalho feito no
 * destino não some porque a origem foi apagada.
 *
 * @returns Registros que não podem ser excluídos, com o nome da entidade da linha que os segura. As linhas deles ficam.
 */
export async function excluirLinha(tx: Prisma.TransactionClient, lista_id: bigint[]) {
  const bloqueioPorRegistro = new Map<bigint, string>();
  /** Linhas a excluir, por nível: o destino de um fluxo pode ser a origem de outro. `raiz` é o registro pedido. */
  const lista_nivel: { id: bigint; raiz: bigint; entidadeId: bigint; entidade: string }[][] = [];
  let raizPorId = new Map(lista_id.map((id) => [id, id]));

  while (raizPorId.size) {
    const lista_linha: (typeof lista_nivel)[number] = [];

    for (const pedaco of emPedaco([...raizPorId.keys()])) {
      const lista_ligacao = await tx.fluxo_registro.findMany({
        where: { Registro_origem_id: { in: pedaco } },
        select: {
          Registro_origem_id: true,
          Registro_destino_id: true,
          alterado: true,
          fluxo: { select: { Entidade_destino_id: true, destino: { select: { nome: true } } } },
        },
      });

      for (const { Registro_origem_id, Registro_destino_id, alterado, fluxo } of lista_ligacao) {
        const linha = {
          id: Registro_destino_id,
          raiz: raizPorId.get(Registro_origem_id)!,
          entidadeId: fluxo.Entidade_destino_id,
          entidade: fluxo.destino.nome,
        };

        if (alterado) bloqueioPorRegistro.set(linha.raiz, linha.entidade);
        lista_linha.push(linha);
      }
    }

    raizPorId = new Map(lista_linha.map((linha) => [linha.id, linha.raiz]));
    if (lista_linha.length) lista_nivel.push(lista_linha);
  }

  for (const lista_linha of lista_nivel)
    for (const [entidadeId, lista] of Map.groupBy(lista_linha, (linha) => linha.entidadeId)) {
      await travarEntidade(tx, entidadeId, 'compartilhada');

      const linhaPorId = new Map(lista.map((linha) => [linha.id, linha]));

      for (const vinculo of await listarVinculoRecebido(tx, entidadeId, [...linhaPorId.keys()])) {
        const { raiz, entidade } = linhaPorId.get(vinculo.destino)!;

        bloqueioPorRegistro.set(raiz, entidade);
      }
    }

  // Do último nível para o primeiro: uma linha só sai depois das que vieram dela.
  for (const lista_linha of lista_nivel.reverse())
    for (const [entidadeId, lista] of Map.groupBy(lista_linha, (linha) => linha.entidadeId))
      await apagarRegistro(
        tx,
        entidadeId,
        lista.filter((linha) => !bloqueioPorRegistro.has(linha.raiz)).map((linha) => linha.id)
      );

  return bloqueioPorRegistro;
}

// ---------------------------------------------------------------- estrutura das entidades

/** Colunas da entidade que o fluxo usa e, nas listas de opções, quais opções. */
function listarUso({ Entidade_origem_id, configuracao }: Fluxo, entidadeId: bigint): { chave: string; lista_opcao: string[] }[] {
  const { origemPorDestino, rotulo, inicialPorChave, lista_condicao, lista_mudanca } = configuracao;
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

/**
 * Recusa uma mudança de estrutura que quebraria um fluxo: excluir, trocar o tipo ou tornar única uma
 * coluna que ele usa, ou tirar uma opção. Precisa da entidade travada em modo exclusivo.
 *
 * @param campoPorChave Os campos que mudam, como estão e como ficam (`null` = excluído).
 */
export async function conferirEstrutura(
  tx: Prisma.TransactionClient,
  entidadeId: bigint,
  campoPorChave: Map<string, { atual: DefinicaoCampo; novo: DefinicaoCampo | null }>
) {
  for (const fluxo of await listarFluxo(tx, { OR: [{ Entidade_origem_id: entidadeId }, { Entidade_destino_id: entidadeId }] }))
    for (const { chave, lista_opcao } of listarUso(fluxo, entidadeId)) {
      const campo = campoPorChave.get(chave);

      if (!campo) continue;

      const { atual, novo } = campo;
      const mudaTipo = novo && (!tipoCompativel(atual.tipo as TipoCampo, novo.tipo as TipoCampo) || atual.Entidade_destino_id !== novo.Entidade_destino_id);
      const formatoNovo = novo && lerFormato(novo.configuracao);
      const problema = !novo
        ? 'não pode ser excluído'
        : mudaTipo
          ? 'não pode mudar de tipo'
          : novo.unico && fluxo.Entidade_destino_id === entidadeId
            ? 'não pode ser único'
            : novo.tipo === 'opcao' && lista_opcao.some((opcao) => !ehOpcao(formatoNovo!, opcao))
              ? 'perderia uma opção em uso'
              : null;

      if (problema) throw new ErroIntegridade(`O campo "${atual.nome}" ${problema}: ele faz parte do fluxo ${nomearFluxo(fluxo)}. Altere o fluxo antes.`);
    }
}

/** Depois de renomear opções: as linhas que receberam o texto delas são regravadas. Precisa da entidade travada em modo exclusivo. */
export async function aoRenomearOpcao(tx: Prisma.TransactionClient, entidadeId: bigint, lista_chave: string[]) {
  if (!lista_chave.length) return;

  const lista_campo = await listarCampo(entidadeId, tx);

  for (const fluxo of await listarFluxo(tx, { Entidade_origem_id: entidadeId }))
    if (Object.values(fluxo.configuracao.origemPorDestino).some((chave) => lista_chave.includes(chave))) await sincronizar(tx, fluxo, lista_campo);
}

/** Por que a entidade não pode ser excluída, se algum fluxo passa por ela; `null` se nenhum passa. */
export async function bloqueioFluxo(db: Banco, entidadeId: bigint) {
  const [fluxo] = await listarFluxo(db, { OR: [{ Entidade_origem_id: entidadeId }, { Entidade_destino_id: entidadeId }] });

  return fluxo ? `Esta entidade faz parte do fluxo ${nomearFluxo(fluxo)}. Exclua o fluxo antes.` : null;
}
