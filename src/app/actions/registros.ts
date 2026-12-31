'use server';

import type { Prisma } from '@/../prisma/prisma/client';
import type { CampoPreenchimento, RegistroTabela } from '@/components/registros/tipos';
import { type AcessoEntidade, acessoEntidade, filtrarCampo, filtrarLayout, podeEditarRegistro, podeUsarFormulario } from '@/lib/acesso';
import { calcular } from '@/lib/calculos';
import { carregarRegistro, resolverSelecao } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { hoje } from '@/lib/datas';
import { listarCampoTabela } from '@/lib/edicao-tabela';
import { aoCadastrar, aoEditar, apagarRegistro, excluirLinha } from '@/lib/fluxos';
import { formatarValor } from '@/lib/formatos';
import { indexarRegistro } from '@/lib/indices';
import {
  conflitoConcorrencia,
  descreverReferencia,
  emTransacao,
  ErroIntegridade,
  listarReferenciaRegistro,
  listarVinculoRecebido,
  MENSAGEM_CONFLITO,
  travarEntidade,
  violouChaveEstrangeira,
  violouUnicidade,
} from '@/lib/integridade';
import { abrirAviso } from '@/lib/notificacoes';
import { prisma } from '@/lib/prisma';
import {
  aplicarMudanca,
  type CampoEntidade,
  gravarVinculo,
  layoutPreenchimento,
  lerDados,
  listarCampo,
  listarCampoAvulso,
  listarLayout,
  type Mudanca,
  travarRegistro,
  type Valores,
} from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { lerConfiguracaoFluxo, listarChaveAcompanhada, listarChaveTravada } from '@/lib/schemas/fluxos';
import { erroPorCampo, listarDiaEdicao, montarSchemaRegistro, valorParaEntrada, type ValorRegistro } from '@/lib/schemas/registros';
import { problemaValor } from '@/lib/schemas/regras';
import { selecaoSchema } from '@/lib/schemas/selecao';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

export type ResultadoRegistro =
  | {
      erro: string;
      erroPorChave?: Record<string, string>;
      /** O registro como está agora, quando ele mudou depois que a pessoa abriu a tela. */
      registro?: RegistroTabela | null;
    }
  | {
      ok: true;
      /** O registro depois de salvo, na edição de uma célula da tabela. */
      registro?: RegistroTabela | null;
    };

const entradaSchema = z.object({ Formulario_id: z.string().nullable(), valorPorChave: z.record(z.string(), z.string()) });

const novoRegistroSchema = entradaSchema.extend({
  Entidade_id: z.string(),
  /** Cadastro pela primeira linha da tabela, que também tem os campos fora do formulário (`listarCampoTabela`). */
  naTabela: z.boolean().default(false),
});

const edicaoRegistroSchema = entradaSchema.extend({
  Registro_id: z.string(),
  /** Numa linha de fluxo: o registro como a pessoa o tinha na tela ao salvar. */
  vistoPorChave: z.record(z.string(), z.string()).default({}),
});

const edicaoCelulaSchema = edicaoRegistroSchema.omit({ valorPorChave: true }).extend({ chave: z.string().max(36), valor: z.string() });

const SEM_PERMISSAO = 'Você não tem permissão para alterar registros desta entidade.';
const VALOR_REPETIDO = 'Outro registro acabou de ser salvo com um valor que não pode se repetir. Confira os campos únicos e tente de novo.';
const DESTINO_SUMIU = 'Um dos registros escolhidos não existe mais. Recarregue a página e escolha outro.';

/** Erro de validação de campo, para destacar o campo no formulário. */
class ErroCampo extends ErroIntegridade {
  constructor(
    mensagem: string,
    readonly erroPorChave: Record<string, string>
  ) {
    super(mensagem);
  }
}

/** A linha do fluxo mudou depois que a pessoa abriu a tela. */
class ErroVisto extends ErroCampo {}

/** O que o formulário muda no registro, já validado. */
type Gravacao = Mudanca & {
  lista_campo: CampoEntidade[];
  /** Nome de cada campo no formulário, pela chave, para as mensagens de erro. */
  rotuloPorChave: Map<string, string>;
};

/** Atualiza os índices do registro, na mesma transação. Valor repetido em campo único desfaz a gravação. */
async function gravarIndice(
  tx: Prisma.TransactionClient,
  registroId: bigint,
  dados: Record<string, unknown>,
  { lista_campo, rotuloPorChave }: Gravacao,
  novo = false
) {
  const lista_repetido = await indexarRegistro(tx, registroId, lista_campo, dados, novo);

  if (!lista_repetido.length) return;

  const erroPorChave = Object.fromEntries(
    lista_repetido.map(({ chave, nome }) => [chave, `Já existe um registro com este valor em "${rotuloPorChave.get(chave) ?? nome}", que não pode se repetir.`])
  );

  throw new ErroCampo(Object.values(erroPorChave)[0], erroPorChave);
}

/** Valor do campo como ele aparece no formulário: o texto do input ou o ID do registro escolhido. */
const entradaAtual = ({ id, chave, tipo }: Pick<CampoEntidade, 'id' | 'chave' | 'tipo'>, { dados, destinoPorCampo }: Valores) =>
  tipo === 'relacionamento' ? (destinoPorCampo.get(id)?.toString() ?? '') : valorParaEntrada(dados[chave]);

/**
 * Ninguém salva uma linha de fluxo sem ter visto o que ela diz agora: quem confere uma venda confere
 * o valor atual dela, não o de quando abriu a tela.
 *
 * @param lista_campo O que pode ter mudado sem a pessoa saber. Só campos que ela vê: avisar de outro revelaria o valor dele.
 */
function conferirVisto(lista_campo: CampoEntidade[], atual: Valores, vistoPorChave: Record<string, string>) {
  const lista_mudou = lista_campo.filter((campo) => entradaAtual(campo, atual) !== vistoPorChave[campo.chave]);

  if (!lista_mudou.length) return;

  const lista_descricao = lista_mudou.map((campo) => {
    if (!entradaAtual(campo, atual)) return `"${campo.nome}" (agora vazio)`;

    return campo.tipo === 'relacionamento'
      ? `"${campo.nome}"`
      : `"${campo.nome}" (agora ${formatarValor(campo.tipo, atual.dados[campo.chave], campo.formato)})`;
  });

  throw new ErroVisto(
    `Este registro mudou depois que você o abriu: ${lista_descricao.join(', ')}. Confira e salve de novo.`,
    Object.fromEntries(lista_mudou.map((campo) => [campo.chave, 'Mudou agora há pouco. Confira antes de salvar.']))
  );
}

/** Campos que a gravação pode mudar, com as regras de cada um: os do formulário e, na tabela, também os que estão fora dele. */
async function listarRegra(
  tx: Prisma.TransactionClient,
  acesso: AcessoEntidade,
  entidadeId: bigint,
  formulario: string | null,
  naTabela: boolean,
  lista_campo: CampoEntidade[]
): Promise<CampoPreenchimento[]> {
  const formularioId = formulario === null ? null : parseId(formulario);

  if (formulario !== null && !formularioId) throw new ErroIntegridade('Formulário não encontrado.');

  const lista_layout = naTabela ? filtrarLayout(acesso, await listarLayout(entidadeId, lista_campo, tx)) : [];
  const layout = naTabela
    ? lista_layout.find((item) => item.id === (formularioId?.toString() ?? null))
    : await layoutPreenchimento(entidadeId, formularioId, lista_campo, tx);

  if (!layout) throw new ErroIntegridade('Formulário não encontrado. Recarregue a página.');
  // Um campo calculado pode estar no formulário, mas só para leitura.
  if (!naTabela) return layout.lista_linha.flat().filter((campo) => !campo.calculado);

  // Quem recebeu só alguns formulários não altera o que está fora deles.
  return listarCampoTabela(layout, lista_layout, acesso.lista_id_formulario ? [] : listarCampoAvulso(lista_campo, lista_layout));
}

/**
 * Valida os valores de uma gravação DENTRO da transação (com a entidade já travada), pelas regras
 * da entidade + formulário, com o mesmo schema zod do navegador.
 * Confere também se cada registro relacionado é da entidade certa; se ele for apagado ao
 * mesmo tempo, a chave estrangeira recusa o vínculo. As regras sobre atributos do objeto são
 * conferidas aqui, com os dados atuais dele.
 *
 * @param lista_regra Os campos que mudam (ver `listarRegra`). Valores de outros campos são ignorados.
 * @param anterior O registro como está salvo, nas edições (ver `listarDiaEdicao`).
 */
async function validarGravacao(
  tx: Prisma.TransactionClient,
  lista_campo: CampoEntidade[],
  lista_regra: CampoPreenchimento[],
  valorPorChave: Record<string, unknown>,
  anterior: (Valores & { lista_dia: string[] }) | null = null
): Promise<Gravacao> {
  const original = anterior && Object.fromEntries(lista_regra.map((regra) => [regra.chave, entradaAtual({ ...regra, id: BigInt(regra.campoId) }, anterior)]));
  const listarDia = listarDiaEdicao(valorPorChave, original, anterior?.lista_dia ?? []);
  const resultado = montarSchemaRegistro(lista_regra, listarDia).safeParse(valorPorChave);

  if (!resultado.success) throw new ErroCampo(resultado.error.issues[0]?.message ?? 'Dados inválidos.', erroPorCampo(resultado.error));

  const validado = resultado.data as Record<string, ValorRegistro>;
  const lista_relacionamento = lista_regra
    .filter((regra) => regra.tipo === 'relacionamento')
    .map((regra) => ({ regra, campoId: BigInt(regra.campoId), destinoId: validado[regra.chave] ? BigInt(validado[regra.chave] as string) : null }));

  const lista_id_destino = lista_relacionamento.flatMap((item) => (item.destinoId ? [item.destinoId] : []));
  const lista_destino = lista_id_destino.length
    ? await tx.registro.findMany({ where: { id: { in: lista_id_destino } }, select: { id: true, Entidade_id: true, dados: true } })
    : [];
  const destinoPorId = new Map(lista_destino.map((destino) => [destino.id, destino]));

  for (const { regra, destinoId } of lista_relacionamento) {
    if (!destinoId) continue;

    const destino = destinoPorId.get(destinoId);
    const mensagem =
      destino?.Entidade_id.toString() === regra.destinoId
        ? problemaValor(regra, destinoId, listarDia(regra.chave), lerDados(destino!.dados))
        : `O registro escolhido em "${regra.rotulo}" não existe mais. Escolha outro.`;

    if (mensagem) throw new ErroCampo(mensagem, { [regra.chave]: mensagem });
  }

  return {
    valorPorChave: Object.fromEntries(lista_regra.filter((regra) => regra.tipo !== 'relacionamento').map((regra) => [regra.chave, validado[regra.chave]])),
    destinoPorCampo: new Map(lista_relacionamento.map(({ campoId, destinoId }) => [campoId, destinoId])),
    lista_campo,
    rotuloPorChave: new Map(lista_regra.map((regra) => [regra.chave, regra.rotulo])),
  };
}

/** Converte os erros de uma transação de registro na resposta da action. */
function respostaErro(erro: unknown, padrao: string): ResultadoRegistro {
  if (erro instanceof ErroCampo) return { erro: erro.message, erroPorChave: erro.erroPorChave };
  if (erro instanceof ErroIntegridade) return { erro: erro.message };
  if (violouUnicidade(erro)) return { erro: VALOR_REPETIDO };
  if (conflitoConcorrencia(erro)) return { erro: MENSAGEM_CONFLITO };

  return { erro: padrao };
}

function atualizarTela(areaId: bigint, entidadeId: bigint) {
  revalidatePath(`/dashboard/areas/${areaId}/entidades/${entidadeId}`);
  revalidatePath(`/dashboard/areas/${areaId}`);
}

/** Cadastra um registro pela entidade e formulário informados. */
export async function criarRegistro(entrada: unknown): Promise<ResultadoRegistro> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = novoRegistroSchema.safeParse(entrada);
  const entidadeId = resultado.success ? parseId(resultado.data.Entidade_id) : null;

  if (!resultado.success || !entidadeId) return { erro: 'Dados inválidos.' };

  const acesso = await acessoEntidade(entidadeId, usuario.id);

  if (!acesso || !podeUsarFormulario(acesso, parseId(resultado.data.Formulario_id))) return { erro: SEM_PERMISSAO };

  try {
    await emTransacao(async (tx) => {
      if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const lista_campo = await listarCampo(entidadeId, tx);
      const lista_regra = await listarRegra(tx, acesso, entidadeId, resultado.data.Formulario_id, resultado.data.naTabela, lista_campo);
      const gravacao = await validarGravacao(tx, lista_campo, lista_regra, resultado.data.valorPorChave);
      const { dados: preenchido, destinoPorCampo } = aplicarMudanca({ dados: {}, destinoPorCampo: new Map() }, gravacao);
      const dados = calcular(lista_campo, preenchido);

      const registro = await tx.registro.create({
        data: { Entidade_id: entidadeId, dados: JSON.stringify(dados), Usuario_criador_id: usuario.id, Usuario_atualizador_id: usuario.id },
        select: { id: true, criado_em: true, atualizado_em: true, Usuario_criador_id: true, Usuario_atualizador_id: true },
      });

      const aviso = abrirAviso(tx, usuario.id);

      await gravarVinculo(tx, registro.id, new Map(), destinoPorCampo);
      await gravarIndice(tx, registro.id, dados, gravacao, true);
      await aoCadastrar(tx, aviso, entidadeId, lista_campo, [{ ...registro, dados, destinoPorCampo }]);
      await aviso.gravar();
    });
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: DESTINO_SUMIU };

    return respostaErro(erro, 'Não foi possível cadastrar o registro. Tente novamente.');
  }

  atualizarTela(acesso.areaId, entidadeId);

  return { ok: true };
}

/**
 * Salva a edição de um registro pelo formulário, que é só uma "lente": só os campos que ele mostra
 * mudam; os demais valores — inclusive de campos ocultos — e os vínculos de relacionamentos
 * fora do formulário são preservados. Numa linha criada por um fluxo, as colunas trazidas da origem
 * não mudam aqui.
 */
export async function editarRegistro(entrada: unknown): Promise<ResultadoRegistro> {
  const resultado = edicaoRegistroSchema.safeParse(entrada);

  return resultado.success ? gravarEdicao(resultado.data) : { erro: 'Dados inválidos.' };
}

/**
 * Salva uma célula da tabela. Só ela é conferida e gravada: o que o registro já tinha a corrigir em
 * outras colunas continua apontado, sem impedir esta alteração.
 *
 * Devolve a linha atualizada em vez de recarregar a tela: um registro que deixou de atender ao
 * filtro não some enquanto a pessoa ainda edita (ver `useEdicaoTabela`).
 */
export async function editarCelula(entrada: unknown): Promise<ResultadoRegistro> {
  const resultado = edicaoCelulaSchema.safeParse(entrada);

  if (!resultado.success) return { erro: 'Dados inválidos.' };

  const { chave, valor, ...edicao } = resultado.data;

  return gravarEdicao({ ...edicao, valorPorChave: { [chave]: valor } }, chave);
}

/** @param chaveCelula A única coluna que muda, na edição pela tabela; `null` = os campos do formulário. */
async function gravarEdicao(
  { Registro_id, Formulario_id, valorPorChave, vistoPorChave }: z.output<typeof edicaoRegistroSchema>,
  chaveCelula: string | null = null
): Promise<ResultadoRegistro> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const registroId = parseId(Registro_id);
  const registro = registroId ? await prisma.registro.findUnique({ where: { id: registroId }, select: { Entidade_id: true } }) : null;
  const acesso = registro ? await acessoEntidade(registro.Entidade_id, usuario.id) : null;

  // Inexistente e sem acesso respondem igual, para não revelar quais registros existem.
  if (!registroId || !registro || !acesso || !podeUsarFormulario(acesso, parseId(Formulario_id))) return { erro: SEM_PERMISSAO };

  const entidadeId = registro.Entidade_id;

  async function carregarAtual() {
    const lista_campo = filtrarCampo(acesso!, await listarCampo(entidadeId));

    return carregarRegistro(entidadeId, registroId!, lista_campo, filtrarLayout(acesso!, await listarLayout(entidadeId, lista_campo)));
  }

  try {
    await emTransacao(async (tx) => {
      await travarEntidade(tx, entidadeId, 'compartilhada');

      const anterior = await travarRegistro(tx, registroId);

      if (!anterior) throw new ErroIntegridade('Este registro foi excluído. Recarregue a página.');

      const { recebimento, ...salvo } = await tx.registro.findUniqueOrThrow({
        where: { id: registroId },
        select: { criado_em: true, atualizado_em: true, recebimento: { select: { alterado: true, fluxo: { select: { configuracao: true } } } } },
      });
      const configuracao = recebimento && lerConfiguracaoFluxo(recebimento.fluxo.configuracao);
      const lista_chave_travada = configuracao ? listarChaveTravada(configuracao) : [];
      const lista_campo = await listarCampo(entidadeId, tx);
      // As colunas que só mudam pela origem do fluxo ficam de fora.
      const lista_regra = (await listarRegra(tx, acesso, entidadeId, Formulario_id, chaveCelula !== null, lista_campo)).filter(
        ({ chave }) => !lista_chave_travada.includes(chave) && (chaveCelula === null || chave === chaveCelula)
      );

      if (chaveCelula !== null && !lista_regra.length) throw new ErroIntegridade('Esta coluna não pode mais ser alterada aqui. Recarregue a página.');

      const gravacao = await validarGravacao(tx, lista_campo, lista_regra, valorPorChave, {
        ...anterior,
        lista_dia: [hoje(salvo.criado_em), hoje(salvo.atualizado_em)],
      });

      if (configuracao) {
        const lista_chave = listarChaveAcompanhada(configuracao);
        // Só uma tela aberta antes de o fluxo trazer a coluna envia um valor para ela: a pessoa precisa saber que ele não vale.
        const digitadoPorChave = Object.fromEntries(Object.entries(valorPorChave).filter(([chave]) => lista_chave_travada.includes(chave)));

        conferirVisto(
          filtrarCampo(acesso, lista_campo).filter((campo) => lista_chave.includes(campo.chave)),
          anterior,
          { ...vistoPorChave, ...digitadoPorChave }
        );
      }

      const { dados: preenchido, destinoPorCampo } = aplicarMudanca(anterior, gravacao);
      const atual: Valores = { dados: calcular(lista_campo, preenchido), destinoPorCampo };
      const aviso = abrirAviso(tx, usuario.id);

      await tx.registro.update({ where: { id: registroId }, data: { dados: JSON.stringify(atual.dados), Usuario_atualizador_id: usuario.id } });
      await gravarIndice(tx, registroId, atual.dados, gravacao);
      await gravarVinculo(tx, registroId, anterior.destinoPorCampo, atual.destinoPorCampo);

      // A partir daqui, excluir o registro de origem não leva mais esta linha junto.
      if (recebimento && !recebimento.alterado && lista_campo.some((campo) => entradaAtual(campo, anterior) !== entradaAtual(campo, atual)))
        await tx.fluxo_registro.update({ where: { Registro_destino_id: registroId }, data: { alterado: true } });

      await aoEditar(tx, aviso, entidadeId, lista_campo, [{ anterior, atual: { id: registroId, ...atual } }]);
      await aviso.gravar();
    });
  } catch (erro) {
    if (erro instanceof ErroVisto) {
      if (chaveCelula === null) atualizarTela(acesso.areaId, entidadeId);

      return { erro: erro.message, erroPorChave: erro.erroPorChave, registro: await carregarAtual() };
    }
    if (violouChaveEstrangeira(erro)) return { erro: DESTINO_SUMIU };

    return respostaErro(erro, 'Não foi possível salvar o registro. Tente novamente.');
  }

  if (chaveCelula !== null) return { ok: true, registro: await carregarAtual() };

  atualizarTela(acesso.areaId, entidadeId);

  return { ok: true };
}

/** Por que um registro com linha em outra entidade não pode ser excluído. */
const bloqueioLinha = (entidade: string) => `em ${entidade} já foi alterada ou é usada por outros registros`;

/**
 * Exclui um registro de fato. É recusado enquanto registros de OUTRAS entidades apontarem
 * para ele; vínculos vindos da própria entidade são removidos junto (o campo fica vazio
 * nesses registros). A linha criada por um fluxo sai junto, se ninguém mexeu nela; senão, também
 * recusa. As chaves estrangeiras RESTRICT garantem as regras mesmo com gravações simultâneas.
 */
export async function excluirRegistro(registroIdTexto: unknown): Promise<ResultadoRegistro> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const registroId = parseId(registroIdTexto);
  const registro = registroId ? await prisma.registro.findUnique({ where: { id: registroId }, select: { Entidade_id: true } }) : null;
  const acesso = registro ? await acessoEntidade(registro.Entidade_id, usuario.id) : null;

  // Inexistente e sem acesso respondem igual, para não revelar quais registros existem.
  if (!registro || !acesso || !podeEditarRegistro(acesso.papel)) return { erro: SEM_PERMISSAO };

  const entidadeId = registro.Entidade_id;
  const bloqueio = (descricao: string) => `Não é possível excluir: ${descricao} para este registro. Remova esses vínculos antes.`;

  try {
    await emTransacao(async (tx) => {
      await travarEntidade(tx, entidadeId, 'compartilhada');

      const lista_referencia = await listarReferenciaRegistro(tx, registroId!, entidadeId);

      if (lista_referencia.length) throw new ErroIntegridade(bloqueio(descreverReferencia(lista_referencia)));

      const aviso = abrirAviso(tx, usuario.id);
      const entidadeLinha = (await excluirLinha(tx, aviso, [registroId!])).get(registroId!);

      if (entidadeLinha)
        throw new ErroIntegridade(`Não é possível excluir: a linha deste registro ${bloqueioLinha(entidadeLinha)}. Exclua antes a linha em ${entidadeLinha}.`);

      await apagarRegistro(tx, aviso, entidadeId, [registroId!]);
      await aviso.gravar();
    });
  } catch (erro) {
    // Um vínculo de outra entidade surgiu entre a verificação e a exclusão: o banco recusou.
    if (violouChaveEstrangeira(erro)) return { erro: bloqueio('registros de outras entidades apontam') };

    return respostaErro(erro, 'Não foi possível excluir o registro. Tente novamente.');
  }

  atualizarTela(acesso.areaId, entidadeId);

  return { ok: true };
}

export type ResultadoExclusao = { erro: string } | { totalExcluido: number; totalBloqueado: number; aviso: string | null };

const contarRegistro = (total: number) => `${total.toLocaleString('pt-BR')} ${total === 1 ? 'registro não foi excluído' : 'registros não foram excluídos'}`;

/**
 * Exclui vários registros de uma vez, com as mesmas regras da exclusão individual: quem é
 * referenciado por registros de OUTRAS entidades, ou tem uma linha de fluxo já alterada, fica (e é
 * informado); vínculos vindos da própria entidade saem junto. Tudo numa transação: se o banco
 * recusar algo no meio (um vínculo novo surgiu), nada é excluído.
 *
 * Na seleção "todos que atendem aos filtros", os registros são recalculados aqui; se o número
 * não for o que a pessoa viu, nada é excluído.
 */
export async function excluirListaRegistro(entidadeIdTexto: unknown, selecaoBruta: unknown): Promise<ResultadoExclusao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const entidadeId = parseId(entidadeIdTexto);
  const acesso = entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || !acesso || !podeEditarRegistro(acesso.papel)) return { erro: SEM_PERMISSAO };

  const selecao = selecaoSchema.safeParse(selecaoBruta);

  if (!selecao.success) return { erro: selecao.error.issues[0]?.message ?? 'Seleção inválida.' };

  let resultado: { totalExcluido: number; totalBloqueado: number; aviso: string | null };

  try {
    resultado = await emTransacao(
      async (tx) => {
        if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

        // Filtros só por campos que a pessoa vê: contar por um campo escondido revelaria o valor dele.
        const lista_campo = filtrarCampo(acesso, await listarCampo(entidadeId, tx));
        const { lista_id, mudou } = await resolverSelecao(tx, entidadeId, lista_campo, selecao.data);

        if (mudou)
          throw new ErroIntegridade('Os registros que atendem aos filtros mudaram desde a seleção. Confira a tabela e tente de novo; nada foi excluído.');

        if (!lista_id.length) throw new ErroIntegridade('Nenhum dos registros selecionados existe mais.');

        // Referenciados por outras entidades (todos os vínculos, inclusive de campos ocultos).
        const lista_vinculo = await listarVinculoRecebido(tx, entidadeId, lista_id);
        const lista_id_referenciado = new Set(lista_vinculo.map((vinculo) => vinculo.destino));
        const lista_id_livre = lista_id.filter((id) => !lista_id_referenciado.has(id));
        const aviso = abrirAviso(tx, usuario.id);
        const entidadePorRegistro = await excluirLinha(tx, aviso, lista_id_livre);
        const lista_id_excluir = lista_id_livre.filter((id) => !entidadePorRegistro.has(id));

        await apagarRegistro(tx, aviso, entidadeId, lista_id_excluir);
        await aviso.gravar();

        const lista_referencia = [...Map.groupBy(lista_vinculo, (vinculo) => vinculo.entidade)].map(([entidade, lista]) => ({
          entidade,
          total: new Set(lista.map((vinculo) => vinculo.origem)).size,
        }));
        const lista_aviso = [
          ...(lista_vinculo.length
            ? [
                `${contarRegistro(lista_id_referenciado.size)}: ${descreverReferencia(lista_referencia)} para ${lista_id_referenciado.size === 1 ? 'ele' : 'eles'}.`,
              ]
            : []),
          ...[...Map.groupBy(entidadePorRegistro.values(), (entidade) => entidade)].map(
            ([entidade, lista]) => `${contarRegistro(lista.length)}: a linha ${lista.length === 1 ? 'dele' : 'deles'} ${bloqueioLinha(entidade)}.`
          ),
        ];

        return { totalExcluido: lista_id_excluir.length, totalBloqueado: lista_id.length - lista_id_excluir.length, aviso: lista_aviso.join(' ') || null };
      },
      // Milhares de registros podem levar mais que os 5 s padrão de uma transação.
      { tempoLimite: 120_000 }
    );
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: 'Um dos registros passou a ser referenciado durante a exclusão. Nada foi excluído; tente de novo.' };

    return respostaErro(erro, 'Não foi possível excluir os registros. Tente novamente.') as { erro: string };
  }

  atualizarTela(acesso.areaId, entidadeId);

  return resultado;
}
