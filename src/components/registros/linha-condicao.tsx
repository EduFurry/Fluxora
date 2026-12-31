'use client';

import { Bandeira } from '@/components/registros/bandeira';
import { Escolha } from '@/components/registros/escolha';
import { PesquisaRegistros } from '@/components/registros/pesquisa-registros';
import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ehData, ehNumerico, listarOpcao } from '@/lib/schemas/entidades';
import { type CondicaoFiltro, OPERADOR_FILTRO_POR_TIPO, type OperadorFiltro, ROTULO_OPERADOR_FILTRO } from '@/lib/schemas/filtros';
import { SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

/** Uma condição sobre uma coluna: "Valor entre 100 e 200", "Situação é um de Pago". */
export function LinhaCondicao({
  coluna,
  condicao,
  nomePorId,
  aoAlterar,
  aoRemover,
  aoNomear,
}: {
  coluna: ColunaTabela;
  condicao: CondicaoFiltro;
  /** Nomes dos registros escolhidos nos objetos, por ID. */
  nomePorId: Record<string, string>;
  aoAlterar: (mudanca: Partial<CondicaoFiltro>) => void;
  aoRemover: () => void;
  aoNomear: (nomePorId: Record<string, string>) => void;
}) {
  const [pesquisando, setPesquisando] = useState(false);
  const lista_operador = OPERADOR_FILTRO_POR_TIPO[coluna.tipo];
  const lista_id = condicao.ids ?? [];

  function entrada(campo: 'valor' | 'valor2', placeholder: string) {
    const comum = { value: condicao[campo] ?? '', onChange: (e: React.ChangeEvent<HTMLInputElement>) => aoAlterar({ [campo]: e.target.value }) };

    if (ehData(coluna.tipo)) return <Input {...comum} type="date" aria-label={placeholder} className="h-7 w-36" />;
    if (ehNumerico(coluna.tipo)) return <Input {...comum} inputMode="decimal" placeholder={placeholder} aria-label={placeholder} className="h-7 w-28" />;

    return <Input {...comum} placeholder={placeholder} aria-label={placeholder} className="h-7 w-48" maxLength={255} />;
  }

  function entradaValor() {
    switch (condicao.op) {
      case 'entre':
        return (
          <>
            {entrada('valor', ehData(coluna.tipo) ? 'De' : 'Mínimo')}
            <span className="text-muted-foreground text-sm">e</span>
            {entrada('valor2', ehData(coluna.tipo) ? 'Até' : 'Máximo')}
          </>
        );
      case 'igual':
      case 'contem':
      case 'nao_contem':
        return entrada('valor', 'Valor');
      case 'algum_de':
      case 'nenhum_de':
        // Lista de opções: todas à vista, liga e desliga com um clique.
        if (coluna.tipo === 'opcao')
          return listarOpcao(coluna.formato).map(({ valor, rotulo, cor }) => {
            const marcada = lista_id.includes(valor);

            return (
              <Button
                key={valor}
                type="button"
                size="sm"
                variant={marcada ? 'default' : 'outline'}
                aria-pressed={marcada}
                onClick={() => aoAlterar({ ids: marcada ? lista_id.filter((id) => id !== valor) : [...lista_id, valor] })}
                className="max-w-56">
                {cor && <Bandeira cor={cor} />}
                <span className="truncate">{rotulo}</span>
              </Button>
            );
          });

        return (
          <>
            {lista_id.map((id) => (
              <span key={id} className="bg-muted inline-flex max-w-56 items-center gap-1 rounded-md py-0.5 pr-0.5 pl-2 text-sm">
                <span className="truncate">{nomePorId[id] ?? `Registro #${id}`}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => aoAlterar({ ids: lista_id.filter((item) => item !== id) })}
                  aria-label="Remover">
                  <XIcon />
                </Button>
              </span>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setPesquisando(true)}>
              <SearchIcon />
              {lista_id.length ? 'Alterar' : 'Escolher registros'}
            </Button>
            <PesquisaRegistros
              aberto={pesquisando}
              aoFechar={() => setPesquisando(false)}
              chave={coluna.chave}
              titulo={`Escolher ${coluna.nome}`}
              multiplo
              lista_selecionado={lista_id.map((id) => ({ id, rotulo: nomePorId[id] ?? `Registro #${id}` }))}
              aoEscolher={(lista_escolhido) => {
                aoNomear(Object.fromEntries(lista_escolhido.map((item) => [item.id, item.rotulo])));
                aoAlterar({ ids: lista_escolhido.map((item) => item.id) });
              }}
            />
          </>
        );
      default:
        return null;
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-24 text-sm font-medium">{coluna.nome}</span>
      <Escolha
        lista_item={lista_operador.map((op) => ({ valor: op, rotulo: ROTULO_OPERADOR_FILTRO[op] }))}
        valor={condicao.op}
        aoEscolher={(op: OperadorFiltro) => aoAlterar({ op })}
        rotulo={`Condição de ${coluna.nome}`}
      />
      {entradaValor()}
      <Button type="button" variant="ghost" size="icon-sm" onClick={aoRemover} aria-label={`Remover condição de ${coluna.nome}`} className="ml-auto">
        <XIcon />
      </Button>
    </li>
  );
}
