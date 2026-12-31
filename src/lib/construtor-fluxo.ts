import 'server-only';

import type { EntidadeFluxo, FluxoInicial } from '@/components/fluxos/fluxo-form';
import { rotularFiltro } from '@/lib/consulta-registros';
import { listarFluxo, paraColuna } from '@/lib/fluxos';
import { prisma } from '@/lib/prisma';
import { listarCampo } from '@/lib/registros';
import { lerCalculo } from '@/lib/schemas/calculos';
import { lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { filtroCondicao } from '@/lib/schemas/filtros';
import type { ParFluxo } from '@/lib/schemas/fluxos';
import { listarSoma, paraPar } from '@/lib/somas';

/** Um fluxo liga entidades de qualquer área, desde que as duas sejam da mesma pessoa. */
const doDono = (usuarioId: bigint) => ({ espaco_trabalho: { Usuario_criador_id: usuarioId } });

/** Entidades que a pessoa pode ligar, com as colunas de cada uma. */
export async function listarEntidadeFluxo(usuarioId: bigint): Promise<EntidadeFluxo[]> {
  const lista_entidade = await prisma.entidade.findMany({
    where: doDono(usuarioId),
    orderBy: [{ espaco_trabalho: { nome: 'asc' } }, { nome: 'asc' }],
    select: {
      id: true,
      nome: true,
      espaco_trabalho: { select: { nome: true } },
      lista_campo: { where: { excluido_em: null }, orderBy: [{ ordem: 'asc' }, { id: 'asc' }], include: { entidade_destino: { select: { nome: true } } } },
      _count: { select: { lista_registro: true, lista_formulario: true } },
    },
  });

  return lista_entidade.map((entidade) => ({
    id: entidade.id.toString(),
    nome: entidade.nome,
    area: entidade.espaco_trabalho.nome,
    totalRegistro: entidade._count.lista_registro,
    totalFormulario: entidade._count.lista_formulario,
    lista_coluna: entidade.lista_campo.map((campo) =>
      paraColuna({
        ...campo,
        tipo: campo.tipo as TipoCampo,
        formato: lerFormato(campo.configuracao),
        calculo: lerCalculo(campo.configuracao),
        destinoNome: campo.entidade_destino?.nome ?? null,
      })
    ),
  }));
}

/** Fluxos que a pessoa já tem: evitam um par repetido ou em círculo e dizem qual coluna do destino já mostra a origem. */
export async function listarParFluxo(usuarioId: bigint): Promise<(ParFluxo & { rotulo: string | null })[]> {
  const lista_fluxo = await listarFluxo(prisma, { origem: doDono(usuarioId) });

  return lista_fluxo.map((fluxo) => ({
    origem: fluxo.Entidade_origem_id.toString(),
    destino: fluxo.Entidade_destino_id.toString(),
    rotulo: fluxo.configuracao.rotulo?.chave ?? null,
  }));
}

/** Entidades da pessoa ligadas por uma coluna que soma os registros da outra: um fluxo no sentido contrário fecharia um círculo. */
export const listarParSoma = async (usuarioId: bigint): Promise<ParFluxo[]> => (await listarSoma(prisma, { donoId: usuarioId })).map(paraPar);

/** Fluxo salvo, para editar; `null` se ele não existir ou se as entidades não forem da pessoa. */
export async function carregarFluxo(fluxoId: bigint, usuarioId: bigint): Promise<FluxoInicial | null> {
  const [fluxo] = await listarFluxo(prisma, { id: fluxoId, origem: doDono(usuarioId), destino: doDono(usuarioId) });

  if (!fluxo) return null;

  const { configuracao } = fluxo;
  const [totalLinha, rotuloPorId] = await Promise.all([
    prisma.fluxo_registro.count({ where: { Fluxo_id: fluxo.id } }),
    rotularFiltro(filtroCondicao(configuracao.lista_condicao), await listarCampo(fluxo.Entidade_origem_id)),
  ]);

  return {
    id: fluxo.id.toString(),
    origemId: fluxo.Entidade_origem_id.toString(),
    destinoId: fluxo.Entidade_destino_id.toString(),
    gatilho: fluxo.gatilho,
    configuracao,
    totalLinha,
    rotuloPorId,
  };
}
