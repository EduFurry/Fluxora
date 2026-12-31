'use client';

import { Bandeira } from '@/components/registros/bandeira';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { type Cor, LISTA_COR, ROTULO_COR } from '@/lib/schemas/cores';
import { MAXIMO_OPCAO } from '@/lib/schemas/entidades';
import { ArrowDownIcon, ArrowUpIcon, FlagIcon, FlagOffIcon, PlusIcon, XIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';

/** Opção em edição. `chave` só nas já salvas: a das novas é gerada no servidor. */
export type OpcaoEditada = { uid: string; chave: string | null; rotulo: string; /** Bandeira que acompanha a opção. */ cor: Cor | null };

export const novaOpcao = (): OpcaoEditada => ({ uid: crypto.randomUUID(), chave: null, rotulo: '', cor: null });

type Props = {
  lista_opcao: OpcaoEditada[];
  nomeCampo: string;
  /** Há registros com valor neste campo. */
  emUso: boolean;
  /** Quem escolhe a opção são as condições do campo, e não as pessoas. */
  calculado: boolean;
  desabilitado: boolean;
  aoAlterar: (lista_opcao: OpcaoEditada[]) => void;
};

/** Opções de um campo do tipo lista de opções: bandeira, texto e ordem. Enter passa para a próxima (ou cria uma). */
export function EditorOpcao({ lista_opcao, nomeCampo, emUso, calculado, desabilitado, aoAlterar }: Props) {
  const listaRef = useRef<HTMLOListElement>(null);
  /** Posição que recebe o foco depois de criar uma opção. */
  const focar = useRef<number | null>(null);
  const cheia = lista_opcao.length >= MAXIMO_OPCAO;

  const focarOpcao = (indice: number) => listaRef.current?.querySelectorAll('input')[indice]?.focus();

  useEffect(() => {
    if (focar.current === null) return;

    focarOpcao(focar.current);
    focar.current = null;
  }, [lista_opcao]);

  function adicionar(indice = lista_opcao.length) {
    if (cheia) return;

    focar.current = indice;
    aoAlterar([...lista_opcao.slice(0, indice), novaOpcao(), ...lista_opcao.slice(indice)]);
  }

  const alterar = (uid: string, mudanca: Partial<OpcaoEditada>) =>
    aoAlterar(lista_opcao.map((opcao) => (opcao.uid === uid ? { ...opcao, ...mudanca } : opcao)));

  function mover(indice: number, passo: -1 | 1) {
    const lista_nova = [...lista_opcao];

    [lista_nova[indice], lista_nova[indice + passo]] = [lista_nova[indice + passo], lista_nova[indice]];
    aoAlterar(lista_nova);
  }

  function aoTeclar(evento: React.KeyboardEvent, indice: number) {
    if (evento.key !== 'Enter') return;

    // Enter não salva a entidade no meio da lista.
    evento.preventDefault();
    if (indice < lista_opcao.length - 1) focarOpcao(indice + 1);
    else if (lista_opcao[indice].rotulo.trim()) adicionar();
  }

  return (
    <div className="bg-muted/40 col-span-full grid gap-2 rounded-lg border p-3" role="group" aria-label={`Opções de ${nomeCampo}`}>
      <div>
        <p className="text-sm font-medium">Opções</p>
        <p className="text-muted-foreground text-xs">
          {calculado ? 'As condições abaixo escolhem uma delas.' : 'Quem preenche escolhe uma delas.'} Clique na bandeira para marcar uma opção com uma cor.
          {emUso && ' Renomear uma opção atualiza todos os registros que a usam.'}
          {emUso && !calculado && ' Uma opção em uso não pode ser removida.'}
        </p>
      </div>

      <ol ref={listaRef} className="grid gap-1.5">
        {lista_opcao.map((opcao, indice) => (
          <li key={opcao.uid} className="flex items-center gap-1">
            <span className="text-muted-foreground w-5 shrink-0 text-right text-xs tabular-nums">{indice + 1}.</span>
            <EscolherBandeira
              cor={opcao.cor}
              nomeOpcao={opcao.rotulo || `opção ${indice + 1}`}
              desabilitado={desabilitado}
              aoEscolher={(cor) => alterar(opcao.uid, { cor })}
            />
            <Input
              value={opcao.rotulo}
              onChange={(e) => alterar(opcao.uid, { rotulo: e.target.value })}
              onKeyDown={(e) => aoTeclar(e, indice)}
              placeholder={['Ex.: Pendente', 'Ex.: Conferida'][indice] ?? 'Outra opção'}
              aria-label={`Opção ${indice + 1} de ${nomeCampo}`}
              maxLength={100}
              disabled={desabilitado}
              className="max-w-sm"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => mover(indice, -1)}
              disabled={desabilitado || indice === 0}
              aria-label="Subir opção">
              <ArrowUpIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => mover(indice, 1)}
              disabled={desabilitado || indice === lista_opcao.length - 1}
              aria-label="Descer opção">
              <ArrowDownIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => aoAlterar(lista_opcao.filter((item) => item.uid !== opcao.uid))}
              disabled={desabilitado || lista_opcao.length === 1}
              aria-label={`Remover opção ${opcao.rotulo || indice + 1}`}>
              <XIcon />
            </Button>
          </li>
        ))}
      </ol>

      <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => adicionar()} disabled={desabilitado || cheia}>
        <PlusIcon />
        Adicionar opção
      </Button>
    </div>
  );
}

/** Bandeira da opção: aparece antes do texto dela em todas as telas e nas listas de escolha. */
function EscolherBandeira({
  cor,
  nomeOpcao,
  desabilitado,
  aoEscolher,
}: {
  cor: Cor | null;
  nomeOpcao: string;
  desabilitado: boolean;
  aoEscolher: (cor: Cor | null) => void;
}) {
  const descricao = `Bandeira de ${nomeOpcao}: ${cor ? ROTULO_COR[cor].toLowerCase() : 'nenhuma'}`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" disabled={desabilitado} aria-label={descricao} title={descricao} />}>
        {cor ? <Bandeira cor={cor} className="size-4" /> : <FlagIcon className="text-muted-foreground/60" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto">
        <DropdownMenuItem onClick={() => aoEscolher(null)}>
          <FlagOffIcon />
          Sem bandeira
        </DropdownMenuItem>
        {LISTA_COR.map((item) => (
          <DropdownMenuItem key={item} onClick={() => aoEscolher(item)}>
            <Bandeira cor={item} className="size-4" />
            {ROTULO_COR[item]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
