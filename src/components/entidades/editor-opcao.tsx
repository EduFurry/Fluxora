'use client';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAXIMO_OPCAO } from '@/lib/schemas/entidades';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';

/** Opção em edição. `chave` só nas já salvas: a das novas é gerada no servidor. */
export type OpcaoEditada = { uid: string; chave: string | null; rotulo: string };

export const novaOpcao = (): OpcaoEditada => ({ uid: crypto.randomUUID(), chave: null, rotulo: '' });

type Props = {
  lista_opcao: OpcaoEditada[];
  nomeCampo: string;
  /** Há registros com valor neste campo. */
  emUso: boolean;
  desabilitado: boolean;
  aoAlterar: (lista_opcao: OpcaoEditada[]) => void;
};

/** Opções de um campo do tipo lista de opções: texto e ordem. Enter passa para a próxima (ou cria uma). */
export function EditorOpcao({ lista_opcao, nomeCampo, emUso, desabilitado, aoAlterar }: Props) {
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
    <div className="bg-muted/40 grid gap-2 rounded-lg border p-3 md:col-span-full" role="group" aria-label={`Opções de ${nomeCampo}`}>
      <div>
        <p className="text-sm font-medium">Opções</p>
        <p className="text-muted-foreground text-xs">
          Quem preenche escolhe uma delas.
          {emUso && ' Renomear uma opção atualiza todos os registros que a usam; uma opção em uso não pode ser removida.'}
        </p>
      </div>

      <ol ref={listaRef} className="grid gap-1.5">
        {lista_opcao.map((opcao, indice) => (
          <li key={opcao.uid} className="flex items-center gap-1">
            <span className="text-muted-foreground w-5 shrink-0 text-right text-xs tabular-nums">{indice + 1}.</span>
            <Input
              value={opcao.rotulo}
              onChange={(e) => aoAlterar(lista_opcao.map((item) => (item.uid === opcao.uid ? { ...item, rotulo: e.target.value } : item)))}
              onKeyDown={(e) => aoTeclar(e, indice)}
              placeholder={['Ex.: Pendente', 'Ex.: Conferida'][indice] ?? 'Outra opção'}
              aria-label={`Opção ${indice + 1} de ${nomeCampo}`}
              maxLength={100}
              disabled={desabilitado}
              className="ml-1 max-w-sm"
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
