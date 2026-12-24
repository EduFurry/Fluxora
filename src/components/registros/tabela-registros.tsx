'use client';

import { excluirRegistros } from '@/app/actions/registros';
import { formatarCelula, valorDaCelula, valorParaResumo } from '@/components/registros/celulas';
import { Escolha } from '@/components/registros/escolha';
import { ExportarRegistros } from '@/components/registros/exportar-registros';
import { IconeProblemas } from '@/components/registros/icone-problemas';
import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { usePreferencia } from '@/hooks/use-preferencia';
import { hoje } from '@/lib/datas';
import { FUNCOES_RESUMO, resumir, resumoPadrao, RESUMOS_POR_TIPO, ROTULOS_RESUMO, type FuncaoResumo } from '@/lib/resumo';
import { ehNumerico } from '@/lib/schemas/entidades';
import type { Filtros } from '@/lib/schemas/filtros';
import { estiloDaCelula, type RegraFormatacao } from '@/lib/schemas/formatacao';
import { MAXIMO_IDS_SELECAO, type Selecao } from '@/lib/schemas/selecao';
import { cn } from '@/lib/utils_shadcn';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  DownloadIcon,
  LoaderCircle,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

/** Linhas por página quando a pessoa ainda não escolheu. */
export const LINHAS_POR_PAGINA_PADRAO = 100;

const ehLinhasPorPagina = (valor: unknown): valor is number => Number.isInteger(valor) && (valor as number) >= 1;

const ehResumos = (valor: unknown): valor is Record<string, FuncaoResumo> =>
  !!valor && typeof valor === 'object' && Object.values(valor).every((item) => (FUNCOES_RESUMO as readonly unknown[]).includes(item));

type Props = {
  entidadeId: string;
  colunas: ColunaTabela[];
  /** O lote inteiro carregado do banco; a tabela pagina dentro dele. */
  registros: RegistroTabela[];
  regras: RegraFormatacao[];
  /** Formulário em uso (`chaveLayout`): a tabela aponta o que está em desacordo com ele. */
  formulario: string | null;
  selecionado: string | null;
  aoSelecionar?: (registro: RegistroTabela) => void;
  carregando: boolean;
  /** Filtros aplicados e quantos registros os atendem no banco (para "selecionar todos do banco"). */
  filtros: Filtros;
  totalFiltrado: number;
  podeExcluir: boolean;
  /** Depois de uma exclusão em massa (ex.: sair do modo de edição). */
  aoExcluirEmMassa: () => void;
};

/** Marcados um a um (IDs), ou todos os que atendem aos filtros no banco, carregados ou não. */
type Marcacao = { tipo: 'banco' } | { tipo: 'ids'; ids: Set<string> };

const NENHUM: Marcacao = { tipo: 'ids', ids: new Set() };

/**
 * Tabela de registros paginada no navegador. No rodapé, resumos por coluna (soma, média...):
 * com mais de uma página, uma linha resume a página e outra o lote carregado inteiro.
 */
export function TabelaRegistros({
  entidadeId,
  colunas,
  registros,
  regras,
  formulario,
  selecionado,
  aoSelecionar,
  carregando,
  filtros,
  totalFiltrado,
  podeExcluir,
  aoExcluirEmMassa,
}: Props) {
  const [linhasPorPagina, setLinhasPorPagina] = usePreferencia('fluxora:linhas-por-pagina', LINHAS_POR_PAGINA_PADRAO, ehLinhasPorPagina);
  const [resumos, setResumos] = usePreferencia<Record<string, FuncaoResumo>>(`fluxora:resumos:${entidadeId}`, {}, ehResumos);
  const [paginaEscolhida, setPagina] = useState(1);

  const totalPaginas = Math.max(1, Math.ceil(registros.length / linhasPorPagina));
  const pagina = Math.min(paginaEscolhida, totalPaginas);
  const inicio = (pagina - 1) * linhasPorPagina;
  const daPagina = registros.slice(inicio, inicio + linhasPorPagina);
  const hojeTexto = useMemo(() => hoje(), []);
  const regrasPorChave = useMemo(() => Map.groupBy(regras, (regra) => regra.chave), [regras]);
  const funcaoDe = (coluna: ColunaTabela) => resumos[coluna.chave] ?? resumoPadrao(coluna.tipo);

  // ------------------------------------------------------------ seleção em massa
  const [marcacao, setMarcacao] = useState<Marcacao>(NENHUM);
  /** Seleção congelada no clique em "Exportar" (o diálogo aberto não muda com a tabela). */
  const [exportacao, setExportacao] = useState<{ selecao: Selecao; quantidade: number } | null>(null);
  const [excluindo, startExclusao] = useTransition();
  const carregados = useMemo(() => new Set(registros.map((registro) => registro.id)), [registros]);
  // Depois de excluir ou atualizar, IDs que não estão mais na tabela deixam de contar.
  const idsMarcados = marcacao.tipo === 'banco' ? [] : [...marcacao.ids].filter((id) => carregados.has(id));
  const quantidade = marcacao.tipo === 'banco' ? totalFiltrado : idsMarcados.length;
  const marcado = (id: string) => marcacao.tipo === 'banco' || marcacao.ids.has(id);
  const todosDaPagina = daPagina.length > 0 && daPagina.every((registro) => marcado(registro.id));
  const algumDaPagina = daPagina.some((registro) => marcado(registro.id));
  const todosCarregados = marcacao.tipo === 'banco' || idsMarcados.length === registros.length;

  /** Sai do modo "todos do banco" mantendo marcados os carregados. */
  const idsAtuais = () => new Set(marcacao.tipo === 'banco' ? carregados : idsMarcados);

  function alternar(id: string) {
    const ids = idsAtuais();

    if (ids.has(id)) ids.delete(id);
    else ids.add(id);

    setMarcacao({ tipo: 'ids', ids });
  }

  function marcarLinhas(linhas: RegistroTabela[], marcar: boolean) {
    const ids = idsAtuais();

    for (const registro of linhas)
      if (marcar) ids.add(registro.id);
      else ids.delete(registro.id);

    setMarcacao({ tipo: 'ids', ids });
  }

  /** O que vai para o servidor: tudo o que atende aos filtros vai como filtros (não como milhares de IDs). */
  function selecaoParaEnvio(): Selecao | null {
    if (marcacao.tipo === 'banco' || idsMarcados.length === totalFiltrado) return { filtros, esperado: totalFiltrado };
    if (idsMarcados.length > MAXIMO_IDS_SELECAO) {
      toast.error(`Seleção grande demais (máx. ${MAXIMO_IDS_SELECAO.toLocaleString('pt-BR')}). Use "Todos no banco que atendem aos filtros".`);
      return null;
    }

    return { ids: idsMarcados };
  }

  function excluirMarcados() {
    const selecao = selecaoParaEnvio();
    const texto = `${quantidade.toLocaleString('pt-BR')} ${quantidade === 1 ? 'registro' : 'registros'}`;

    if (!selecao || !window.confirm(`Excluir ${texto}? Esta ação não pode ser desfeita.`)) return;

    startExclusao(async () => {
      const resultado = await excluirRegistros(entidadeId, selecao);

      if ('erro' in resultado) return void toast.error(resultado.erro);

      if (resultado.excluidos)
        toast.success(`${resultado.excluidos.toLocaleString('pt-BR')} ${resultado.excluidos === 1 ? 'registro excluído' : 'registros excluídos'}.`);
      if (resultado.aviso) toast.warning(resultado.aviso, { duration: 10_000 });

      setMarcacao(NENHUM);
      aoExcluirEmMassa();
    });
  }

  // O resumo do lote inteiro só muda com os dados ou as escolhas (pode ter centenas de milhares de linhas).
  const resumoDoLote = useMemo(
    () =>
      new Map(
        colunas.map((coluna) => [
          coluna.chave,
          resumir(
            resumos[coluna.chave] ?? resumoPadrao(coluna.tipo),
            coluna.tipo,
            registros.map((registro) => valorParaResumo(coluna, registro)),
            coluna.formato
          ),
        ])
      ),
    [colunas, registros, resumos]
  );

  const temResumo = colunas.some((coluna) => funcaoDe(coluna) !== 'nenhum');

  function linhaDeResumo(rotulo: string, linhas: RegistroTabela[] | null, comEscolha: boolean) {
    return (
      <TableRow className="hover:bg-transparent">
        <TableCell className="text-muted-foreground text-xs font-medium">{rotulo}</TableCell>
        {colunas.map((coluna) => {
          const funcao = funcaoDe(coluna);
          const valor = linhas
            ? resumir(
                funcao,
                coluna.tipo,
                linhas.map((registro) => valorParaResumo(coluna, registro)),
                coluna.formato
              )
            : resumoDoLote.get(coluna.chave);

          return (
            <TableCell key={coluna.chave} className={cn('align-top', ehNumerico(coluna.tipo) && 'text-right')}>
              <div className={cn('flex items-center gap-1.5', ehNumerico(coluna.tipo) && 'justify-end')}>
                {comEscolha ? (
                  <Escolha
                    itens={RESUMOS_POR_TIPO[coluna.tipo].map((item) => ({ valor: item, rotulo: ROTULOS_RESUMO[item] }))}
                    valor={funcao}
                    aoEscolher={(nova) => setResumos({ ...resumos, [coluna.chave]: nova })}
                    rotulo={`Resumo da coluna ${coluna.nome}`}
                    className="text-muted-foreground h-6 border-transparent px-1.5 text-xs shadow-none"
                  />
                ) : (
                  funcao !== 'nenhum' && <span className="text-muted-foreground text-xs">{ROTULOS_RESUMO[funcao]}</span>
                )}
                {valor !== null && <span className="font-semibold tabular-nums">{valor}</span>}
              </div>
            </TableCell>
          );
        })}
        <TableCell colSpan={3} />
      </TableRow>
    );
  }

  return (
    <section
      className={cn('grid min-w-0 gap-2 transition-opacity', carregando && 'pointer-events-none opacity-60')}
      aria-label="Registros"
      aria-busy={carregando}>
      {quantidade > 0 ? (
        <div
          className="border-primary/30 bg-primary/5 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"
          role="region"
          aria-label="Ações em massa">
          <span className="font-medium">
            {marcacao.tipo === 'banco'
              ? `Todos os ${quantidade.toLocaleString('pt-BR')} registros que atendem aos filtros`
              : `${quantidade.toLocaleString('pt-BR')} ${quantidade === 1 ? 'registro selecionado' : 'registros selecionados'}`}
          </span>
          {marcacao.tipo !== 'banco' && todosCarregados && totalFiltrado > registros.length && (
            <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setMarcacao({ tipo: 'banco' })}>
              Selecionar todos os {totalFiltrado.toLocaleString('pt-BR')} que atendem aos filtros
            </Button>
          )}
          <div className="ml-auto flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const selecao = selecaoParaEnvio();

                if (selecao) setExportacao({ selecao, quantidade });
              }}
              disabled={excluindo}>
              <DownloadIcon />
              Exportar
            </Button>
            {podeExcluir && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={excluirMarcados} disabled={excluindo}>
                {excluindo ? <LoaderCircle className="animate-spin" /> : <Trash2Icon />}
                Excluir
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setMarcacao(NENHUM)} disabled={excluindo}>
              <XIcon />
              Limpar seleção
            </Button>
          </div>
        </div>
      ) : (
        aoSelecionar && (
          <p className="text-muted-foreground text-xs">
            Clique em uma linha para editar o registro. Use as caixas da coluna # para exportar ou excluir vários.
          </p>
        )
      )}
      {exportacao && (
        <ExportarRegistros
          aberto
          aoFechar={() => setExportacao(null)}
          entidadeId={entidadeId}
          colunas={colunas}
          selecao={exportacao.selecao}
          quantidade={exportacao.quantidade}
        />
      )}

      <div className="rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">
                <div className="flex items-center gap-0.5">
                  <Checkbox
                    checked={todosDaPagina}
                    indeterminate={!todosDaPagina && algumDaPagina}
                    onCheckedChange={() => marcarLinhas(daPagina, !todosDaPagina)}
                    aria-label="Selecionar as linhas desta página"
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Opções de seleção" />}>
                      <ChevronDownIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-auto min-w-72">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Selecionar</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => marcarLinhas(daPagina, true)}>
                          Esta página ({daPagina.length.toLocaleString('pt-BR')})
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setMarcacao({ tipo: 'ids', ids: new Set(carregados) })}>
                          Todos os carregados ({registros.length.toLocaleString('pt-BR')})
                        </DropdownMenuItem>
                        {totalFiltrado > registros.length && (
                          <DropdownMenuItem onClick={() => setMarcacao({ tipo: 'banco' })}>
                            Todos no banco que atendem aos filtros ({totalFiltrado.toLocaleString('pt-BR')})
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuGroup>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => setMarcacao(NENHUM)} disabled={!quantidade}>
                        Desmarcar todos
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <span className="text-muted-foreground ml-auto text-xs">#</span>
                </div>
              </TableHead>
              {colunas.map((coluna) => (
                <TableHead key={coluna.chave} className={cn(ehNumerico(coluna.tipo) && 'text-right')}>
                  {coluna.nome}
                </TableHead>
              ))}
              <TableHead className="text-right">Cadastrado em</TableHead>
              <TableHead className="text-right">Atualizado em</TableHead>
              <TableHead>Atualizado por</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {daPagina.map((registro, indice) => {
              const ativo = registro.id === selecionado;
              const problemas = Object.values((formulario && registro.pendencias[formulario]) || {});

              return (
                <TableRow
                  key={registro.id}
                  data-state={ativo ? 'selected' : undefined}
                  aria-selected={aoSelecionar ? ativo : undefined}
                  tabIndex={aoSelecionar ? 0 : undefined}
                  onClick={aoSelecionar && (() => aoSelecionar(registro))}
                  onKeyDown={(e) => {
                    if (!aoSelecionar || (e.key !== 'Enter' && e.key !== ' ')) return;

                    e.preventDefault();
                    aoSelecionar(registro);
                  }}
                  className={cn(
                    aoSelecionar && 'focus-visible:bg-muted/50 cursor-pointer outline-none',
                    marcado(registro.id) && 'bg-muted/60',
                    ativo && 'bg-primary/5! shadow-[inset_3px_0_0_var(--color-primary)]'
                  )}>
                  {/* Marcar a linha não abre a edição. */}
                  <TableCell onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1">
                      <label className="text-muted-foreground flex flex-1 cursor-pointer items-center justify-between gap-2 text-xs tabular-nums">
                        <Checkbox
                          checked={marcado(registro.id)}
                          onCheckedChange={() => alternar(registro.id)}
                          aria-label={`Selecionar linha ${inicio + indice + 1}`}
                        />
                        {inicio + indice + 1}
                      </label>
                      {/* Espaço sempre reservado, para os números das linhas ficarem alinhados. */}
                      <span className="flex w-3.5 shrink-0">
                        {problemas.length > 0 && (
                          <IconeProblemas titulo="Precisa de alteração" problemas={problemas} aoClicar={aoSelecionar && (() => aoSelecionar(registro))} />
                        )}
                      </span>
                    </div>
                  </TableCell>
                  {colunas.map((coluna) => {
                    const valor = valorDaCelula(coluna, registro);

                    return (
                      <TableCell
                        key={coluna.chave}
                        className={cn(
                          'max-w-64 truncate',
                          ehNumerico(coluna.tipo) && 'text-right tabular-nums',
                          estiloDaCelula(regrasPorChave.get(coluna.chave), coluna.tipo, valor, hojeTexto)
                        )}>
                        {formatarCelula(coluna.tipo === 'relacionamento' ? 'texto' : coluna.tipo, valor, coluna.formato)}
                      </TableCell>
                    );
                  })}
                  <TableCell className="text-muted-foreground text-right tabular-nums">{registro.criadoEm}</TableCell>
                  <TableCell className="text-muted-foreground text-right tabular-nums">{registro.atualizadoEm}</TableCell>
                  <TableCell className="text-muted-foreground max-w-48 truncate">{registro.atualizadoPor}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
          <TableFooter className="bg-muted/30">
            {totalPaginas > 1 ? (
              <>
                {linhaDeResumo('Página', daPagina, true)}
                {linhaDeResumo('Total', null, false)}
              </>
            ) : (
              linhaDeResumo('Total', null, true)
            )}
          </TableFooter>
        </Table>
      </div>

      <nav className="text-muted-foreground flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm" aria-label="Paginação">
        <span className="tabular-nums">
          {registros.length > 0 && `${(inicio + 1).toLocaleString('pt-BR')}–${(inicio + daPagina.length).toLocaleString('pt-BR')} de `}
          {registros.length.toLocaleString('pt-BR')} {registros.length === 1 ? 'registro' : 'registros'}
          {!temResumo && ' · escolha um resumo no rodapé da coluna'}
        </span>

        <div className="flex flex-wrap items-center gap-3">
          <LinhasPorPagina
            valor={linhasPorPagina}
            aoAlterar={(linhas) => {
              setLinhasPorPagina(linhas);
              setPagina(1);
            }}
          />
          {totalPaginas > 1 && (
            <div className="flex items-center gap-1">
              <Button variant="outline" size="icon-sm" onClick={() => setPagina(1)} disabled={pagina <= 1} aria-label="Primeira página">
                <ChevronsLeftIcon />
              </Button>
              <Button variant="outline" size="icon-sm" onClick={() => setPagina(pagina - 1)} disabled={pagina <= 1} aria-label="Página anterior">
                <ChevronLeftIcon />
              </Button>
              <span className="px-1 tabular-nums">
                {pagina.toLocaleString('pt-BR')} / {totalPaginas.toLocaleString('pt-BR')}
              </span>
              <Button variant="outline" size="icon-sm" onClick={() => setPagina(pagina + 1)} disabled={pagina >= totalPaginas} aria-label="Próxima página">
                <ChevronRightIcon />
              </Button>
              <Button variant="outline" size="icon-sm" onClick={() => setPagina(totalPaginas)} disabled={pagina >= totalPaginas} aria-label="Última página">
                <ChevronsRightIcon />
              </Button>
            </div>
          )}
        </div>
      </nav>
    </section>
  );
}

/** Quantidade livre de linhas por página: vale ao sair do campo ou com Enter. */
function LinhasPorPagina({ valor, aoAlterar }: { valor: number; aoAlterar: (linhas: number) => void }) {
  const [texto, setTexto] = useState<string | null>(null);

  function confirmar() {
    const linhas = Number.parseInt(texto ?? '', 10);

    if (Number.isInteger(linhas) && linhas >= 1 && linhas !== valor) aoAlterar(linhas);
    setTexto(null);
  }

  return (
    <label className="flex items-center gap-2">
      Linhas por página
      <Input
        type="number"
        min={1}
        step={1}
        inputMode="numeric"
        value={texto ?? String(valor)}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={confirmar}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;

          e.preventDefault();
          confirmar();
        }}
        className="h-7 w-20 tabular-nums"
      />
    </label>
  );
}
