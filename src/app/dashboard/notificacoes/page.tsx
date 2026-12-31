import { ListaNotificacao } from '@/components/notificacoes/lista-notificacao';
import { PageHeader } from '@/components/page-header';
import { exigirSessao } from '@/lib/dal';
import { listarNotificacao } from '@/lib/notificacoes';
import { LISTA_CATEGORIA, LOTE_NOTIFICACAO } from '@/lib/schemas/notificacoes';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function Page({ searchParams }: Props) {
  const usuario = await exigirSessao();
  const busca = await searchParams;
  const soNova = busca.ver === 'novas';
  const categoria = LISTA_CATEGORIA.find((item) => item === busca.categoria) ?? null;
  const { lista_notificacao, proxima } = await listarNotificacao(usuario.id, { soNova, categoria }, LOTE_NOTIFICACAO);

  return (
    <>
      <PageHeader trilha={[{ titulo: 'Notificações' }]} />
      <div className="flex flex-1 flex-col gap-6 p-4 pt-0 md:px-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Notificações</h1>
          <p className="text-muted-foreground text-sm">
            O que aconteceu nas entidades que você acompanha. O dono de cada uma define o que avisa e por quanto tempo.
          </p>
        </div>
        {/* Outro filtro: a lista recomeça, sem o que tinha sido carregado a mais. */}
        <ListaNotificacao key={`${soNova}|${categoria}`} lista_inicial={lista_notificacao} proximaInicial={proxima} soNova={soNova} categoria={categoria} />
      </div>
    </>
  );
}
