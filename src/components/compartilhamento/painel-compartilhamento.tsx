'use client';

import type { EstadoAcao } from '@/app/actions/areas';
import {
  buscarUsuario,
  compartilhar,
  listarCompartilhamento,
  type Pessoa,
  type PessoaComAcesso,
  removerCompartilhamento,
  type ResultadoCompartilhamento,
} from '@/app/actions/compartilhamento';
import { Escolha } from '@/components/registros/escolha';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type AlvoCompartilhamento, LISTA_PERMISSAO, type Permissao, ROTULO_PERMISSAO, TAMANHO_MINIMO_BUSCA } from '@/lib/schemas/compartilhamento';
import { EyeIcon, LoaderCircle, PencilIcon, SearchIcon, UserPlusIcon, XIcon } from 'lucide-react';
import { useEffect, useState, useTransition } from 'react';
import { toast } from 'sonner';

const FALHA = 'Não foi possível falar com o servidor. Tente novamente.';

const EXPLICACAO: Record<AlvoCompartilhamento['tipo'], string | null> = {
  area: null,
  entidade: 'As pessoas veem todos os registros, mas não alteram nada.',
  formulario: 'As pessoas veem os registros, só com os campos deste formulário, e podem cadastrar, editar e excluir.',
};

/** Antes dos nomes das entidades para as quais o item aponta. */
const AVISO_ENTIDADE: Record<AlvoCompartilhamento['tipo'], string> = {
  area: 'Pelos campos de objeto, as pessoas também pesquisam registros de entidades de outras áreas:',
  entidade: 'Pelos campos de objeto, também pesquisam os registros de:',
  formulario: 'Também passam a ver, sem editar:',
};

const lista_opcao = LISTA_PERMISSAO.map((permissao) => ({ valor: permissao, rotulo: ROTULO_PERMISSAO[permissao] }));

const iniciais = (nome: string) => {
  const lista_parte = nome.trim().split(/\s+/);

  return `${lista_parte[0]?.[0] ?? ''}${lista_parte.length > 1 ? lista_parte.at(-1)![0] : ''}`.toUpperCase();
};

/** Busca de pessoas e lista de quem tem acesso à área, entidade ou formulário. */
export function PainelCompartilhamento({ alvo: { tipo, id } }: { alvo: AlvoCompartilhamento }) {
  const [dados, setDados] = useState<ResultadoCompartilhamento | null>(null);
  const [termo, setTermo] = useState('');
  const [busca, setBusca] = useState<{ termo: string; lista_pessoa: Pessoa[] } | null>(null);
  const [permissao, setPermissao] = useState<Permissao>('leitura');
  const [salvando, startTransition] = useTransition();

  const termoLimpo = termo.trim();
  const podeBuscar = termoLimpo.length >= TAMANHO_MINIMO_BUSCA;
  const buscando = podeBuscar && busca?.termo !== termoLimpo;

  useEffect(() => {
    let atual = true;

    listarCompartilhamento({ tipo, id })
      .catch(() => ({ erro: FALHA }))
      .then((resultado) => atual && setDados(resultado));

    return () => {
      atual = false;
    };
  }, [tipo, id]);

  // Espera a pessoa parar de digitar; respostas de termos antigos são descartadas.
  useEffect(() => {
    if (!podeBuscar) return;

    let atual = true;
    const espera = setTimeout(async () => {
      const lista_pessoa = await buscarUsuario(termoLimpo).catch(() => []);

      if (atual) setBusca({ termo: termoLimpo, lista_pessoa });
    }, 250);

    return () => {
      atual = false;
      clearTimeout(espera);
    };
  }, [termoLimpo, podeBuscar]);

  function executar(acao: () => Promise<EstadoAcao>, sucesso: string) {
    startTransition(async () => {
      const resultado = await acao().catch(() => ({ erro: FALHA }));

      if (resultado?.erro) toast.error(resultado.erro);
      else toast.success(sucesso);

      setDados(await listarCompartilhamento({ tipo, id }).catch(() => ({ erro: FALHA })));
    });
  }

  function adicionar(pessoa: Pessoa) {
    setTermo('');
    executar(() => compartilhar({ alvo: { tipo, id }, Usuario_id: pessoa.id, permissao }), `Compartilhado com ${pessoa.nome}.`);
  }

  if (!dados)
    return (
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <LoaderCircle className="size-4 animate-spin" />
        Carregando…
      </p>
    );

  if ('erro' in dados) return <p className="text-destructive text-sm">{dados.erro}</p>;

  const { lista_pessoa, lista_pessoa_area, lista_entidade_visivel } = dados;
  const lista_id = new Set(lista_pessoa.map((pessoa) => pessoa.id));

  return (
    <div className="grid min-w-0 gap-4">
      {(EXPLICACAO[tipo] || lista_entidade_visivel.length > 0) && (
        <p className="bg-muted/60 flex items-start gap-2 rounded-lg p-3 text-sm">
          {tipo === 'formulario' ? <PencilIcon className="mt-0.5 size-4 shrink-0" /> : <EyeIcon className="mt-0.5 size-4 shrink-0" />}
          <span>
            {EXPLICACAO[tipo]}
            {lista_entidade_visivel.length > 0 && (
              <>
                {' '}
                {AVISO_ENTIDADE[tipo]} <strong className="font-medium">{lista_entidade_visivel.join(', ')}</strong>.
              </>
            )}
          </span>
        </p>
      )}

      <div className="grid gap-2">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              placeholder="Adicionar por nome ou e-mail"
              aria-label="Procurar pessoa por nome ou e-mail"
              className="pl-8"
              maxLength={100}
              disabled={salvando}
            />
          </div>
          {tipo === 'area' && (
            <Escolha
              lista_item={lista_opcao}
              valor={permissao}
              aoEscolher={(nova) => setPermissao(nova)}
              rotulo="Permissão de quem for adicionado"
              tamanho="default"
              desabilitado={salvando}
            />
          )}
        </div>

        {podeBuscar && (
          <div className="rounded-lg border p-1" aria-live="polite">
            {buscando ? (
              <p className="text-muted-foreground p-2 text-sm">Procurando…</p>
            ) : busca?.lista_pessoa.length ? (
              <ul>
                {busca.lista_pessoa.map((pessoa) => (
                  <li key={pessoa.id}>
                    <button
                      type="button"
                      onClick={() => adicionar(pessoa)}
                      disabled={lista_id.has(pessoa.id) || salvando}
                      className="hover:bg-muted focus-visible:bg-muted flex w-full items-center gap-3 rounded-md p-2 text-left outline-none disabled:opacity-60">
                      <Identificacao pessoa={pessoa} />
                      {lista_id.has(pessoa.id) ? (
                        <span className="text-muted-foreground text-xs">Já tem acesso</span>
                      ) : (
                        <UserPlusIcon className="size-4 shrink-0" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground p-2 text-sm">Ninguém encontrado com “{termoLimpo}”.</p>
            )}
          </div>
        )}
      </div>

      <section className="grid gap-1">
        <h3 className="text-sm font-medium">Quem tem acesso</h3>
        {lista_pessoa.length === 0 ? (
          <p className="text-muted-foreground py-2 text-sm">{tipo === 'area' ? 'Só você. A área é particular.' : 'Ninguém recebeu este item ainda.'}</p>
        ) : (
          <ul className="divide-y">
            {lista_pessoa.map((pessoa) => (
              <li key={pessoa.id} className="flex items-center gap-3 py-2">
                <Identificacao pessoa={pessoa} />
                {tipo === 'area' ? (
                  <Escolha
                    lista_item={lista_opcao}
                    valor={pessoa.permissao}
                    aoEscolher={(nova) =>
                      nova !== pessoa.permissao &&
                      executar(
                        () => compartilhar({ alvo: { tipo, id }, Usuario_id: pessoa.id, permissao: nova }),
                        `${pessoa.nome}: ${ROTULO_PERMISSAO[nova].toLowerCase()}.`
                      )
                    }
                    rotulo={`Permissão de ${pessoa.nome}`}
                    desabilitado={salvando}
                  />
                ) : (
                  <span className="text-muted-foreground shrink-0 text-xs">{ROTULO_PERMISSAO[pessoa.permissao]}</span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() =>
                    executar(() => removerCompartilhamento({ alvo: { tipo, id }, Usuario_id: pessoa.id }), `${pessoa.nome} não tem mais este acesso.`)
                  }
                  disabled={salvando}
                  aria-label={`Remover acesso de ${pessoa.nome}`}
                  title="Remover acesso">
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {lista_pessoa_area.length > 0 && (
        <section className="grid gap-1">
          <h3 className="text-sm font-medium">Já acessam pela área inteira</h3>
          <ul className="divide-y">
            {lista_pessoa_area.map((pessoa: PessoaComAcesso) => (
              <li key={pessoa.id} className="flex items-center gap-3 py-2">
                <Identificacao pessoa={pessoa} />
                <span className="text-muted-foreground shrink-0 text-xs">{ROTULO_PERMISSAO[pessoa.permissao]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Identificacao({ pessoa }: { pessoa: Pessoa }) {
  return (
    <>
      <Avatar>
        <AvatarFallback>{iniciais(pessoa.nome)}</AvatarFallback>
      </Avatar>
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-medium">{pessoa.nome}</span>
        <span className="text-muted-foreground truncate text-xs">{pessoa.email}</span>
      </span>
    </>
  );
}
