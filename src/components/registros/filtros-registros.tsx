'use client';

import { estimarTempoFiltro, type Estimativa } from '@/app/actions/filtros';
import { Escolha } from '@/components/registros/escolha';
import { LinhaCondicao } from '@/components/registros/linha-condicao';
import type { ColunaTabela, InfoLote, RegistroTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { formatarDataCurta, hoje, LISTA_PERIODO } from '@/lib/datas';
import { type EscopoFiltro, estimarTempoTela, type FiltroTela } from '@/lib/filtro-tela';
import { formatarDuracao } from '@/lib/formatos';
import { ehData } from '@/lib/schemas/entidades';
import {
  COLUNA_SISTEMA,
  condicaoCompleta,
  type CondicaoFiltro,
  ehColunaSistema,
  type Filtro,
  filtroPadrao,
  mesmoFiltro,
  OPERADOR_FILTRO_POR_TIPO,
} from '@/lib/schemas/filtros';
import { cn } from '@/lib/utils_shadcn';
import { DatabaseIcon, FileTextIcon, FilterIcon, LayersIcon, ListFilterPlusIcon, LoaderCircle, RotateCcwIcon, XIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

type Props = {
  entidadeId: string;
  /** Campos visíveis da entidade (os que podem ser filtrados). */
  lista_coluna: ColunaTabela[];
  /** Filtros aplicados (já conferidos pelo servidor). */
  aplicado: Filtro;
  /** Nomes dos registros escolhidos nos filtros "é um de", por ID. */
  rotuloPorId: Record<string, string>;
  aplicando: boolean;
  /** Registros carregados do banco, onde os filtros de tela procuram. */
  lista_registro: RegistroTabela[];
  lote: InfoLote;
  /** Espera além do tempo do banco (rede e desenho da tela), em milissegundos. */
  espera: number;
  escopo: EscopoFiltro;
  aoMudarEscopo: (escopo: EscopoFiltro) => void;
  /** Filtro aplicado só na tela, sobre os registros carregados (`null` = nenhum). */
  filtroTela: FiltroTela | null;
  aoFiltrarTela: (filtroTela: FiltroTela | null) => void;
  /** Busca no banco: troca os registros carregados. */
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

/** As pendências e os registros de uma notificação são ligados fora deste formulário: aqui só são mantidos. */
function paraFiltro({ periodo, lista_condicao }: Rascunho, aplicado: Filtro): Filtro {
  return {
    ...aplicado,
    periodo: periodo.de || periodo.ate ? { coluna: periodo.coluna, de: periodo.de || null, ate: periodo.ate || null } : null,
    condicoes: lista_condicao.map(({ uid: _uid, ...condicao }) => condicao),
  };
}

const plural = (total: number, singular: string, plural: string) => `${total.toLocaleString('pt-BR')} ${total === 1 ? singular : plural}`;

/** O que foi pedido ao banco, em poucas palavras: "cadastrado em 01/12/2026 a 31/12/2026, com mais 2 condições". */
function descreverFiltro({ periodo, condicoes, pendencias, registros }: Filtro, lista_coluna: ColunaTabela[]) {
  const nome =
    periodo &&
    (ehColunaSistema(periodo.coluna) ? COLUNA_SISTEMA[periodo.coluna].toLowerCase() : lista_coluna.find((coluna) => coluna.chave === periodo.coluna)?.nome);
  const lista_parte = [
    periodo &&
      `${nome} ${periodo.de && periodo.ate ? (periodo.de === periodo.ate ? formatarDataCurta(periodo.de) : `${formatarDataCurta(periodo.de)} a ${formatarDataCurta(periodo.ate)}`) : periodo.de ? `a partir de ${formatarDataCurta(periodo.de)}` : `até ${formatarDataCurta(periodo.ate!)}`}`,
    condicoes.length > 0 && plural(condicoes.length, 'condição', 'condições'),
    pendencias && 'só os que precisam de alteração',
    registros && 'só os das notificações',
  ].filter(Boolean);

  return lista_parte.join(', ') || 'todo o período, sem condições';
}

/** Espera depois da última mudança para estimar o tempo no banco. */
const ESPERA_ESTIMATIVA = 500;

/**
 * Filtros acima da tabela: período (por padrão, o mês atual pela data de cadastro) e
 * condições por coluna. A pessoa escolhe onde procurar:
 *
 * - **esta página** ou **carregados:** na hora, no navegador, sem mudar o que foi trazido do banco;
 * - **banco:** nova busca em todos os registros; os filtros vão para a URL.
 *
 * Trocar o alcance mantém os filtros montados: dá para tentar nos carregados e depois no banco.
 */
export function FiltrosRegistros({
  entidadeId,
  lista_coluna,
  aplicado,
  rotuloPorId,
  aplicando,
  lista_registro,
  lote,
  espera,
  escopo,
  aoMudarEscopo,
  filtroTela,
  aoFiltrarTela,
  aoAplicar,
}: Props) {
  const [rascunho, setRascunho] = useState(() => paraRascunho(aplicado));
  const [nomePorId, setNomePorId] = useState(rotuloPorId);
  const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));
  const lista_coluna_data = [
    ...Object.entries(COLUNA_SISTEMA).map(([valor, rotulo]) => ({ valor, rotulo })),
    ...lista_coluna.filter((coluna) => ehData(coluna.tipo)).map((coluna) => ({ valor: coluna.chave, rotulo: coluna.nome })),
  ];
  const filtroNovo = paraFiltro(rascunho, aplicado);
  const textoFiltro = JSON.stringify(filtroNovo);
  const incompleta = rascunho.lista_condicao.find((condicao) => {
    const coluna = colunaPorChave.get(condicao.chave);

    return coluna && !condicaoCompleta(condicao, coluna.tipo);
  });
  /** O que está montado é diferente do que veio do banco. */
  const montado = !mesmoFiltro(filtroNovo, aplicado);
  const alterado =
    escopo === 'banco' ? montado || !!filtroTela : filtroTela ? filtroTela.escopo !== escopo || !mesmoFiltro(filtroNovo, filtroTela.filtro) : montado;

  // ------------------------------------------------------------ quanto tempo leva
  const [tempoTela, setTempoTela] = useState<number | null>(null);
  const [estimativa, setEstimativa] = useState<Estimativa | null>(null);
  const [estimando, setEstimando] = useState(false);

  useEffect(() => {
    // Só no navegador, e depois de montar: é a velocidade dele que interessa.
    if (!incompleta) setTempoTela(estimarTempoTela(filtroNovo, lista_coluna, lista_registro));

    // Sem mudança, vale o tempo real da última busca (`lote.ms`).
    if (!montado || incompleta) {
      setEstimativa(null);
      setEstimando(false);
      return;
    }

    let atual = true;

    setEstimando(true);

    const agendada = setTimeout(async () => {
      const resultado = await estimarTempoFiltro(entidadeId, filtroNovo).catch(() => null);

      if (!atual) return;

      setEstimativa(resultado);
      setEstimando(false);
    }, ESPERA_ESTIMATIVA);

    return () => {
      atual = false;
      clearTimeout(agendada);
    };
    // `textoFiltro` representa o filtro montado inteiro.
  }, [textoFiltro, montado, !!incompleta, entidadeId, lista_registro]);

  const lista_carregado = plural(lista_registro.length, 'registro', 'registros');
  const tempoBanco = estimando
    ? 'calculando o tempo…'
    : estimativa
      ? formatarDuracao(estimativa.ms + espera)
      : montado
        ? null
        : formatarDuracao(lote.ms + espera);
  const lista_escopo: { valor: EscopoFiltro; titulo: string; detalhe: string; explicacao: string; acao: string; Icone: typeof DatabaseIcon }[] = [
    {
      valor: 'pagina',
      titulo: 'Esta página',
      detalhe: ['só as linhas na tela', tempoTela !== null && formatarDuracao(0)].filter(Boolean).join(' · '),
      explicacao: 'Esconde as linhas desta página que não atendem aos filtros. As outras páginas são filtradas quando você passa por elas.',
      acao: 'Filtrar esta página',
      Icone: FileTextIcon,
    },
    {
      valor: 'carregados',
      titulo: 'Registros carregados',
      detalhe: [lista_carregado, tempoTela !== null && formatarDuracao(tempoTela)].filter(Boolean).join(' · '),
      explicacao: `Procura só no que já veio do banco (${descreverFiltro(aplicado, lista_coluna)}). O que ficou de fora dessa busca não aparece.`,
      acao: 'Filtrar carregados',
      Icone: LayersIcon,
    },
    {
      valor: 'banco',
      titulo: 'Banco inteiro',
      detalhe: [
        estimativa && !estimando ? `${plural(estimativa.total, 'registro', 'registros')} a conferir` : plural(lote.totalEntidade, 'registro', 'registros'),
        tempoBanco,
      ]
        .filter(Boolean)
        .join(' · '),
      explicacao: filtroNovo.periodo
        ? 'Faz uma nova busca em todos os registros do período escolhido acima. Para procurar em qualquer data, use o atalho "Todo o período".'
        : 'Faz uma nova busca em todos os registros da entidade, de qualquer data.',
      acao: 'Buscar no banco',
      Icone: DatabaseIcon,
    },
  ];
  const escopoAtual = lista_escopo.find((item) => item.valor === escopo)!;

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

    if (incompleta) {
      toast.error(`Complete ou remova o filtro de "${colunaPorChave.get(incompleta.chave)?.nome}".`);
      return;
    }
    if (rascunho.periodo.de && rascunho.periodo.ate && rascunho.periodo.de > rascunho.periodo.ate) {
      toast.error('O início do período é depois do fim.');
      return;
    }

    if (escopo === 'banco') aoAplicar(filtroNovo);
    // Igual ao que veio do banco: não há o que esconder.
    else aoFiltrarTela(montado ? { escopo, filtro: filtroNovo } : null);
  }

  function limparTela() {
    setRascunho(paraRascunho(aplicado));
    aoFiltrarTela(null);
  }

  /** Os mesmos filtros que estão na tela, agora em todos os registros. */
  function repetirNoBanco() {
    aoMudarEscopo('banco');
    aoAplicar(filtroTela!.filtro);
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
            {aplicando ? <LoaderCircle className="animate-spin" /> : escopo === 'banco' ? <DatabaseIcon /> : <FilterIcon />}
            {escopoAtual.acao}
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

      <fieldset className="grid gap-2 border-t pt-3">
        <legend className="sr-only">Onde procurar</legend>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-xs font-medium" aria-hidden>
            Onde procurar
          </span>
          {lista_escopo.map(({ valor, titulo, detalhe, Icone }) => (
            <label
              key={valor}
              className={cn(
                'has-focus-visible:border-ring has-focus-visible:ring-ring/50 flex min-w-48 flex-1 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 transition-colors has-focus-visible:ring-3 sm:flex-none',
                escopo === valor ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
              )}>
              <input type="radio" name="escopo-filtro" value={valor} checked={escopo === valor} onChange={() => aoMudarEscopo(valor)} className="sr-only" />
              <Icone className={cn('size-4 shrink-0', escopo === valor ? 'text-primary' : 'text-muted-foreground')} />
              <span className="grid">
                <span className="text-sm font-medium">{titulo}</span>
                <span className="text-muted-foreground text-xs tabular-nums">{detalhe}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">{escopoAtual.explicacao}</p>
      </fieldset>

      {filtroTela && (
        <div className="border-primary/30 bg-primary/5 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-sm" role="status">
          <FilterIcon className="text-primary size-4 shrink-0" />
          <span>
            Filtro aplicado só {filtroTela.escopo === 'pagina' ? 'nesta página' : `nos ${lista_carregado} carregados`}. O banco tem{' '}
            {plural(lote.totalEntidade, 'registro', 'registros')} nesta entidade.
          </span>
          <div className="ml-auto flex flex-wrap gap-1">
            <Button type="button" variant="outline" size="sm" onClick={repetirNoBanco} disabled={aplicando}>
              <DatabaseIcon />
              Buscar o mesmo no banco
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={limparTela} disabled={aplicando}>
              <XIcon />
              Tirar filtro
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
