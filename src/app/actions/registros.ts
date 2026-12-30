'use server';

import { Prisma } from '@/../prisma/prisma/client';
import { acessoEntidade, filtrarCampo, podeEditarRegistro, podeUsarFormulario } from '@/lib/acesso';
import { resolverSelecao } from '@/lib/consulta-registros';
import { verificarSessao } from '@/lib/dal';
import { hoje } from '@/lib/datas';
import { indexarRegistro } from '@/lib/indices';
import {
  conflitoConcorrencia,
  descreverReferencia,
  emTransacao,
  ErroIntegridade,
  listarReferenciaRegistro,
  MENSAGEM_CONFLITO,
  travarEntidade,
  violouChaveEstrangeira,
  violouUnicidade,
} from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type CampoEntidade, layoutPreenchimento, lerDados, listarCampo } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { erroPorCampo, listarDiaEdicao, montarSchemaRegistro, valorParaEntrada, type ValorRegistro } from '@/lib/schemas/registros';
import { problemaValor } from '@/lib/schemas/regras';
import { selecaoSchema } from '@/lib/schemas/selecao';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

export type ResultadoRegistro = { erro: string; erroPorChave?: Record<string, string> } | { ok: true };

const entradaSchema = z.object({ Formulario_id: z.string().nullable(), valorPorChave: z.record(z.string(), z.union([z.string(), z.boolean()])) });

const novoRegistroSchema = entradaSchema.extend({ Entidade_id: z.string() });

const edicaoRegistroSchema = entradaSchema.extend({ Registro_id: z.string() });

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

type Gravacao = {
  /** Valores dos campos simples do formulário (vão para `registro.dados`). */
  lista_valor: [chave: string, valor: ValorRegistro][];
  /** Campos de relacionamento do formulário e o registro escolhido em cada um. */
  lista_relacionamento: { campoId: bigint; destinoId: bigint | null }[];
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

/**
 * Valida uma gravação DENTRO da transação (com a entidade já travada): formulário usado e
 * valores, pelas regras da entidade + formulário, com o mesmo schema zod do navegador.
 * Confere também se cada registro relacionado é da entidade certa; se ele for apagado ao
 * mesmo tempo, a chave estrangeira recusa o vínculo. As regras sobre atributos do objeto são
 * conferidas aqui, com os dados atuais dele.
 *
 * @param anterior O registro como está salvo, nas edições (ver `listarDiaEdicao`).
 */
async function validarGravacao(
  tx: Prisma.TransactionClient,
  entidadeId: bigint,
  formularioId: string | null,
  valorPorChave: Record<string, unknown>,
  anterior: { dados: Record<string, unknown>; destinoPorCampo: Map<bigint, bigint>; lista_dia: string[] } | null = null
): Promise<Gravacao> {
  const idFormulario = formularioId === null ? null : parseId(formularioId);

  if (formularioId !== null && !idFormulario) throw new ErroIntegridade('Formulário não encontrado.');

  const lista_campo = await listarCampo(entidadeId, tx);
  const layout = await layoutPreenchimento(entidadeId, idFormulario, lista_campo, tx);

  if (!layout) throw new ErroIntegridade('Formulário não encontrado. Recarregue a página.');

  const lista_regra = layout.lista_linha.flat();
  const original =
    anterior &&
    Object.fromEntries(
      lista_regra.map((regra) => [
        regra.chave,
        regra.tipo === 'relacionamento'
          ? (anterior.destinoPorCampo.get(BigInt(regra.campoId))?.toString() ?? '')
          : valorParaEntrada(regra.tipo, anterior.dados[regra.chave]),
      ])
    );
  const listarDia = listarDiaEdicao(valorPorChave, original, anterior?.lista_dia ?? []);
  const resultado = montarSchemaRegistro(lista_regra, listarDia).safeParse(valorPorChave);

  if (!resultado.success) throw new ErroCampo(resultado.error.issues[0]?.message ?? 'Dados inválidos.', erroPorCampo(resultado.error));

  const validado = resultado.data as Record<string, ValorRegistro>;
  const lista_valor = lista_regra
    .filter((regra) => regra.tipo !== 'relacionamento')
    .map((regra) => [regra.chave, validado[regra.chave]] as [string, ValorRegistro]);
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
    lista_valor,
    lista_relacionamento: lista_relacionamento.map(({ campoId, destinoId }) => ({ campoId, destinoId })),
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

      const gravacao = await validarGravacao(tx, entidadeId, resultado.data.Formulario_id, resultado.data.valorPorChave);
      const { lista_valor, lista_relacionamento } = gravacao;
      const dados = Object.fromEntries(lista_valor.filter(([, valor]) => valor !== null));

      const { id } = await tx.registro.create({
        data: {
          Entidade_id: entidadeId,
          dados: JSON.stringify(dados),
          Usuario_criador_id: usuario.id,
          Usuario_atualizador_id: usuario.id,
          lista_relacionamento: {
            create: lista_relacionamento.flatMap(({ campoId, destinoId }) =>
              destinoId ? [{ Campo_entidade_id: campoId, Registro_destino_id: destinoId }] : []
            ),
          },
        },
        select: { id: true },
      });

      await gravarIndice(tx, id, dados, gravacao, true);
    });
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: DESTINO_SUMIU };

    return respostaErro(erro, 'Não foi possível cadastrar o registro. Tente novamente.');
  }

  atualizarTela(acesso.areaId, entidadeId);

  return { ok: true };
}

/**
 * Salva a edição de um registro. O formulário é só uma "lente": só os campos que ele mostra
 * mudam; os demais valores — inclusive de campos ocultos — e os vínculos de relacionamentos
 * fora do formulário são preservados.
 */
export async function editarRegistro(entrada: unknown): Promise<ResultadoRegistro> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = edicaoRegistroSchema.safeParse(entrada);
  const registroId = resultado.success ? parseId(resultado.data.Registro_id) : null;

  if (!resultado.success || !registroId) return { erro: 'Dados inválidos.' };

  const registro = await prisma.registro.findUnique({ where: { id: registroId }, select: { Entidade_id: true } });
  const acesso = registro ? await acessoEntidade(registro.Entidade_id, usuario.id) : null;

  // Inexistente e sem acesso respondem igual, para não revelar quais registros existem.
  if (!registro || !acesso || !podeUsarFormulario(acesso, parseId(resultado.data.Formulario_id))) return { erro: SEM_PERMISSAO };

  try {
    await emTransacao(async (tx) => {
      await travarEntidade(tx, registro.Entidade_id, 'compartilhada');

      // Trava o registro: duas edições ao mesmo tempo (por formulários diferentes) não se sobrescrevem.
      const [atual] = await tx.$queryRaw<{ dados: string }[]>`SELECT dados FROM registro WHERE id = ${registroId} FOR UPDATE`;

      if (!atual) throw new ErroIntegridade('Este registro foi excluído. Recarregue a página.');

      const dados = lerDados(atual.dados);
      const salvo = await tx.registro.findUniqueOrThrow({
        where: { id: registroId },
        select: { criado_em: true, atualizado_em: true, lista_relacionamento: { select: { Campo_entidade_id: true, Registro_destino_id: true } } },
      });
      const destinoPorCampo = new Map(salvo.lista_relacionamento.map((vinculo) => [vinculo.Campo_entidade_id, vinculo.Registro_destino_id]));
      const gravacao = await validarGravacao(tx, registro.Entidade_id, resultado.data.Formulario_id, resultado.data.valorPorChave, {
        dados,
        destinoPorCampo,
        lista_dia: [hoje(salvo.criado_em), hoje(salvo.atualizado_em)],
      });

      const { lista_valor, lista_relacionamento } = gravacao;

      for (const [chave, valor] of lista_valor)
        if (valor === null) delete dados[chave];
        else dados[chave] = valor;

      await tx.registro.update({ where: { id: registroId }, data: { dados: JSON.stringify(dados), Usuario_atualizador_id: usuario.id } });
      await gravarIndice(tx, registroId, dados, gravacao);

      // Só os vínculos que mudaram: apagar o que não existe travaria gravações vizinhas (deadlock).
      const lista_mudanca = lista_relacionamento.filter(({ campoId, destinoId }) => (destinoPorCampo.get(campoId) ?? null) !== destinoId);
      const lista_id_antigo = lista_mudanca.flatMap(({ campoId }) => (destinoPorCampo.has(campoId) ? [campoId] : []));
      const lista_novo = lista_mudanca.flatMap(({ campoId, destinoId }) =>
        destinoId ? [{ Campo_entidade_id: campoId, Registro_origem_id: registroId, Registro_destino_id: destinoId }] : []
      );

      if (lista_id_antigo.length)
        await tx.registro_relacionamento.deleteMany({ where: { Registro_origem_id: registroId, Campo_entidade_id: { in: lista_id_antigo } } });
      if (lista_novo.length) await tx.registro_relacionamento.createMany({ data: lista_novo });
    });
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: DESTINO_SUMIU };

    return respostaErro(erro, 'Não foi possível salvar o registro. Tente novamente.');
  }

  atualizarTela(acesso.areaId, registro.Entidade_id);

  return { ok: true };
}

/**
 * Exclui um registro de fato. É recusado enquanto registros de OUTRAS entidades apontarem
 * para ele; vínculos vindos da própria entidade são removidos junto (o campo fica vazio
 * nesses registros). A chave estrangeira RESTRICT garante a regra mesmo com gravações
 * simultâneas.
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

      // Vínculos vindos da própria entidade (inclusive do registro para si mesmo) saem junto.
      await tx.registro_relacionamento.deleteMany({ where: { Registro_destino_id: registroId!, campo_entidade: { Entidade_id: entidadeId } } });
      await tx.registro.delete({ where: { id: registroId! } });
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

/** Registros apagados por comando (evita listas `IN` enormes). */
const PEDACO_EXCLUSAO = 2_000;

/**
 * Exclui vários registros de uma vez, com as mesmas regras da exclusão individual: quem é
 * referenciado por registros de OUTRAS entidades fica (e é informado); vínculos vindos da
 * própria entidade saem junto. Tudo numa transação: se o banco recusar algo no meio (um
 * vínculo novo surgiu), nada é excluído.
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
        const lista_id_bloqueado = new Set<bigint>();
        const porEntidade = new Map<string, Set<bigint>>();

        for (let inicio = 0; inicio < lista_id.length; inicio += PEDACO_EXCLUSAO) {
          const lista_vinculo = await tx.$queryRaw<{ origem: bigint; destino: bigint; entidade: string }[]>`
            SELECT rr.Registro_origem_id AS origem, rr.Registro_destino_id AS destino, e.nome AS entidade
            FROM registro_relacionamento rr
            JOIN campo_entidade c ON c.id = rr.Campo_entidade_id
            JOIN entidade e ON e.id = c.Entidade_id
            WHERE rr.Registro_destino_id IN (${Prisma.join(lista_id.slice(inicio, inicio + PEDACO_EXCLUSAO))}) AND c.Entidade_id <> ${entidadeId}`;

          for (const vinculo of lista_vinculo) {
            lista_id_bloqueado.add(BigInt(vinculo.destino));
            porEntidade.set(vinculo.entidade, (porEntidade.get(vinculo.entidade) ?? new Set()).add(BigInt(vinculo.origem)));
          }
        }

        const lista_id_excluir = lista_id.filter((id) => !lista_id_bloqueado.has(id));

        for (let inicio = 0; inicio < lista_id_excluir.length; inicio += PEDACO_EXCLUSAO) {
          const pedaco = lista_id_excluir.slice(inicio, inicio + PEDACO_EXCLUSAO);

          await tx.registro_relacionamento.deleteMany({ where: { Registro_destino_id: { in: pedaco }, campo_entidade: { Entidade_id: entidadeId } } });
          await tx.registro.deleteMany({ where: { id: { in: pedaco }, Entidade_id: entidadeId } });
        }

        const lista_referencia = [...porEntidade].map(([entidade, lista_origem]) => ({ entidade, total: lista_origem.size }));
        const aviso = lista_id_bloqueado.size
          ? `${lista_id_bloqueado.size} ${lista_id_bloqueado.size === 1 ? 'registro não foi excluído' : 'registros não foram excluídos'}: ${descreverReferencia(lista_referencia)} para ${lista_id_bloqueado.size === 1 ? 'ele' : 'eles'}.`
          : null;

        return { totalExcluido: lista_id_excluir.length, totalBloqueado: lista_id_bloqueado.size, aviso };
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
