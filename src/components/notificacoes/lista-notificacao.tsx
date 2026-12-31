'use client';

import { carregarNotificacao } from '@/app/actions/notificacoes';
import { IconeCategoria } from '@/components/notificacoes/icone-categoria';
import { ItemNotificacao, linkNotificacao } from '@/components/notificacoes/item-notificacao';
import { useNotificacao } from '@/components/notificacoes/provedor';
import { somarSinal } from '@/components/notificacoes/sinal';
import type { LoteNotificacao, NotificacaoTela } from '@/components/notificacoes/tipos';
import { Button, buttonVariants } from '@/components/ui/button';
import { type Categoria, CLASSE_CATEGORIA, LISTA_CATEGORIA, ROTULO_CATEGORIA } from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';
import { BellOffIcon, CheckCheckIcon, CheckIcon, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

type Props = {
  lista_inicial: NotificacaoTela[];
  /** De onde a lista continua (ver `LoteNotificacao`). */
  proximaInicial: string | null;
  soNova: boolean;
  categoria: Categoria | null;
};

function montarLink(soNova: boolean, categoria: Categoria | null) {
  const busca = new URLSearchParams({ ...(soNova && { ver: 'novas' }), ...(categoria && { categoria }) }).toString();

  return `/dashboard/notificacoes${busca && `?${busca}`}`;
}

/** Todas as notificações da pessoa, da mais nova à mais antiga. As que chegam com a tela aberta entram sozinhas. */
export function ListaNotificacao({ lista_inicial, proximaInicial, soNova, categoria }: Props) {
  const { resumo, marcar, foiVista } = useNotificacao();
  /** Tudo o que estava na tela da última vez que a pessoa carregou mais. */
  const [carregado, setCarregado] = useState<LoteNotificacao | null>(null);
  const [carregando, startCarga] = useTransition();
  const [marcando, startMarcacao] = useTransition();
  const router = useRouter();
  // As mais novas vêm sempre do servidor; daí para trás, vale o que a pessoa carregou, inclusive as que saíram do começo quando outras chegaram.
  const lista_antiga = (proximaInicial && carregado?.lista_notificacao.filter(({ id }) => BigInt(id) < BigInt(proximaInicial))) || [];
  const lista: NotificacaoTela[] = [...lista_inicial, ...lista_antiga];
  const proxima = proximaInicial && carregado ? carregado.proxima : proximaInicial;
  const totalNova = somarSinal(resumo)?.total ?? 0;

  // Chegou outra: aqui não há nada em edição, então a lista pode se atualizar sozinha.
  const ultima = useRef(resumo.ultima);

  useEffect(() => {
    if (BigInt(resumo.ultima) > BigInt(ultima.current)) router.refresh();

    ultima.current = resumo.ultima;
  }, [resumo.ultima, router]);

  const carregarMais = () =>
    startCarga(async () => {
      const resultado = await carregarNotificacao({ antes: proxima, soNova, categoria }).catch(() => ({
        erro: 'Não foi possível carregar. Confira a conexão.',
      }));

      if ('erro' in resultado) return void toast.error(resultado.erro);

      setCarregado({ ...resultado, lista_notificacao: [...lista, ...resultado.lista_notificacao] });
    });

  const classeFiltro = (escolhido: boolean) =>
    cn(buttonVariants({ variant: escolhido ? 'secondary' : 'ghost', size: 'sm' }), !escolhido && 'text-muted-foreground');

  return (
    <div className="grid max-w-4xl gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav className="flex flex-wrap gap-1" aria-label="Quais notificações">
          <Link href={montarLink(false, categoria)} aria-current={!soNova || undefined} className={classeFiltro(!soNova)}>
            Todas
          </Link>
          <Link href={montarLink(true, categoria)} aria-current={soNova || undefined} className={classeFiltro(soNova)}>
            Não vistas{totalNova > 0 && ` (${totalNova.toLocaleString('pt-BR')})`}
          </Link>
        </nav>
        <nav className="flex flex-wrap gap-1" aria-label="Categoria">
          {LISTA_CATEGORIA.map((item) => (
            <Link
              key={item}
              // Clicar de novo tira o filtro.
              href={montarLink(soNova, item === categoria ? null : item)}
              aria-current={item === categoria || undefined}
              className={classeFiltro(item === categoria)}>
              <IconeCategoria categoria={item} />
              {ROTULO_CATEGORIA[item]}
            </Link>
          ))}
        </nav>
        {/* Marca as de todas as categorias: com uma escolhida, pareceria marcar só as que estão na lista. */}
        {totalNova > 0 && !categoria && (
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => startMarcacao(async () => void (await marcar({ entidadeId: null, ate: resumo.ultima })))}
            disabled={marcando}>
            {marcando ? <LoaderCircle className="animate-spin" /> : <CheckCheckIcon />}
            Marcar todas como vistas
          </Button>
        )}
      </div>

      {lista.length ? (
        <ul className="grid gap-2">
          {lista.map((notificacao) => {
            const vista = foiVista(notificacao);
            const { id, entidadeNome, areaNome, lista_registro, ate } = notificacao;

            return (
              <li
                key={id}
                className={cn('bg-card rounded-xl border p-3', vista ? 'opacity-75' : ['border-l-4', CLASSE_CATEGORIA[notificacao.categoria].borda])}>
                <ItemNotificacao notificacao={notificacao}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <p className="text-muted-foreground min-w-0 text-xs wrap-break-word">
                      {areaNome} › {entidadeNome} · guardada até {ate}
                    </p>
                    <div className="ml-auto flex flex-wrap gap-1">
                      {!vista && (
                        <Button variant="ghost" size="sm" onClick={() => marcar({ lista_id: [id] })}>
                          <CheckIcon />
                          Marcar como vista
                        </Button>
                      )}
                      <Link href={linkNotificacao(notificacao)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                        {lista_registro.length ? (lista_registro.length === 1 ? 'Abrir registro' : 'Abrir registros') : `Abrir ${entidadeNome}`}
                      </Link>
                    </div>
                  </div>
                </ItemNotificacao>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center">
          <BellOffIcon className="text-muted-foreground size-10" />
          <div className="space-y-1">
            <p className="font-medium">
              {proxima ? 'Nenhuma entre as mais recentes' : soNova ? 'Você já viu tudo' : 'Nenhuma notificação'}
              {categoria && ` em ${ROTULO_CATEGORIA[categoria]}`}
            </p>
            <p className="text-muted-foreground max-w-md text-sm">
              Nas suas entidades, defina o que avisa pelo botão Notificações, acima da tabela. Nos fluxos, pela seção Notificações: eles já avisam quando algo
              muda na origem.
            </p>
          </div>
        </div>
      )}

      {proxima && (
        <Button variant="outline" className="justify-self-center" onClick={carregarMais} disabled={carregando}>
          {carregando && <LoaderCircle className="animate-spin" />}
          Carregar mais
        </Button>
      )}
    </div>
  );
}
