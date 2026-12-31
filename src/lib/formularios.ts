import 'server-only';

import type { EntidadeDisponivel, FormularioInicial } from '@/components/formularios/construtor-formulario';
import { prisma } from '@/lib/prisma';
import { listarAtributo, selecaoAtributo } from '@/lib/registros';
import { lerCalculo } from '@/lib/schemas/calculos';
import { lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import type { Largura } from '@/lib/schemas/formularios';
import { lerConfig, padraoParaTela, regraParaTela } from '@/lib/schemas/regras';

/** Entidades da área, com os campos, no formato que o construtor de formulários usa. */
export async function listarEntidadeConstrutor(areaId: bigint): Promise<EntidadeDisponivel[]> {
  const lista_entidade = await prisma.entidade.findMany({
    where: { Espaco_trabalho_id: areaId },
    orderBy: { nome: 'asc' },
    select: {
      id: true,
      nome: true,
      lista_campo: {
        where: { excluido_em: null },
        orderBy: { ordem: 'asc' },
        select: {
          id: true,
          nome: true,
          tipo: true,
          obrigatorio: true,
          configuracao: true,
          entidade_destino: { select: { nome: true, lista_campo: selecaoAtributo } },
        },
      },
    },
  });

  return lista_entidade.map((entidade) => ({
    id: entidade.id.toString(),
    nome: entidade.nome,
    lista_campo: entidade.lista_campo.map((campo) => ({
      id: campo.id.toString(),
      nome: campo.nome,
      tipo: campo.tipo as TipoCampo,
      obrigatorio: campo.obrigatorio,
      calculado: !!lerCalculo(campo.configuracao),
      destino: campo.entidade_destino?.nome ?? null,
      formato: lerFormato(campo.configuracao),
      lista_atributo: campo.tipo === 'relacionamento' ? listarAtributo(campo.entidade_destino?.lista_campo ?? []) : [],
    })),
  }));
}

/**
 * Formulário salvo, no formato do construtor. Retorna `null` se ele não existir
 * ou não pertencer à área informada.
 */
export async function formularioConstrutor(formularioId: bigint, areaId: bigint): Promise<FormularioInicial | null> {
  const formulario = await prisma.formulario.findUnique({
    where: { id: formularioId },
    select: {
      id: true,
      nome: true,
      descricao: true,
      Entidade_id: true,
      entidade: { select: { Espaco_trabalho_id: true } },
      lista_campo: {
        // Campos ocultos não aparecem (ao ocultar, eles já saem dos formulários; isto é só uma garantia).
        where: { campo_entidade: { excluido_em: null } },
        orderBy: [{ linha: 'asc' }, { ordem: 'asc' }],
        select: {
          Campo_entidade_id: true,
          rotulo: true,
          placeholder: true,
          descricao: true,
          obrigatorio: true,
          configuracao: true,
          linha: true,
          largura: true,
          campo_entidade: {
            select: { nome: true, tipo: true, obrigatorio: true, configuracao: true, entidade_destino: { select: { lista_campo: selecaoAtributo } } },
          },
        },
      },
    },
  });

  if (!formulario || formulario.entidade.Espaco_trabalho_id !== areaId) return null;

  // Agrupa por número de linha (já em ordem); lacunas na numeração são ignoradas.
  const itemPorLinha = new Map<number, FormularioInicial['lista_linha'][number]>();

  for (const campo of formulario.lista_campo) {
    const lista_item = itemPorLinha.get(campo.linha) ?? [];
    const { tipo, configuracao, entidade_destino } = campo.campo_entidade;
    const definicao = { tipo: tipo as TipoCampo, formato: lerFormato(configuracao), lista_atributo: listarAtributo(entidade_destino?.lista_campo ?? []) };
    const { padrao, lista_regra } = lerConfig(campo.configuracao, definicao);

    lista_item.push({
      campoId: campo.Campo_entidade_id.toString(),
      largura: campo.largura as Largura,
      rotulo: campo.rotulo ?? campo.campo_entidade.nome,
      placeholder: campo.placeholder ?? '',
      descricao: campo.descricao ?? '',
      obrigatorio: campo.campo_entidade.obrigatorio || campo.obrigatorio === true,
      padrao: padraoParaTela(definicao.tipo, padrao),
      lista_regra: lista_regra.map((regra) => regraParaTela(regra, definicao)),
    });
    itemPorLinha.set(campo.linha, lista_item);
  }

  return {
    id: formulario.id.toString(),
    nome: formulario.nome,
    descricao: formulario.descricao ?? '',
    entidadeId: formulario.Entidade_id.toString(),
    lista_linha: [...itemPorLinha.values()],
  };
}
