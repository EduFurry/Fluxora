'use server';

import { Prisma } from '@/../prisma/prisma/client';
import { papelNaEntidade, podeEditarRegistros } from '@/lib/acesso';
import { idsDaSelecao } from '@/lib/consulta-registros';
import { verifySession } from '@/lib/dal';
import { hoje } from '@/lib/datas';
import { indexarRegistro } from '@/lib/indices';
import {
  conflitoDeConcorrencia,
  descreverReferencias,
  emTransacao,
  ErroIntegridade,
  MENSAGEM_CONFLITO,
  referenciasExternasAoRegistro,
  travarEntidade,
  violouChaveEstrangeira,
  violouUnicidade,
} from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type CampoEntidade, camposDaEntidade, layoutDoPreenchimento, lerDados } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { diasDaEdicao, errosPorCampo, montarSchemaRegistro, valorParaEntrada, type ValorRegistro } from '@/lib/schemas/registros';
import { problemaDoValor } from '@/lib/schemas/regras';
import { selecaoSchema } from '@/lib/schemas/selecao';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

export type ResultadoRegistro = { erro: string; errosCampos?: Record<string, string> } | { ok: true };

const entradaSchema = z.object({ Formulario_id: z.string().nullable(), valores: z.record(z.string(), z.union([z.string(), z.boolean()])) });

const novoRegistroSchema = entradaSchema.extend({ Entidade_id: z.string() });

const edicaoRegistroSchema = entradaSchema.extend({ Registro_id: z.string() });

const SEM_PERMISSAO = 'Você não tem permissão para alterar registros desta entidade.';
const VALOR_REPETIDO = 'Outro registro acabou de ser salvo com um valor que não pode se repetir. Confira os campos únicos e tente de novo.';
const DESTINO_SUMIU = 'Um dos registros escolhidos não existe mais. Recarregue a página e escolha outro.';

/** Erro de validação de campo, para destacar o campo no formulário. */
class ErroDeCampo extends ErroIntegridade {
  constructor(
    mensagem: string,
    readonly errosCampos: Record<string, string>
  ) {
    super(mensagem);
  }
}

type Gravacao = {
  /** Valores dos campos simples do formulário (vão para `registros.dados`). */
  simples: [chave: string, valor: ValorRegistro][];
  /** Campos de relacionamento do formulário e o registro escolhido em cada um. */
  relacionais: { campoId: bigint; destinoId: bigint | null }[];
  campos: CampoEntidade[];
  /** Nome de cada campo no formulário, pela chave, para as mensagens de erro. */
  rotulos: Map<string, string>;
};

/** Atualiza os índices do registro, na mesma transação. Valor repetido em campo único desfaz a gravação. */
async function gravarIndices(tx: Prisma.TransactionClient, registroId: bigint, dados: Record<string, unknown>, { campos, rotulos }: Gravacao) {
  const repetidos = await indexarRegistro(tx, registroId, campos, dados);

  if (!repetidos.length) return;

  const erros = Object.fromEntries(
    repetidos.map(({ chave, nome }) => [chave, `Já existe um registro com este valor em "${rotulos.get(chave) ?? nome}", que não pode se repetir.`])
  );

  throw new ErroDeCampo(Object.values(erros)[0], erros);
}

/**
 * Valida uma gravação DENTRO da transação (com a entidade já travada): formulário usado e
 * valores, pelas regras da entidade + formulário, com o mesmo schema zod do navegador.
 * Confere também se cada registro relacionado é da entidade certa; se ele for apagado ao
 * mesmo tempo, a chave estrangeira recusa o vínculo. As regras sobre atributos do objeto são
 * conferidas aqui, com os dados atuais dele.
 *
 * @param anterior O registro como está salvo, nas edições (ver `diasDaEdicao`).
 */
async function validarGravacao(
  tx: Prisma.TransactionClient,
  entidadeId: bigint,
  formularioId: string | null,
  valores: Record<string, unknown>,
  anterior: { dados: Record<string, unknown>; destinos: Map<bigint, bigint>; dias: string[] } | null = null
): Promise<Gravacao> {
  const idFormulario = formularioId === null ? null : parseId(formularioId);

  if (formularioId !== null && !idFormulario) throw new ErroIntegridade('Formulário não encontrado.');

  const campos = await camposDaEntidade(entidadeId, tx);
  const layout = await layoutDoPreenchimento(entidadeId, idFormulario, campos, tx);

  if (!layout) throw new ErroIntegridade('Formulário não encontrado. Recarregue a página.');

  const regras = layout.linhas.flat();
  const originais =
    anterior &&
    Object.fromEntries(
      regras.map((regra) => [
        regra.chave,
        regra.tipo === 'relacionamento'
          ? (anterior.destinos.get(BigInt(regra.campoId))?.toString() ?? '')
          : valorParaEntrada(regra.tipo, anterior.dados[regra.chave]),
      ])
    );
  const dias = diasDaEdicao(valores, originais, anterior?.dias ?? []);
  const resultado = montarSchemaRegistro(regras, dias).safeParse(valores);

  if (!resultado.success) throw new ErroDeCampo(resultado.error.issues[0]?.message ?? 'Dados inválidos.', errosPorCampo(resultado.error));

  const validados = resultado.data as Record<string, ValorRegistro>;
  const simples = regras.filter((regra) => regra.tipo !== 'relacionamento').map((regra) => [regra.chave, validados[regra.chave]] as [string, ValorRegistro]);
  const relacionais = regras
    .filter((regra) => regra.tipo === 'relacionamento')
    .map((regra) => ({ regra, campoId: BigInt(regra.campoId), destinoId: validados[regra.chave] ? BigInt(validados[regra.chave] as string) : null }));

  const idsDestino = relacionais.flatMap((item) => (item.destinoId ? [item.destinoId] : []));
  const destinos = idsDestino.length
    ? await tx.registros.findMany({ where: { id: { in: idsDestino } }, select: { id: true, Entidade_id: true, dados: true } })
    : [];
  const destinoPorId = new Map(destinos.map((destino) => [destino.id, destino]));

  for (const { regra, destinoId } of relacionais) {
    if (!destinoId) continue;

    const destino = destinoPorId.get(destinoId);
    const mensagem =
      destino?.Entidade_id.toString() === regra.destinoId
        ? problemaDoValor(regra, destinoId, dias(regra.chave), lerDados(destino!.dados))
        : `O registro escolhido em "${regra.rotulo}" não existe mais. Escolha outro.`;

    if (mensagem) throw new ErroDeCampo(mensagem, { [regra.chave]: mensagem });
  }

  return {
    simples,
    relacionais: relacionais.map(({ campoId, destinoId }) => ({ campoId, destinoId })),
    campos,
    rotulos: new Map(regras.map((regra) => [regra.chave, regra.rotulo])),
  };
}

/** Converte os erros de uma transação de registro na resposta da action. */
function respostaDeErro(erro: unknown, padrao: string): ResultadoRegistro {
  if (erro instanceof ErroDeCampo) return { erro: erro.message, errosCampos: erro.errosCampos };
  if (erro instanceof ErroIntegridade) return { erro: erro.message };
  if (violouUnicidade(erro)) return { erro: VALOR_REPETIDO };
  if (conflitoDeConcorrencia(erro)) return { erro: MENSAGEM_CONFLITO };

  return { erro: padrao };
}

function atualizarTelas(areaId: bigint, entidadeId: bigint) {
  revalidatePath(`/dashboard/areas/${areaId}/entidades/${entidadeId}`);
  revalidatePath(`/dashboard/areas/${areaId}`);
}

/** Cadastra um registro pela entidade e formulário informados. */
export async function criarRegistro(entrada: unknown): Promise<ResultadoRegistro> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = novoRegistroSchema.safeParse(entrada);
  const entidadeId = resultado.success ? parseId(resultado.data.Entidade_id) : null;

  if (!resultado.success || !entidadeId) return { erro: 'Dados inválidos.' };

  const acesso = await papelNaEntidade(entidadeId, usuario.id);

  if (!acesso || !podeEditarRegistros(acesso.papel)) return { erro: SEM_PERMISSAO };

  try {
    await emTransacao(async (tx) => {
      if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const gravacao = await validarGravacao(tx, entidadeId, resultado.data.Formulario_id, resultado.data.valores);
      const { simples, relacionais } = gravacao;
      const dados = Object.fromEntries(simples.filter(([, valor]) => valor !== null));

      const { id } = await tx.registros.create({
        data: {
          Entidade_id: entidadeId,
          dados: JSON.stringify(dados),
          Usuario_criador_id: usuario.id,
          Usuario_atualizador_id: usuario.id,
          registros_relacionamentos_registros_relacionamentos_Registro_origem_idToregistros: {
            create: relacionais.flatMap(({ campoId, destinoId }) => (destinoId ? [{ Campo_entidade_id: campoId, Registro_destino_id: destinoId }] : [])),
          },
        },
        select: { id: true },
      });

      await gravarIndices(tx, id, dados, gravacao);
    });
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: DESTINO_SUMIU };

    return respostaDeErro(erro, 'Não foi possível cadastrar o registro. Tente novamente.');
  }

  atualizarTelas(acesso.areaId, entidadeId);

  return { ok: true };
}

/**
 * Salva a edição de um registro. O formulário é só uma "lente": só os campos que ele mostra
 * mudam; os demais valores — inclusive de campos ocultos — e os vínculos de relacionamentos
 * fora do formulário são preservados.
 */
export async function editarRegistro(entrada: unknown): Promise<ResultadoRegistro> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = edicaoRegistroSchema.safeParse(entrada);
  const registroId = resultado.success ? parseId(resultado.data.Registro_id) : null;

  if (!resultado.success || !registroId) return { erro: 'Dados inválidos.' };

  const registro = await prisma.registros.findUnique({ where: { id: registroId }, select: { Entidade_id: true } });
  const acesso = registro ? await papelNaEntidade(registro.Entidade_id, usuario.id) : null;

  // Inexistente e sem acesso respondem igual, para não revelar quais registros existem.
  if (!registro || !acesso || !podeEditarRegistros(acesso.papel)) return { erro: SEM_PERMISSAO };

  try {
    await emTransacao(async (tx) => {
      await travarEntidade(tx, registro.Entidade_id, 'compartilhada');

      // Trava o registro: duas edições ao mesmo tempo (por formulários diferentes) não se sobrescrevem.
      const [atual] = await tx.$queryRaw<{ dados: string }[]>`SELECT dados FROM registros WHERE id = ${registroId} FOR UPDATE`;

      if (!atual) throw new ErroIntegridade('Este registro foi excluído. Recarregue a página.');

      const dados = lerDados(atual.dados);
      const salvo = await tx.registros.findUniqueOrThrow({
        where: { id: registroId },
        select: {
          criado_em: true,
          atualizado_em: true,
          registros_relacionamentos_registros_relacionamentos_Registro_origem_idToregistros: { select: { Campo_entidade_id: true, Registro_destino_id: true } },
        },
      });
      const vinculos = salvo.registros_relacionamentos_registros_relacionamentos_Registro_origem_idToregistros;
      const gravacao = await validarGravacao(tx, registro.Entidade_id, resultado.data.Formulario_id, resultado.data.valores, {
        dados,
        destinos: new Map(vinculos.map((vinculo) => [vinculo.Campo_entidade_id, vinculo.Registro_destino_id])),
        dias: [hoje(salvo.criado_em), hoje(salvo.atualizado_em)],
      });

      const { simples, relacionais } = gravacao;

      for (const [chave, valor] of simples)
        if (valor === null) delete dados[chave];
        else dados[chave] = valor;

      await tx.registros.update({ where: { id: registroId }, data: { dados: JSON.stringify(dados), Usuario_atualizador_id: usuario.id } });
      await gravarIndices(tx, registroId, dados, gravacao);
      await tx.registros_relacionamentos.deleteMany({
        where: { Registro_origem_id: registroId, Campo_entidade_id: { in: relacionais.map(({ campoId }) => campoId) } },
      });
      await tx.registros_relacionamentos.createMany({
        data: relacionais.flatMap(({ campoId, destinoId }) =>
          destinoId ? [{ Campo_entidade_id: campoId, Registro_origem_id: registroId, Registro_destino_id: destinoId }] : []
        ),
      });
    });
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: DESTINO_SUMIU };

    return respostaDeErro(erro, 'Não foi possível salvar o registro. Tente novamente.');
  }

  atualizarTelas(acesso.areaId, registro.Entidade_id);

  return { ok: true };
}

/**
 * Exclui um registro de fato. É recusado enquanto registros de OUTRAS entidades apontarem
 * para ele; vínculos vindos da própria entidade são removidos junto (o campo fica vazio
 * nesses registros). A chave estrangeira RESTRICT garante a regra mesmo com gravações
 * simultâneas.
 */
export async function excluirRegistro(registroIdTexto: unknown): Promise<ResultadoRegistro> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const registroId = parseId(registroIdTexto);
  const registro = registroId ? await prisma.registros.findUnique({ where: { id: registroId }, select: { Entidade_id: true } }) : null;
  const acesso = registro ? await papelNaEntidade(registro.Entidade_id, usuario.id) : null;

  // Inexistente e sem acesso respondem igual, para não revelar quais registros existem.
  if (!registro || !acesso || !podeEditarRegistros(acesso.papel)) return { erro: SEM_PERMISSAO };

  const entidadeId = registro.Entidade_id;
  const bloqueio = (referencias: string) => `Não é possível excluir: ${referencias} para este registro. Remova esses vínculos antes.`;

  try {
    await emTransacao(async (tx) => {
      await travarEntidade(tx, entidadeId, 'compartilhada');

      const referencias = await referenciasExternasAoRegistro(tx, registroId!, entidadeId);

      if (referencias.length) throw new ErroIntegridade(bloqueio(descreverReferencias(referencias)));

      // Vínculos vindos da própria entidade (inclusive do registro para si mesmo) saem junto.
      await tx.registros_relacionamentos.deleteMany({ where: { Registro_destino_id: registroId!, campos_entidade: { Entidade_id: entidadeId } } });
      await tx.registros.delete({ where: { id: registroId! } });
    });
  } catch (erro) {
    // Um vínculo de outra entidade surgiu entre a verificação e a exclusão: o banco recusou.
    if (violouChaveEstrangeira(erro)) return { erro: bloqueio('registros de outras entidades apontam') };

    return respostaDeErro(erro, 'Não foi possível excluir o registro. Tente novamente.');
  }

  atualizarTelas(acesso.areaId, entidadeId);

  return { ok: true };
}

export type ResultadoExclusaoEmMassa = { erro: string } | { excluidos: number; bloqueados: number; aviso: string | null };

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
export async function excluirRegistros(entidadeIdTexto: unknown, selecaoBruta: unknown): Promise<ResultadoExclusaoEmMassa> {
  const usuario = await verifySession();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const entidadeId = parseId(entidadeIdTexto);
  const acesso = entidadeId ? await papelNaEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || !acesso || !podeEditarRegistros(acesso.papel)) return { erro: SEM_PERMISSAO };

  const selecao = selecaoSchema.safeParse(selecaoBruta);

  if (!selecao.success) return { erro: selecao.error.issues[0]?.message ?? 'Seleção inválida.' };

  let resultado: { excluidos: number; bloqueados: number; aviso: string | null };

  try {
    resultado = await emTransacao(
      async (tx) => {
        if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade(SEM_PERMISSAO);

        const campos = await camposDaEntidade(entidadeId, tx);
        const { ids, mudou } = await idsDaSelecao(tx, entidadeId, campos, selecao.data);

        if (mudou)
          throw new ErroIntegridade('Os registros que atendem aos filtros mudaram desde a seleção. Confira a tabela e tente de novo; nada foi excluído.');

        if (!ids.length) throw new ErroIntegridade('Nenhum dos registros selecionados existe mais.');

        // Referenciados por outras entidades (todos os vínculos, inclusive de campos ocultos).
        const bloqueados = new Set<bigint>();
        const porEntidade = new Map<string, Set<bigint>>();

        for (let inicio = 0; inicio < ids.length; inicio += PEDACO_EXCLUSAO) {
          const vinculos = await tx.$queryRaw<{ origem: bigint; destino: bigint; entidade: string }[]>`
            SELECT rr.Registro_origem_id AS origem, rr.Registro_destino_id AS destino, e.nome AS entidade
            FROM registros_relacionamentos rr
            JOIN campos_entidade c ON c.id = rr.Campo_entidade_id
            JOIN entidades e ON e.id = c.Entidade_id
            WHERE rr.Registro_destino_id IN (${Prisma.join(ids.slice(inicio, inicio + PEDACO_EXCLUSAO))}) AND c.Entidade_id <> ${entidadeId}`;

          for (const vinculo of vinculos) {
            bloqueados.add(BigInt(vinculo.destino));
            porEntidade.set(vinculo.entidade, (porEntidade.get(vinculo.entidade) ?? new Set()).add(BigInt(vinculo.origem)));
          }
        }

        const apagar = ids.filter((id) => !bloqueados.has(id));

        for (let inicio = 0; inicio < apagar.length; inicio += PEDACO_EXCLUSAO) {
          const pedaco = apagar.slice(inicio, inicio + PEDACO_EXCLUSAO);

          await tx.registros_relacionamentos.deleteMany({ where: { Registro_destino_id: { in: pedaco }, campos_entidade: { Entidade_id: entidadeId } } });
          await tx.registros.deleteMany({ where: { id: { in: pedaco }, Entidade_id: entidadeId } });
        }

        const referencias = [...porEntidade].map(([entidade, origens]) => ({ entidade, total: origens.size }));
        const aviso = bloqueados.size
          ? `${bloqueados.size} ${bloqueados.size === 1 ? 'registro não foi excluído' : 'registros não foram excluídos'}: ${descreverReferencias(referencias)} para ${bloqueados.size === 1 ? 'ele' : 'eles'}.`
          : null;

        return { excluidos: apagar.length, bloqueados: bloqueados.size, aviso };
      },
      // Milhares de registros podem levar mais que os 5 s padrão de uma transação.
      { tempoLimite: 120_000 }
    );
  } catch (erro) {
    if (violouChaveEstrangeira(erro)) return { erro: 'Um dos registros passou a ser referenciado durante a exclusão. Nada foi excluído; tente de novo.' };

    return respostaDeErro(erro, 'Não foi possível excluir os registros. Tente novamente.') as { erro: string };
  }

  atualizarTelas(acesso.areaId, entidadeId);

  return resultado;
}
