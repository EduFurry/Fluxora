import { EntidadeForm } from '@/components/entidades/entidade-form';
import { ExcluirEntidade } from '@/components/entidades/excluir-entidade';
import { PageHeader } from '@/components/page-header';
import { papelArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { bloqueioEntidade } from '@/lib/fluxos';
import { contarValorCampo, descreverReferencia, listarCampoReferencia, listarReferenciaEntidade } from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { lerCalculo } from '@/lib/schemas/calculos';
import { parseId } from '@/lib/schemas/comum';
import { lerFormato, type TipoCampo } from '@/lib/schemas/entidades';
import { listarFonteSoma } from '@/lib/somas';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ id: string; entidadeId: string }> };

export default async function Page({ params }: Props) {
  const usuario = await exigirSessao();
  const { id, entidadeId: entidadeTexto } = await params;
  const areaId = parseId(id);
  const entidadeId = parseId(entidadeTexto);

  if (!areaId || !entidadeId) notFound();

  // Só o dono altera a estrutura da área.
  if ((await papelArea(areaId, usuario.id)) !== 'dono') notFound();

  const entidade = await prisma.entidade.findFirst({
    where: { id: entidadeId, Espaco_trabalho_id: areaId },
    select: {
      nome: true,
      descricao: true,
      espaco_trabalho: { select: { nome: true } },
      lista_campo: {
        where: { excluido_em: null },
        orderBy: [{ ordem: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          chave: true,
          nome: true,
          tipo: true,
          obrigatorio: true,
          unico: true,
          indexado: true,
          configuracao: true,
          Entidade_destino_id: true,
        },
      },
      _count: { select: { lista_registro: true, lista_formulario: true, lista_campo: { where: { excluido_em: { not: null } } } } },
    },
  });

  if (!entidade) notFound();

  const [totalPorCampo, lista_referencia, lista_campo_referencia, motivoBloqueio, lista_fonte, lista_entidade] = await Promise.all([
    contarValorCampo(prisma, entidadeId),
    listarReferenciaEntidade(prisma, entidadeId),
    listarCampoReferencia(prisma, entidadeId),
    bloqueioEntidade(prisma, entidadeId),
    listarFonteSoma(entidadeId, usuario.id),
    // Relacionamentos podem apontar para entidades de qualquer área do mesmo dono.
    prisma.entidade.findMany({
      where: { espaco_trabalho: { Usuario_criador_id: usuario.id } },
      orderBy: [{ espaco_trabalho: { nome: 'asc' } }, { nome: 'asc' }],
      select: { id: true, nome: true, espaco_trabalho: { select: { nome: true } } },
    }),
  ]);

  const lista_destino = lista_entidade.map((item) => ({ id: item.id.toString(), nome: item.nome, area: item.espaco_trabalho.nome }));
  const totalCampoOculto = entidade._count.lista_campo;

  return (
    <>
      <PageHeader
        trilha={[
          { titulo: 'Minhas áreas', href: '/dashboard' },
          { titulo: entidade.espaco_trabalho.nome, href: `/dashboard/areas/${areaId}` },
          { titulo: entidade.nome, href: `/dashboard/areas/${areaId}/entidades/${entidadeId}` },
          { titulo: 'Editar' },
        ]}
      />
      <div className="flex flex-1 flex-col gap-8 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Editar entidade</h1>
          <p className="text-muted-foreground text-sm">
            Alterar a estrutura não apaga dados: campos excluídos ficam ocultos e seus valores continuam guardados.
            {totalCampoOculto > 0 && ` Esta entidade tem ${totalCampoOculto} ${totalCampoOculto === 1 ? 'campo oculto' : 'campos ocultos'}.`}
          </p>
        </div>

        <EntidadeForm
          areaId={areaId.toString()}
          lista_destino={lista_destino}
          lista_fonte={lista_fonte}
          entidade={{
            id: entidadeId.toString(),
            nome: entidade.nome,
            descricao: entidade.descricao ?? '',
            lista_campo: entidade.lista_campo.map((campo) => ({
              id: campo.id.toString(),
              chave: campo.chave,
              nome: campo.nome,
              tipo: campo.tipo as TipoCampo,
              obrigatorio: campo.obrigatorio,
              unico: campo.unico,
              indexado: campo.indexado,
              formato: lerFormato(campo.configuracao),
              calculo: lerCalculo(campo.configuracao),
              Entidade_destino_id: campo.Entidade_destino_id?.toString() ?? null,
              totalValor: totalPorCampo.get(campo.id) ?? 0,
            })),
          }}
        />

        <ExcluirEntidade
          entidadeId={entidadeId.toString()}
          nome={entidade.nome}
          bloqueio={
            lista_referencia.length
              ? `${descreverReferencia(lista_referencia)} para registros desta entidade. Remova esses vínculos antes de excluir.`
              : motivoBloqueio
          }
          totalRegistro={entidade._count.lista_registro}
          totalFormulario={entidade._count.lista_formulario}
          lista_campo_ocultado={lista_campo_referencia.filter((campo) => !campo.excluido_em).map((campo) => `${campo.entidade.nome} › ${campo.nome}`)}
        />
      </div>
    </>
  );
}
