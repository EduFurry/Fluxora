'use client';

import { Escolha } from '@/components/registros/escolha';
import { PesquisaRegistros } from '@/components/registros/pesquisa-registros';
import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { hoje, LISTA_PERIODO } from '@/lib/datas';
import { ehData, ehNumerico } from '@/lib/schemas/entidades';
import {
  COLUNA_SISTEMA,
  condicaoCompleta,
  type CondicaoFiltro,
  type Filtro,
  filtroPadrao,
  mesmoFiltro,
  OPERADOR_FILTRO_POR_TIPO,
  type OperadorFiltro,
  ROTULO_OPERADOR_FILTRO,
} from '@/lib/schemas/filtros';
import { FilterIcon, ListFilterPlusIcon, LoaderCircle, RotateCcwIcon, SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

type Props = {
  /** Campos visíveis da entidade (os que podem ser filtrados). */
  lista_coluna: ColunaTabela[];
  /** Filtros aplicados (já conferidos pelo servidor). */
  aplicado: Filtro;
  /** Nomes dos registros escolhidos nos filtros "é um de", por ID. */
  rotuloPorId: Record<string, string>;
  aplicando: boolean;
  aoAplicar: (filtro: Filtro) => void;
};

type Condicao = CondicaoFiltro & { uid: number };

type Rascunho = { periodo: { coluna: string; de: string; ate: string }; lista_condicao: Condicao[] };

let proximoUid = 0;

function paraRascunho(filtro: Filtro): Rascunho {
  return {
    periodo: { coluna: filtro.periodo?.coluna ?? 'criado_em', de: filtro.periodo?.de ?? '', ate: filtro.periodo?.ate ?? '' },
    lista_condicao: filtro.condicoes.map((condicao) => ({ ...condicao, uid: proximoUid++ })),
  };
}

/** As pendências são ligadas por um botão próprio, fora deste formulário: aqui só são mantidas. */
function paraFiltro({ periodo, lista_condicao }: Rascunho, pendencia: Filtro['pendencias']): Filtro {
  return {
    periodo: periodo.de || periodo.ate ? { coluna: periodo.coluna, de: periodo.de || null, ate: periodo.ate || null } : null,
    condicoes: lista_condicao.map(({ uid: _uid, ...condicao }) => condicao),
    pendencias: pendencia,
  };
}

/**
 * Filtros acima da tabela: período (por padrão, o mês atual pela data de cadastro) e
 * condições por coluna. Nada é consultado até "Aplicar"; os filtros vão para a URL.
 */
export function FiltrosRegistros({ lista_coluna, aplicado, rotuloPorId, aplicando, aoAplicar }: Props) {
  const [rascunho, setRascunho] = useState(() => paraRascunho(aplicado));
  const [nomePorId, setNomePorId] = useState(rotuloPorId);
  const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));
  const lista_coluna_data = [
    ...Object.entries(COLUNA_SISTEMA).map(([valor, rotulo]) => ({ valor, rotulo })),
    ...lista_coluna.filter((coluna) => ehData(coluna.tipo)).map((coluna) => ({ valor: coluna.chave, rotulo: coluna.nome })),
  ];
  const alterado = !mesmoFiltro(paraFiltro(rascunho, aplicado.pendencias), aplicado);

  const alterarPeriodo = (mudanca: Partial<Rascunho['periodo']>) => setRascunho((atual) => ({ ...atual, periodo: { ...atual.periodo, ...mudanca } }));

  const alterarCondicao = (uid: number, mudanca: Partial<CondicaoFiltro>) =>
    setRascunho((atual) => ({
      ...atual,
      lista_condicao: atual.lista_condicao.map((condicao) => (condicao.uid === uid ? { ...condicao, ...mudanca } : condicao)),
    }));

  const removerCondicao = (uid: number) =>
    setRascunho((atual) => ({ ...atual, lista_condicao: atual.lista_condicao.filter((condicao) => condicao.uid !== uid) }));

  function adicionarCondicao(coluna: ColunaTabela) {
    const op = OPERADOR_FILTRO_POR_TIPO[coluna.tipo][0];

    setRascunho((atual) => ({ ...atual, lista_condicao: [...atual.lista_condicao, { uid: proximoUid++, chave: coluna.chave, op }] }));
  }

  function aplicar(evento?: React.FormEvent) {
    evento?.preventDefault();

    const incompleta = rascunho.lista_condicao.find((condicao) => {
      const coluna = colunaPorChave.get(condicao.chave);

      return coluna && !condicaoCompleta(condicao, coluna.tipo);
    });

    if (incompleta) {
      toast.error(`Complete ou remova o filtro de "${colunaPorChave.get(incompleta.chave)?.nome}".`);
      return;
    }
    if (rascunho.periodo.de && rascunho.periodo.ate && rascunho.periodo.de > rascunho.periodo.ate) {
      toast.error('O início do período é depois do fim.');
      return;
    }

    aoAplicar(paraFiltro(rascunho, aplicado.pendencias));
  }

  function restaurarPadrao() {
    const padrao = filtroPadrao();

    setRascunho(paraRascunho(padrao));
    aoAplicar(padrao);
  }

  return (
    <form onSubmit={aplicar} className="bg-card grid gap-3 rounded-xl border p-3" aria-label="Filtros dos registros">
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <div className="grid gap-1">
          <span className="text-muted-foreground text-xs font-medium">Período por</span>
          <Escolha
            lista_item={lista_coluna_data}
            valor={rascunho.periodo.coluna}
            aoEscolher={(coluna) => alterarPeriodo({ coluna })}
            rotulo="Coluna de data do período"
          />
        </div>
        <label className="grid gap-1">
          <span className="text-muted-foreground text-xs font-medium">De</span>
          <Input type="date" value={rascunho.periodo.de} onChange={(e) => alterarPeriodo({ de: e.target.value })} className="h-7 w-36" />
        </label>
        <label className="grid gap-1">
          <span className="text-muted-foreground text-xs font-medium">Até</span>
          <Input type="date" value={rascunho.periodo.ate} onChange={(e) => alterarPeriodo({ ate: e.target.value })} className="h-7 w-36" />
        </label>
        <Escolha
          lista_item={LISTA_PERIODO.map((periodo) => ({ valor: periodo.id, rotulo: periodo.rotulo }))}
          valor={null}
          placeholder="Atalhos"
          rotulo="Atalhos de período"
          aoEscolher={(id) => {
            const intervalo = LISTA_PERIODO.find((periodo) => periodo.id === id)?.intervalo(hoje());

            alterarPeriodo({ de: intervalo?.de ?? '', ate: intervalo?.ate ?? '' });
          }}
        />

        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" variant="outline" size="sm" />}>
            <ListFilterPlusIcon />
            Filtrar coluna
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-auto min-w-48">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Filtrar por</DropdownMenuLabel>
              {lista_coluna.map((coluna) => (
                <DropdownMenuItem key={coluna.chave} onClick={() => adicionarCondicao(coluna)}>
                  {coluna.nome}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={restaurarPadrao}
            disabled={aplicando}
            title="Voltar ao padrão: registros cadastrados neste mês">
            <RotateCcwIcon />
            Padrão
          </Button>
          <Button type="submit" size="sm" disabled={aplicando || !alterado}>
            {aplicando ? <LoaderCircle className="animate-spin" /> : <FilterIcon />}
            Aplicar filtros
          </Button>
        </div>
      </div>

      {rascunho.lista_condicao.length > 0 && (
        <ul className="grid gap-2 border-t pt-3">
          {rascunho.lista_condicao.map((condicao) => {
            const coluna = colunaPorChave.get(condicao.chave);

            return (
              coluna && (
                <LinhaCondicao
                  key={condicao.uid}
                  coluna={coluna}
                  condicao={condicao}
                  nomePorId={nomePorId}
                  aoAlterar={(mudanca) => alterarCondicao(condicao.uid, mudanca)}
                  aoRemover={() => removerCondicao(condicao.uid)}
                  aoNomear={(novo) => setNomePorId((atual) => ({ ...atual, ...novo }))}
                />
              )
            );
          })}
        </ul>
      )}
    </form>
  );
}

function LinhaCondicao({
  coluna,
  condicao,
  nomePorId,
  aoAlterar,
  aoRemover,
  aoNomear,
}: {
  coluna: ColunaTabela;
  condicao: Condicao;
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
              titulo={`Filtrar por ${coluna.nome}`}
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
        rotulo={`Condição do filtro de ${coluna.nome}`}
      />
      {entradaValor()}
      <Button type="button" variant="ghost" size="icon-sm" onClick={aoRemover} aria-label={`Remover filtro de ${coluna.nome}`} className="ml-auto">
        <XIcon />
      </Button>
    </li>
  );
}
