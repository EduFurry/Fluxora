'use server';

import type { Prisma } from '@/../prisma/prisma/client';
import type { EstadoAcao } from '@/app/actions/areas';
import { verificarSessao } from '@/lib/dal';
import { conflitoConcorrencia, emTransacao, ErroIntegridade, MENSAGEM_CONFLITO, travarEntidade } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type CampoEntidade, listarCampo } from '@/lib/registros';
import { parseId } from '@/lib/schemas/comum';
import { formularioSchema, type FormularioValidado } from '@/lib/schemas/formularios';
import { normalizarConfig } from '@/lib/schemas/regras';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

/**
 * Regras do layout em relação à entidade:
 * - todos os campos precisam pertencer à entidade;
 * - campos obrigatórios na entidade precisam estar no formulário.
 * Campos ocultos (excluídos) não fazem parte da entidade para o layout.
 */
function validarLayout(lista_linha: FormularioValidado['lista_linha'], lista_campo: CampoEntidade[]): string | null {
  const lista_id_campo = new Set(lista_campo.map((campo) => campo.id.toString()));
  const lista_id_usado = new Set(lista_linha.flat().map((campo) => campo.Campo_entidade_id));

  if ([...lista_id_usado].some((id) => !lista_id_campo.has(id))) return 'Um dos campos não pertence a esta entidade.';

  const lista_obrigatorio_faltante = lista_campo.filter((campo) => campo.obrigatorio && !lista_id_usado.has(campo.id.toString()));

  if (lista_obrigatorio_faltante.length)
    return `Campos obrigatórios precisam estar no formulário: ${lista_obrigatorio_faltante.map((campo) => campo.nome).join(', ')}.`;

  return null;
}

/** Regras e valor padrão conferidos com o tipo do campo, prontos para `configuracao`. */
function montarConfiguracao(campo: CampoEntidade, entrada: FormularioValidado['lista_linha'][number][number]['config']) {
  const resultado = normalizarConfig(campo, entrada);

  if ('erro' in resultado) throw new ErroIntegridade(resultado.erro);

  const { padrao, lista_regra } = resultado.config;

  // `regras` é o nome da chave no JSON gravado no banco (ver `configFormularioSchema`).
  return padrao === null && !lista_regra.length ? null : JSON.stringify({ padrao, regras: lista_regra });
}

/** Converte as linhas do construtor nas linhas de `campo_formulario`. O layout já passou por `validarLayout`. */
function montarCampoFormulario(lista_linha: FormularioValidado['lista_linha'], lista_campo: CampoEntidade[]) {
  const campoPorId = new Map(lista_campo.map((campo) => [campo.id.toString(), campo]));

  return lista_linha.flatMap((lista_item, linha) =>
    lista_item.map((item, ordem) => {
      const campo = campoPorId.get(item.Campo_entidade_id)!;

      return {
        Campo_entidade_id: campo.id,
        rotulo: item.rotulo,
        placeholder: item.placeholder,
        descricao: item.descricao,
        // NULL herda da entidade; true exige só neste formulário. Nunca afrouxa a regra da entidade.
        obrigatorio: campo.calculo || campo.obrigatorio || !item.obrigatorio ? null : true,
        // Um campo calculado só aparece no formulário: não há valor a conferir nem a sugerir.
        configuracao: campo.calculo ? null : montarConfiguracao(campo, item.config),
        linha,
        ordem,
        largura: item.largura,
      };
    })
  );
}

const selecaoEntidade = { Espaco_trabalho_id: true, espaco_trabalho: { select: { Usuario_criador_id: true } } } as const;

/**
 * Campos visíveis da entidade, lidos dentro da transação com a entidade travada: um campo
 * ocultado (ou tornado obrigatório) ao mesmo tempo não escapa da validação do layout.
 */
async function listarCampoVisivel(tx: Prisma.TransactionClient, entidadeId: bigint) {
  if (!(await travarEntidade(tx, entidadeId, 'compartilhada'))) throw new ErroIntegridade('A entidade não existe mais.');

  return listarCampo(entidadeId, tx);
}

function concluir(areaId: bigint) {
  // As regras do formulário também mudam a tela de registros (pendências, valores padrão).
  revalidatePath('/dashboard', 'layout');
  redirect(`/dashboard/areas/${areaId}/formularios`);
}

/**
 * Cria um formulário para uma entidade, com o layout (linhas, ordem e largura)
 * e a configuração de apresentação de cada campo. Só o dono da área cria.
 */
export async function criarFormulario(dados: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = formularioSchema.safeParse(dados);

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Dados inválidos.' };

  const { nome, descricao, lista_linha } = resultado.data;
  const entidadeId = parseId(resultado.data.Entidade_id);
  const entidade = entidadeId ? await prisma.entidade.findUnique({ where: { id: entidadeId }, select: selecaoEntidade }) : null;

  if (!entidade || entidade.espaco_trabalho.Usuario_criador_id !== usuario.id) return { erro: 'Você não tem permissão para criar formulários nesta entidade.' };

  try {
    await emTransacao(async (tx) => {
      const lista_campo = await listarCampoVisivel(tx, entidadeId!);
      const erroLayout = validarLayout(lista_linha, lista_campo);

      if (erroLayout) throw new ErroIntegridade(erroLayout);
      if (await tx.formulario.findFirst({ where: { Entidade_id: entidadeId!, nome }, select: { id: true } }))
        throw new ErroIntegridade(`Esta entidade já tem um formulário chamado "${nome}".`);

      await tx.formulario.create({
        data: {
          Entidade_id: entidadeId!,
          nome,
          descricao,
          Usuario_criador_id: usuario.id,
          lista_campo: { create: montarCampoFormulario(lista_linha, lista_campo) },
        },
      });
    });
  } catch (erro) {
    return {
      erro:
        erro instanceof ErroIntegridade
          ? erro.message
          : conflitoConcorrencia(erro)
            ? MENSAGEM_CONFLITO
            : 'Não foi possível criar o formulário. Tente novamente.',
    };
  }

  concluir(entidade.Espaco_trabalho_id);
}

/**
 * Salva as alterações de um formulário. A entidade não muda: o layout é
 * regravado por inteiro (os campos do formulário não são referenciados por
 * registros, então substituí-los é seguro). Só o dono da área edita.
 */
export async function editarFormulario(formularioId: unknown, dados: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const id = parseId(formularioId);
  const resultado = formularioSchema.safeParse(dados);

  if (!id) return { erro: 'Formulário não encontrado.' };
  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Dados inválidos.' };

  const { nome, descricao, lista_linha } = resultado.data;
  const formulario = await prisma.formulario.findUnique({ where: { id }, select: { Entidade_id: true, entidade: { select: selecaoEntidade } } });

  if (!formulario || formulario.entidade.espaco_trabalho.Usuario_criador_id !== usuario.id)
    return { erro: 'Você não tem permissão para editar este formulário.' };
  if (resultado.data.Entidade_id !== formulario.Entidade_id.toString()) return { erro: 'A entidade de um formulário não pode ser trocada.' };

  try {
    await emTransacao(async (tx) => {
      const lista_campo = await listarCampoVisivel(tx, formulario.Entidade_id);
      const erroLayout = validarLayout(lista_linha, lista_campo);

      if (erroLayout) throw new ErroIntegridade(erroLayout);
      if (await tx.formulario.findFirst({ where: { Entidade_id: formulario.Entidade_id, nome, id: { not: id } }, select: { id: true } }))
        throw new ErroIntegridade(`Esta entidade já tem um formulário chamado "${nome}".`);

      await tx.campo_formulario.deleteMany({ where: { Formulario_id: id } });
      await tx.formulario.update({ where: { id }, data: { nome, descricao, lista_campo: { create: montarCampoFormulario(lista_linha, lista_campo) } } });
    });
  } catch (erro) {
    return {
      erro:
        erro instanceof ErroIntegridade
          ? erro.message
          : conflitoConcorrencia(erro)
            ? MENSAGEM_CONFLITO
            : 'Não foi possível salvar o formulário. Tente novamente.',
    };
  }

  concluir(formulario.entidade.Espaco_trabalho_id);
}
