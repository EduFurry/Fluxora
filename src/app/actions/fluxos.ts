'use server';

import type { Prisma } from '@/../prisma/prisma/client';
import type { EstadoAcao } from '@/app/actions/areas';
import { acessoEntidade, filtrarCampo, podeEditarRegistro } from '@/lib/acesso';
import { resolverSelecao } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { enviar, listarFluxo, paraColuna, sincronizar } from '@/lib/fluxos';
import { conflitoConcorrencia, emTransacao, ErroIntegridade, MENSAGEM_CONFLITO, travarEntidade } from '@/lib/integridade';
import { abrirAviso } from '@/lib/notificacoes';
import { prisma } from '@/lib/prisma';
import { type CampoEntidade, listarCampo } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { aceitaIndice, ehNumerico, ehOpcao, listarOpcao, MAXIMO_OPCAO } from '@/lib/schemas/entidades';
import { filtroCondicao, sanitizarFiltro } from '@/lib/schemas/filtros';
import {
  aceitaColuna,
  aceitaValorFixo,
  type ConfiguracaoFluxo,
  fluxoSchema,
  type FluxoValidado,
  impedimentoPar,
  listarChaveTravada,
  NOME_COLUNA_ORIGEM,
  nomearNovo,
  TAMANHO_OPCAO,
} from '@/lib/schemas/fluxos';
import { normalizarPadrao } from '@/lib/schemas/regras';
import { selecaoSchema } from '@/lib/schemas/selecao';
import { listarSoma, paraPar } from '@/lib/somas';
import { comparavel } from '@/lib/texto';
import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';

const SESSAO_EXPIRADA = 'Sua sessão expirou. Entre novamente.';
const SEM_PERMISSAO = 'Só o dono das duas entidades cria e altera o fluxo entre elas.';
const TELA_DESATUALIZADA = 'As entidades foram alteradas em outra tela. Recarregue a página e tente de novo.';
const FLUXO_SUMIU = 'Este fluxo não existe mais. Recarregue a página.';

/** Criar ou regravar a linha de muitos registros leva mais que os 5 s padrão de uma transação. */
const TEMPO_LIMITE = { tempoLimite: 120_000 };

/** Limite de campos de uma entidade (ver `listaCampoSchema`). */
const MAXIMO_CAMPO = 100;

type EntidadeLigada = { id: bigint; nome: string; area: string };

const mensagemErro = (erro: unknown, padrao: string) =>
  erro instanceof ErroIntegridade ? erro.message : conflitoConcorrencia(erro) ? MENSAGEM_CONFLITO : padrao;

/** Trava as duas entidades para mudar o fluxo entre elas. Sempre a origem antes do destino, como nas gravações de registros. */
async function travarPar(tx: Prisma.TransactionClient, origemId: bigint, destinoId: bigint) {
  for (const id of [origemId, destinoId]) if (!(await travarEntidade(tx, id, 'exclusiva'))) throw new ErroIntegridade(SEM_PERMISSAO);
}

// ---------------------------------------------------------------- colunas do destino

/** O que fica gravado de uma coluna nova, igual à da origem. Listas de opções viram texto: chega o texto da opção. */
const copiarDefinicao = ({ tipo, formato, unico, indexado, Entidade_destino_id }: CampoEntidade) => ({
  tipo: tipo === 'opcao' ? ('texto' as const) : tipo,
  configuracao: ehNumerico(tipo) ? JSON.stringify({ casas: formato.casas, moeda: formato.moeda }) : null,
  indexado: (unico || indexado) && aceitaIndice(tipo),
  Entidade_destino_id,
});

/**
 * Cria as colunas que faltam no destino, logo depois das que já vêm de algum fluxo. Na primeira vez,
 * antes de todas: a tabela mostra primeiro de quem é a linha e depois o que se preenche nela.
 */
async function criarColuna(
  tx: Prisma.TransactionClient,
  destino: EntidadeLigada,
  lista_campo: CampoEntidade[],
  lista_nova: (ReturnType<typeof copiarDefinicao> | { tipo: 'opcao'; configuracao: string })[],
  lista_definicao: { nome: string; chave: string }[],
  lista_chave_trazida: Set<string>
) {
  if (lista_campo.length + lista_nova.length > MAXIMO_CAMPO)
    throw new ErroIntegridade(`${destino.nome} passaria do máximo de ${MAXIMO_CAMPO} campos. Traga menos colunas.`);

  const posicao = lista_campo.findLastIndex((campo) => lista_chave_trazida.has(campo.chave)) + 1;
  const lista_ordenada = [
    ...lista_campo.slice(0, posicao),
    ...lista_nova.map((definicao, i) => ({ ...definicao, ...lista_definicao[i], obrigatorio: false, Entidade_id: destino.id })),
    ...lista_campo.slice(posicao),
  ];

  for (const [ordem, campo] of lista_ordenada.entries())
    if ('id' in campo) await tx.campo_entidade.update({ where: { id: campo.id }, data: { ordem } });
    else await tx.campo_entidade.create({ data: { ...campo, ordem } });
}

/**
 * Opção que mostra a origem na coluna: a que já tem o nome dela, ou uma nova. Duas origens com o
 * mesmo nome não dividem a opção: a segunda ganha o nome da área ("Vendas (Loja B)").
 */
async function escolherOpcao(tx: Prisma.TransactionClient, { id, nome, formato }: CampoEntidade, origem: EntidadeLigada, lista_opcao_usada: string[]) {
  const lista_opcao = listarOpcao(formato);
  const texto = origem.nome.slice(0, TAMANHO_OPCAO);
  const existente = lista_opcao.find((opcao) => comparavel(opcao.rotulo) === comparavel(texto) && !lista_opcao_usada.includes(opcao.valor));

  if (existente) return existente.valor;
  if (lista_opcao.length >= MAXIMO_OPCAO) throw new ErroIntegridade(`A coluna "${nome}" já tem o máximo de ${MAXIMO_OPCAO} opções.`);

  const opcao = randomUUID();
  const [rotulo] = nomearNovo(
    [texto],
    origem.area,
    lista_opcao.map((item) => item.rotulo),
    TAMANHO_OPCAO
  );

  await tx.campo_entidade.update({
    where: { id },
    data: { configuracao: JSON.stringify({ rotuloPorOpcao: { ...formato.rotuloPorOpcao, [opcao]: rotulo }, corPorOpcao: formato.corPorOpcao }) },
  });

  return opcao;
}

// ---------------------------------------------------------------- criar e alterar

/** Confere tudo o que veio da tela com as colunas atuais das duas entidades e cria as que faltam no destino. */
async function montarConfiguracao(
  tx: Prisma.TransactionClient,
  entrada: FluxoValidado,
  origem: EntidadeLigada,
  destino: EntidadeLigada,
  lista_campo_origem: CampoEntidade[],
  fluxoId: bigint | null
): Promise<ConfiguracaoFluxo> {
  const lista_campo_destino = await listarCampo(destino.id, tx);
  const origemPorChave = new Map(lista_campo_origem.map((campo) => [campo.chave, campo]));
  const destinoPorChave = new Map(lista_campo_destino.map((campo) => [campo.chave, campo]));
  const lista_fluxo = await listarFluxo(tx, { Entidade_destino_id: destino.id });
  const anterior = lista_fluxo.find((fluxo) => fluxo.id === fluxoId)?.configuracao;

  const buscar = (campoPorChave: Map<string, CampoEntidade>, chave: string) => {
    const campo = campoPorChave.get(chave);

    if (!campo) throw new ErroIntegridade(TELA_DESATUALIZADA);

    return campo;
  };

  // ---------------------------------------------------- colunas trazidas
  const origemPorDestino: Record<string, string> = {};
  const lista_nova: Parameters<typeof criarColuna>[3] = [];
  const lista_nome_novo: string[] = [];
  const lista_chave_nova: string[] = [];
  let rotulo: ConfiguracaoFluxo['rotulo'] = null;

  function pedirColuna(nome: string, definicao: (typeof lista_nova)[number]) {
    const chave = randomUUID();

    lista_nova.push(definicao);
    lista_nome_novo.push(nome);
    lista_chave_nova.push(chave);

    return chave;
  }

  if (entrada.rotulo && !entrada.rotulo.destino) {
    const opcao = randomUUID();
    const configuracao = JSON.stringify({ rotuloPorOpcao: { [opcao]: origem.nome.slice(0, TAMANHO_OPCAO) } });

    rotulo = { chave: pedirColuna(NOME_COLUNA_ORIGEM, { tipo: 'opcao', configuracao }), opcao };
  } else if (entrada.rotulo) {
    const campo = buscar(destinoPorChave, entrada.rotulo.destino!);

    if (campo.tipo !== 'opcao' || campo.calculo)
      throw new ErroIntegridade(`A coluna "${campo.nome}" não pode mostrar a origem: ela precisa ser uma lista de opções, sem cálculo.`);

    rotulo =
      anterior?.rotulo?.chave === campo.chave
        ? anterior.rotulo
        : {
            chave: campo.chave,
            opcao: await escolherOpcao(
              tx,
              campo,
              origem,
              lista_fluxo.flatMap(({ configuracao }) => (configuracao.rotulo?.chave === campo.chave ? [configuracao.rotulo.opcao] : []))
            ),
          };
  }

  for (const { origem: chaveOrigem, destino: chaveDestino } of entrada.lista_coluna) {
    const de = buscar(origemPorChave, chaveOrigem);

    if (chaveDestino === null) {
      origemPorDestino[pedirColuna(de.nome, copiarDefinicao(de))] = chaveOrigem;
      continue;
    }

    const para = buscar(destinoPorChave, chaveDestino);

    if (Object.hasOwn(origemPorDestino, chaveDestino) || rotulo?.chave === chaveDestino)
      throw new ErroIntegridade(`A coluna "${para.nome}" de ${destino.nome} foi escolhida mais de uma vez.`);
    if (!aceitaColuna(paraColuna(para), paraColuna(de)))
      throw new ErroIntegridade(`A coluna "${para.nome}" de ${destino.nome} não pode receber os valores de "${de.nome}".`);

    origemPorDestino[chaveDestino] = chaveOrigem;
  }

  const lista_chave_trazida = new Set(listarChaveTravada({ origemPorDestino, rotulo } as ConfiguracaoFluxo));

  if (!lista_chave_trazida.size) throw new ErroIntegridade(`Escolha pelo menos uma coluna de ${origem.nome} para levar.`);

  if (lista_nova.length)
    await criarColuna(
      tx,
      destino,
      lista_campo_destino,
      lista_nova,
      nomearNovo(
        lista_nome_novo,
        origem.nome,
        lista_campo_destino.map((campo) => campo.nome)
      ).map((nome, i) => ({ nome, chave: lista_chave_nova[i] })),
      new Set([...lista_chave_trazida, ...lista_fluxo.flatMap((fluxo) => listarChaveTravada(fluxo.configuracao))])
    );

  // ---------------------------------------------------- valores fixos
  /** Só nas colunas que são do destino: as trazidas acompanham a origem. */
  const fixar = (valorPorChave: Record<string, string>, aceitaVazio: boolean) =>
    Object.fromEntries(
      Object.entries(valorPorChave).flatMap(([chave, bruto]): [string, string][] => {
        const campo = buscar(destinoPorChave, chave);

        if (lista_chave_trazida.has(chave) || !aceitaValorFixo(paraColuna(campo))) throw new ErroIntegridade(TELA_DESATUALIZADA);
        if (!bruto) return aceitaVazio ? [[chave, '']] : [];

        const valor = normalizarPadrao(bruto, campo);

        if (valor === null) throw new ErroIntegridade(`O valor informado para "${campo.nome}" não é válido.`);

        return [[chave, valor]];
      })
    );

  // ---------------------------------------------------- quando criar
  const lista_condicao = entrada.gatilho === 'regra' ? entrada.lista_condicao : [];

  if (entrada.gatilho === 'regra' && !lista_condicao.length) throw new ErroIntegridade('Adicione pelo menos uma condição à regra.');
  if (sanitizarFiltro(filtroCondicao(lista_condicao), lista_campo_origem).condicoes.length !== lista_condicao.length)
    throw new ErroIntegridade('Uma das condições está incompleta ou não vale mais. Confira a regra.');

  for (const { chave, ids } of lista_condicao) {
    const { tipo, formato } = buscar(origemPorChave, chave);

    if (tipo === 'opcao' && ids?.some((opcao) => !ehOpcao(formato, opcao))) throw new ErroIntegridade(TELA_DESATUALIZADA);
  }

  // ---------------------------------------------------- notificações
  const lista_chave_levada = Object.values(origemPorDestino);

  // Quem é avisado vê o destino: de uma coluna que não chega lá, ele não pode saber.
  if (entrada.lista_aviso.some((regra) => regra.lista_chave?.some((chave) => !lista_chave_levada.includes(chave))))
    throw new ErroIntegridade(`As notificações só acompanham colunas que vão para ${destino.nome}. Confira as colunas escolhidas nelas.`);

  return {
    origemPorDestino,
    rotulo,
    lista_aviso: entrada.lista_aviso.map((regra) => ({
      ...regra,
      lista_chave: regra.evento === 'alteracao' && regra.lista_chave ? [...new Set(regra.lista_chave)] : null,
      lista_condicao: [],
    })),
    inicialPorChave: fixar(entrada.inicialPorChave, false),
    lista_condicao,
    lista_mudanca: entrada.lista_mudanca.map(({ lista_chave, valorPorChave }) => ({
      lista_chave: [...new Set(lista_chave)].map((chave) => buscar(origemPorChave, chave).chave),
      valorPorChave: fixar(valorPorChave, true),
    })),
  };
}

export type ResultadoFluxo = { erro: string } | { ok: true; /** Linhas criadas agora, para registros que já existiam. */ totalCriado: number };

/**
 * Cria um fluxo ou altera um existente. Só o dono das duas entidades. A origem e o destino de um
 * fluxo não mudam: as linhas já criadas dependem deles.
 *
 * As colunas que faltam no destino são criadas aqui. Ao mudar as colunas de um fluxo existente, as
 * linhas dele são regravadas; uma coluna já preenchida no destino não pode ser assumida pelo fluxo.
 */
export async function salvarFluxo(fluxoIdTexto: unknown, dados: unknown): Promise<ResultadoFluxo> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const resultado = fluxoSchema.safeParse(dados);

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Dados inválidos.' };

  const entrada = resultado.data;
  const fluxoId = fluxoIdTexto === null ? null : parseId(fluxoIdTexto);
  const lista_id = [parseId(entrada.Entidade_origem_id), parseId(entrada.Entidade_destino_id)];

  if (fluxoIdTexto !== null && !fluxoId) return { erro: FLUXO_SUMIU };

  const lista_entidade = await prisma.entidade.findMany({
    where: { id: { in: lista_id.filter((id) => id !== null) }, espaco_trabalho: { Usuario_criador_id: usuario.id } },
    select: { id: true, nome: true, espaco_trabalho: { select: { nome: true } } },
  });
  const [origem, destino] = lista_id.map((id): EntidadeLigada | null => {
    const entidade = lista_entidade.find((item) => item.id === id);

    return entidade ? { id: entidade.id, nome: entidade.nome, area: entidade.espaco_trabalho.nome } : null;
  });

  // Inexistente e de outra pessoa respondem igual.
  if (!origem || !destino) return { erro: SEM_PERMISSAO };

  let totalCriado: number;

  try {
    totalCriado = await emTransacao(async (tx) => {
      await travarPar(tx, origem.id, destino.id);

      const [anterior] = fluxoId ? await listarFluxo(tx, { id: fluxoId, Entidade_origem_id: origem.id, Entidade_destino_id: destino.id }) : [];

      if (fluxoId && !anterior) throw new ErroIntegridade(FLUXO_SUMIU);

      if (!fluxoId) {
        // A leitura trava os fluxos até o fim: dois criados ao mesmo tempo não fecham um círculo.
        const lista_par = await tx.$queryRaw<{ origem: bigint; destino: bigint }[]>`
          SELECT Entidade_origem_id AS origem, Entidade_destino_id AS destino FROM fluxo LOCK IN SHARE MODE`;
        const impedimento = impedimentoPar(
          lista_par.map((par) => ({ origem: String(par.origem), destino: String(par.destino) })),
          (await listarSoma(tx)).map(paraPar),
          { origem: origem.id.toString(), destino: destino.id.toString() }
        );

        if (impedimento) throw new ErroIntegridade(impedimento);
      }

      const lista_campo = await listarCampo(origem.id, tx);
      const configuracao = await montarConfiguracao(tx, entrada, origem, destino, lista_campo, fluxoId);
      const definicao = { gatilho: entrada.gatilho, configuracao: JSON.stringify(configuracao) };
      const { id } = fluxoId
        ? await tx.fluxo.update({ where: { id: fluxoId }, data: definicao, select: { id: true } })
        : await tx.fluxo.create({ data: { ...definicao, Entidade_origem_id: origem.id, Entidade_destino_id: destino.id }, select: { id: true } });
      const [fluxo] = await listarFluxo(tx, { id });
      const coluna = (item: ConfiguracaoFluxo) => JSON.stringify([item.origemPorDestino, item.rotulo]);

      if (anterior && coluna(anterior.configuracao) !== coluna(configuracao)) {
        const lista_antiga = listarChaveTravada(anterior.configuracao);

        await sincronizar(
          tx,
          fluxo,
          lista_campo,
          listarChaveTravada(configuracao).filter((chave) => !lista_antiga.includes(chave))
        );
      }

      if (!entrada.enviarExistente || entrada.gatilho === 'manual') return 0;

      const lista_registro = await tx.registro.findMany({ where: { Entidade_id: origem.id }, orderBy: { id: 'asc' }, select: { id: true } });
      const aviso = abrirAviso(tx, usuario.id);
      const total = await enviar(
        tx,
        aviso,
        fluxo,
        lista_campo,
        lista_registro.map((registro) => registro.id),
        false
      );

      await aviso.gravar();

      return total;
    }, TEMPO_LIMITE);
  } catch (erro) {
    return { erro: mensagemErro(erro, 'Não foi possível salvar o fluxo. Tente novamente.') };
  }

  revalidatePath('/dashboard', 'layout');

  return { ok: true, totalCriado };
}

/** Exclui o fluxo. As linhas já criadas ficam no destino, como registros comuns: param de acompanhar a origem e podem ser editadas por inteiro. */
export async function excluirFluxo(fluxoIdTexto: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const fluxoId = parseId(fluxoIdTexto);
  const dono = { espaco_trabalho: { Usuario_criador_id: usuario.id } };
  const fluxo = fluxoId ? await prisma.fluxo.findFirst({ where: { id: fluxoId, origem: dono, destino: dono } }) : null;

  if (!fluxo) return { erro: FLUXO_SUMIU };

  try {
    await emTransacao(async (tx) => {
      await travarPar(tx, fluxo.Entidade_origem_id, fluxo.Entidade_destino_id);
      await tx.fluxo.deleteMany({ where: { id: fluxo.id } });
    }, TEMPO_LIMITE);
  } catch (erro) {
    return { erro: mensagemErro(erro, 'Não foi possível excluir o fluxo. Tente novamente.') };
  }

  revalidatePath('/dashboard', 'layout');
}

// ---------------------------------------------------------------- enviar à mão

export type ResultadoEnvio = { erro: string } | { /** Linhas criadas agora. */ totalEnviado: number; /** Já tinham a sua linha. */ totalExistente: number };

/**
 * Cria no destino a linha dos registros escolhidos, sem olhar a regra do fluxo. Quem já tem a sua
 * fica como está. Envia quem pode editar os registros da origem, mesmo sem acesso ao destino.
 */
export async function enviarRegistro(fluxoIdTexto: unknown, selecaoBruta: unknown): Promise<ResultadoEnvio> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: SESSAO_EXPIRADA };

  const fluxoId = parseId(fluxoIdTexto);
  const pedido = fluxoId ? await prisma.fluxo.findUnique({ where: { id: fluxoId }, select: { Entidade_origem_id: true } }) : null;
  const acesso = pedido ? await acessoEntidade(pedido.Entidade_origem_id, usuario.id) : null;

  // Inexistente e sem acesso respondem igual.
  if (!pedido || !acesso || !podeEditarRegistro(acesso.papel)) return { erro: FLUXO_SUMIU };

  const selecao = selecaoSchema.safeParse(selecaoBruta);

  if (!selecao.success) return { erro: selecao.error.issues[0]?.message ?? 'Seleção inválida.' };

  const entidadeId = pedido.Entidade_origem_id;
  let resultado: ResultadoEnvio;

  try {
    resultado = await emTransacao(async (tx) => {
      await travarEntidade(tx, entidadeId, 'exclusiva');

      const [fluxo] = await listarFluxo(tx, { id: fluxoId! });

      if (!fluxo) throw new ErroIntegridade(FLUXO_SUMIU);

      const lista_campo = await listarCampo(entidadeId, tx);
      // Filtros só por campos que a pessoa vê: contar por um campo escondido revelaria o valor dele.
      const { lista_id, mudou } = await resolverSelecao(tx, entidadeId, filtrarCampo(acesso, lista_campo), selecao.data);

      if (mudou) throw new ErroIntegridade('Os registros que atendem aos filtros mudaram desde a seleção. Confira a tabela e tente de novo; nada foi enviado.');
      if (!lista_id.length) throw new ErroIntegridade('Nenhum dos registros selecionados existe mais.');

      const aviso = abrirAviso(tx, usuario.id);
      // Do mais antigo ao mais novo, para as linhas ficarem na mesma ordem no destino.
      const totalEnviado = await enviar(tx, aviso, fluxo, lista_campo, lista_id.reverse(), true);

      await aviso.gravar();

      return { totalEnviado, totalExistente: lista_id.length - totalEnviado };
    }, TEMPO_LIMITE);
  } catch (erro) {
    return { erro: mensagemErro(erro, 'Não foi possível enviar os registros. Tente novamente.') };
  }

  revalidatePath(`/dashboard/areas/${acesso.areaId}/entidades/${entidadeId}`);

  return resultado;
}
