import { AreaCard } from '@/components/areas/area-card';
import { ItemCard } from '@/components/compartilhamento/item-card';
import { PageHeader } from '@/components/page-header';
import { exigirSessao } from '@/lib/dal';
import { prisma } from '@/lib/prisma';
import { ROTULO_PERMISSAO } from '@/lib/schemas/compartilhamento';
import { ClipboardListIcon, SheetIcon, UsersIcon } from 'lucide-react';

const selecaoDono = { select: { criador: { select: { nome: true } } } } as const;

export default async function Page() {
  const usuario = await exigirSessao();
  const recebido = { some: { Usuario_id: usuario.id } };
  const selecaoEntidade = { id: true, nome: true, Espaco_trabalho_id: true, espaco_trabalho: selecaoDono } as const;

  const [lista_membro, lista_formulario, lista_entidade, lista_objeto] = await Promise.all([
    prisma.membro_espaco.findMany({
      where: { Usuario_id: usuario.id },
      orderBy: { espaco_trabalho: { nome: 'asc' } },
      select: {
        permissao: true,
        espaco_trabalho: { select: { id: true, nome: true, cor: true, criador: { select: { nome: true } }, _count: { select: { lista_entidade: true } } } },
      },
    }),
    prisma.formulario.findMany({
      where: { lista_compartilhamento: recebido },
      orderBy: { nome: 'asc' },
      select: { id: true, nome: true, entidade: { select: selecaoEntidade } },
    }),
    prisma.entidade.findMany({ where: { lista_compartilhamento: recebido }, orderBy: { nome: 'asc' }, select: selecaoEntidade }),
    // Objetos exigidos pelos formulários recebidos (um nível): leitura calculada, como em `acessoEntidade`.
    prisma.entidade.findMany({
      where: {
        lista_campo_referencia: { some: { excluido_em: null, lista_campo_formulario: { some: { formulario: { lista_compartilhamento: recebido } } } } },
        // O que já aparece por outro caminho não se repete aqui.
        lista_compartilhamento: { none: { Usuario_id: usuario.id } },
        lista_formulario: { none: { lista_compartilhamento: recebido } },
        espaco_trabalho: { lista_membro: { none: { Usuario_id: usuario.id } } },
      },
      orderBy: { nome: 'asc' },
      select: selecaoEntidade,
    }),
  ]);

  const vazio = !lista_membro.length && !lista_formulario.length && !lista_entidade.length;
  const linkEntidade = (entidade: { id: bigint; Espaco_trabalho_id: bigint }) => `/dashboard/areas/${entidade.Espaco_trabalho_id}/entidades/${entidade.id}`;

  return (
    <>
      <PageHeader trilha={[{ titulo: 'Compartilhados comigo' }]} />
      <div className="flex flex-1 flex-col gap-8 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Compartilhados comigo</h1>
          <p className="text-muted-foreground text-sm">Áreas, formulários e entidades que outras pessoas compartilharam com você.</p>
        </div>

        {vazio && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center">
            <UsersIcon className="text-muted-foreground size-10" />
            <p className="font-medium">Nada foi compartilhado com você ainda</p>
          </div>
        )}

        {lista_membro.length > 0 && (
          <section className="grid gap-3">
            <h2 className="font-semibold">Áreas de trabalho</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
              {lista_membro.map(({ permissao, espaco_trabalho: area }) => (
                <AreaCard
                  key={area.id}
                  id={area.id}
                  nome={area.nome}
                  cor={area.cor}
                  totalEntidade={area._count.lista_entidade}
                  compartilhada
                  detalhe={`de ${area.criador.nome}`}
                  selo={ROTULO_PERMISSAO[permissao]}
                />
              ))}
            </div>
          </section>
        )}

        {lista_formulario.length > 0 && (
          <section className="grid gap-3">
            <h2 className="font-semibold">Formulários</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {lista_formulario.map(({ id, nome, entidade }) => (
                <ItemCard
                  key={id}
                  href={`${linkEntidade(entidade)}?formulario=${id}`}
                  icone={ClipboardListIcon}
                  nome={nome}
                  detalhe={`${entidade.nome} · de ${entidade.espaco_trabalho.criador.nome}`}
                  selo={ROTULO_PERMISSAO.edicao}
                  entidadeId={entidade.id}
                />
              ))}
            </div>
          </section>
        )}

        {lista_entidade.length + lista_objeto.length > 0 && (
          <section className="grid gap-3">
            <h2 className="font-semibold">Entidades</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {lista_entidade.map((entidade) => (
                <ItemCard
                  key={entidade.id}
                  href={linkEntidade(entidade)}
                  icone={SheetIcon}
                  nome={entidade.nome}
                  detalhe={`de ${entidade.espaco_trabalho.criador.nome}`}
                  selo={ROTULO_PERMISSAO.leitura}
                  entidadeId={entidade.id}
                />
              ))}
              {lista_objeto.map((entidade) => (
                <ItemCard
                  key={entidade.id}
                  href={linkEntidade(entidade)}
                  icone={SheetIcon}
                  nome={entidade.nome}
                  detalhe={`Usada em um formulário · de ${entidade.espaco_trabalho.criador.nome}`}
                  selo={ROTULO_PERMISSAO.leitura}
                  entidadeId={entidade.id}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
