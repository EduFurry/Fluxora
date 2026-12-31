'use client';

import { enviarRegistro } from '@/app/actions/fluxos';
import { excluirListaRegistro } from '@/app/actions/registros';
import { IconeAviso, ValorAnterior, type AvisoRegistro } from '@/components/notificacoes/aviso-tabela';
import { CabecalhoColuna, EscolhaColunas } from '@/components/registros/cabecalho-coluna';
import { CelulaEditavel } from '@/components/registros/celula-editavel';
import { formatarCelula, valorCelula, valorResumo } from '@/components/registros/celulas';
import { ehListaChave, ehOrdem, LISTA_COLUNA_FIXA, ordenarRegistro, type ChaveFixa, type Ordem } from '@/components/registros/colunas';
import { Escolha } from '@/components/registros/escolha';
import { ExportarRegistros } from '@/components/registros/exportar-registros';
import { IconeProblemas } from '@/components/registros/icone-problemas';
import { LinhaNova, type CadastroTabela } from '@/components/registros/linha-nova';
import type { ColunaTabela, FluxoEntidade, RegistroTabela } from '@/components/registros/tipos';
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
import { chaveCelula, type EdicaoTabela } from '@/hooks/use-edicao-tabela';
import { usePreferencia } from '@/hooks/use-preferencia';
import { hoje } from '@/lib/datas';
import type { CampoTabela } from '@/lib/edicao-tabela';
import { montarTeste, type FiltroTela } from '@/lib/filtro-tela';
import { LISTA_FUNCAO_RESUMO, resumir, RESUMO_POR_TIPO, resumoPadrao, ROTULO_RESUMO, type FuncaoResumo } from '@/lib/resumo';
import { ehNumerico } from '@/lib/schemas/entidades';
import type { Filtro } from '@/lib/schemas/filtros';
import { estiloCelula, type RegraFormatacao } from '@/lib/schemas/formatacao';
import { CLASSE_CATEGORIA } from '@/lib/schemas/notificacoes';
import { MAXIMO_ID_SELECAO, type Selecao } from '@/lib/schemas/selecao';
import { cn } from '@/lib/utils_shadcn';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  DownloadIcon,
  LoaderCircle,
  SendIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

/** Linhas por página quando a pessoa ainda não escolheu. */
export const LINHA_POR_PAGINA_PADRAO = 100;

const ehLinhaPorPagina = (valor: unknown): valor is number => Number.isInteger(valor) && (valor as number) >= 1;

const ehResumo = (valor: unknown): valor is Record<string, FuncaoResumo> =>
  !!valor && typeof valor === 'object' && Object.values(valor).every((item) => (LISTA_FUNCAO_RESUMO as readonly unknown[]).includes(item));

type Props = {
  entidadeId: string;
  /** Todas as colunas que a pessoa pode ver; ela escolhe quais ficam na tela. */
  lista_coluna: ColunaTabela[];
  /** O lote inteiro carregado do banco; a tabela pagina dentro dele. */
  lista_registro: RegistroTabela[];
  lista_regra: RegraFormatacao[];
  /** O que a pessoa ainda não viu, por ID do registro. */
  avisoPorRegistro: Map<string, AvisoRegistro>;
  /** Formulário em uso (`chaveLayout`): a tabela aponta o que está em desacordo com ele. */
  formulario: string | null;
  selecionado: string | null;
  aoSelecionar?: (registro: RegistroTabela) => void;
  carregando: boolean;
  /** Filtros aplicados e quantos registros os atendem no banco (para "selecionar todos do banco"). */
  filtro: Filtro;
  /** Filtro aplicado aqui, sobre os registros carregados (`null` = nenhum). */
  filtroTela: FiltroTela | null;
  totalFiltrado: number;
  /** Pode alterar os registros: excluir e enviar vários de uma vez. */
  podeEditar: boolean;
  /** Fluxos que saem da entidade: para onde os registros podem ser enviados. */
  lista_saida: FluxoEntidade['lista_saida'];
  /** Depois de uma exclusão em massa (ex.: sair do modo de edição). */
  aoExcluirEmMassa: () => void;
  edicao: EdicaoTabela;
  /** Preenchido no modo "direto na tabela": o que pode ser alterado e a linha de cadastro. */
  naTabela: {
    campoPorChave: Map<string, CampoTabela>;
    /** Por que esta célula só pode ser lida, ou `null`. */
    bloqueio: (registro: RegistroTabela, coluna: ColunaTabela) => string | null;
    cadastro: CadastroTabela;
  } | null;
};

/** Marcados um a um (IDs), ou todos os que atendem aos filtros no banco, carregados ou não. */
type Marcacao = { tipo: 'banco' } | { tipo: 'ids'; lista_id: Set<string> };

const CELULA_FIXA: Record<ChaveFixa, { classe: string; ler: (registro: RegistroTabela) => string }> = {
  enviado_para: { classe: 'max-w-48 truncate', ler: (registro) => registro.enviadoPara || '—' },
  criado_em: { classe: 'text-right tabular-nums', ler: (registro) => registro.criadoEm },
  atualizado_em: { classe: 'text-right tabular-nums', ler: (registro) => registro.atualizadoEm },
  atualizado_por: { classe: 'max-w-48 truncate', ler: (registro) => registro.atualizadoPor },
};

const contarRegistro = (total: number) => `${total.toLocaleString('pt-BR')} ${total === 1 ? 'registro' : 'registros'}`;

const NENHUM: Marcacao = { tipo: 'ids', lista_id: new Set() };

/**
 * Tabela de registros paginada no navegador. A ordem vale para o lote carregado inteiro, não só
 * para a página, e fica guardada na sessão com as colunas ocultas. No rodapé, resumos por coluna (soma, média...):
 * com mais de uma página, uma linha resume a página e outra o lote carregado inteiro.
 */
export function TabelaRegistros({
  entidadeId,
  lista_coluna: lista_coluna_total,
  lista_registro: lista_registro_original,
  lista_regra,
  avisoPorRegistro,
  formulario,
  selecionado,
  aoSelecionar,
  carregando,
  filtro,
  filtroTela,
  totalFiltrado,
  podeEditar,
  lista_saida,
  aoExcluirEmMassa,
  edicao: { alteradoPorId, rascunhoPorCelula, salvar, descartar, atualizar },
  naTabela,
}: Props) {
  const [linhaPorPagina, setLinhaPorPagina] = usePreferencia('fluxora:linhas-por-pagina', LINHA_POR_PAGINA_PADRAO, ehLinhaPorPagina);
  const [resumoPorColuna, setResumoPorColuna] = usePreferencia<Record<string, FuncaoResumo>>(`fluxora:resumos:${entidadeId}`, {}, ehResumo);
  const [paginaEscolhida, setPagina] = useState(1);

  // ------------------------------------------------------------ colunas e ordem (só nesta sessão)
  const [ordem, setOrdem] = usePreferencia<Ordem | null>(`fluxora:ordem:${entidadeId}`, null, ehOrdem, 'sessionStorage');
  const [lista_oculta, setListaOculta] = usePreferencia<string[]>(`fluxora:colunas-ocultas:${entidadeId}`, [], ehListaChave, 'sessionStorage');

  const lista_coluna = useMemo(() => {
    const lista_visivel = lista_coluna_total.filter((coluna) => !lista_oculta.includes(coluna.chave));

    // As que sobravam podem ter sido excluídas da entidade: melhor mostrar tudo que uma tabela sem dados.
    return lista_visivel.length ? lista_visivel : lista_coluna_total;
  }, [lista_coluna_total, lista_oculta]);
  const lista_coluna_fixa_total = LISTA_COLUNA_FIXA.filter((coluna) => coluna.chave !== 'enviado_para' || lista_saida.length > 0);
  const lista_coluna_fixa = lista_coluna_fixa_total.filter((coluna) => !lista_oculta.includes(coluna.chave));
  const lista_chave_visivel = new Set<string>([...lista_coluna, ...lista_coluna_fixa].map((coluna) => coluna.chave));
  /** Pelo menos um campo da entidade fica na tela. */
  const podeOcultar = (chave: string) => lista_coluna.length > 1 || lista_coluna[0]?.chave !== chave;

  // ------------------------------------------------------------ filtro de tela
  const soPagina = filtroTela?.escopo === 'pagina';
  const atende = useMemo(() => filtroTela && montarTeste(filtroTela.filtro, lista_coluna_total), [filtroTela, lista_coluna_total]);
  const temAlterado = alteradoPorId.size > 0;
  /** O registro com o que a pessoa alterou direto na tabela. */
  const atual = (registro: RegistroTabela) => alteradoPorId.get(registro.id) ?? registro;
  /**
   * Registros da tabela, em ordem. No filtro "esta página" são todos: as linhas saem depois, de cada página.
   * Uma célula alterada não refaz a lista (por isso `alteradoPorId` não está nas dependências): a
   * linha sairia do lugar, ou da tela, enquanto a pessoa ainda a edita. Ordenar ou filtrar de novo refaz.
   */
  const lista_registro = useMemo(() => {
    const lista_atual = lista_registro_original.map(atual);

    return ordenarRegistro(atende && !soPagina ? lista_atual.filter(atende) : lista_atual, ordem, lista_coluna_total);
  }, [lista_registro_original, atende, soPagina, ordem, lista_coluna_total]);

  function ordenar(nova: Ordem | null) {
    setOrdem(nova);
    setPagina(1);
  }

  function alternarColuna(chave: string, visivel: boolean) {
    // Parte do que está na tela, e não do que foi guardado, que pode citar campos excluídos.
    const lista_nova = [...lista_coluna_total, ...lista_coluna_fixa_total]
      .map((coluna) => coluna.chave)
      .filter((item) => (item === chave ? !visivel : !lista_chave_visivel.has(item)));

    setListaOculta(lista_nova);
    // Sem a coluna na tela, não daria para ver por que a tabela está nessa ordem.
    if (!visivel && ordem?.chave === chave) ordenar(null);
  }

  const totalPagina = Math.max(1, Math.ceil(lista_registro.length / linhaPorPagina));
  const pagina = Math.min(paginaEscolhida, totalPagina);
  const inicio = (pagina - 1) * linhaPorPagina;
  const lista_registro_pagina = lista_registro
    .slice(inicio, inicio + linhaPorPagina)
    .filter((registro) => !soPagina || atende!(registro))
    .map(atual);
  const hojeTexto = useMemo(() => hoje(), []);
  const regraPorChave = useMemo(() => Map.groupBy(lista_regra, (regra) => regra.chave), [lista_regra]);
  const funcaoColuna = (coluna: ColunaTabela) => resumoPorColuna[coluna.chave] ?? resumoPadrao(coluna.tipo);

  // ------------------------------------------------------------ seleção em massa
  const [marcacao, setMarcacao] = useState<Marcacao>(NENHUM);
  /** Seleção congelada no clique em "Exportar" (o diálogo aberto não muda com a tabela). */
  const [exportacao, setExportacao] = useState<{ selecao: Selecao; quantidade: number } | null>(null);
  const [excluindo, startExclusao] = useTransition();
  const [enviando, startEnvio] = useTransition();
  const ocupado = excluindo || enviando;
  /** Carregados e não escondidos por um filtro de tela: o que está escondido nunca entra numa ação em massa. */
  const lista_id_carregado = useMemo(
    () => new Set(lista_registro.filter((registro) => !soPagina || atende!(registro)).map((registro) => registro.id)),
    [lista_registro, soPagina, atende]
  );
  /** "Todos do banco" segue os filtros do banco: com um filtro de tela, pegaria registros escondidos. */
  const podeMarcarBanco = !filtroTela && totalFiltrado > lista_registro.length;
  // Depois de excluir ou atualizar, IDs que não estão mais na tabela deixam de contar.
  const lista_id_marcado = marcacao.tipo === 'banco' ? [] : [...marcacao.lista_id].filter((id) => lista_id_carregado.has(id));
  const quantidade = marcacao.tipo === 'banco' ? totalFiltrado : lista_id_marcado.length;
  const marcado = (id: string) => marcacao.tipo === 'banco' || marcacao.lista_id.has(id);
  const paginaMarcada = lista_registro_pagina.length > 0 && lista_registro_pagina.every((registro) => marcado(registro.id));
  const algumMarcado = lista_registro_pagina.some((registro) => marcado(registro.id));
  const loteMarcado = marcacao.tipo === 'banco' || lista_id_marcado.length === lista_registro.length;

  // Outro filtro de tela: a seleção era sobre as linhas de antes. Ajustado durante a renderização,
  // para nenhuma ação em massa ver a seleção antiga com o filtro novo.
  const [filtroAnterior, setFiltroAnterior] = useState(filtroTela);

  if (filtroTela !== filtroAnterior) {
    setFiltroAnterior(filtroTela);
    setMarcacao(NENHUM);
    // "Esta página" continua na página em que a pessoa está.
    if (filtroTela?.escopo === 'carregados' || filtroAnterior?.escopo === 'carregados') setPagina(1);
  }

  /** Sai do modo "todos do banco" mantendo marcados os carregados. */
  const listarIdMarcado = () => new Set(marcacao.tipo === 'banco' ? lista_id_carregado : lista_id_marcado);

  function alternar(id: string) {
    const lista_id = listarIdMarcado();

    if (lista_id.has(id)) lista_id.delete(id);
    else lista_id.add(id);

    setMarcacao({ tipo: 'ids', lista_id });
  }

  function marcarLinha(lista_linha: RegistroTabela[], marcar: boolean) {
    const lista_id = listarIdMarcado();

    for (const registro of lista_linha)
      if (marcar) lista_id.add(registro.id);
      else lista_id.delete(registro.id);

    setMarcacao({ tipo: 'ids', lista_id });
  }

  /** O que vai para o servidor: tudo o que atende aos filtros vai como filtros (não como milhares de IDs). */
  function montarSelecao(): Selecao | null {
    // Uma alteração na tabela pode ter tirado registros do filtro: o total na tela é o de antes dela.
    if (marcacao.tipo === 'banco' && temAlterado) {
      atualizar();
      toast.info('A tabela foi atualizada com as suas alterações. Confira o total e tente de novo.');
      return null;
    }
    if (marcacao.tipo === 'banco' || (lista_id_marcado.length === totalFiltrado && !temAlterado)) return { filtro, esperado: totalFiltrado };
    if (lista_id_marcado.length > MAXIMO_ID_SELECAO) {
      toast.error(`Seleção grande demais (máx. ${MAXIMO_ID_SELECAO.toLocaleString('pt-BR')}). Use "Todos no banco que atendem aos filtros".`);
      return null;
    }

    return { lista_id: lista_id_marcado };
  }

  /** Cria a linha dos registros marcados em outra entidade. Repetir é seguro: quem já tem a sua fica como está. */
  function enviarMarcado({ id, nome }: FluxoEntidade['lista_saida'][number]) {
    const selecao = montarSelecao();

    if (!selecao) return;

    startEnvio(async () => {
      const resultado = await enviarRegistro(id, selecao);

      if ('erro' in resultado) return void toast.error(resultado.erro);

      const { totalEnviado, totalExistente } = resultado;
      const existente = totalExistente ? ` ${contarRegistro(totalExistente)} já ${totalExistente === 1 ? 'estava' : 'estavam'} lá.` : '';

      if (totalEnviado) toast.success(`${contarRegistro(totalEnviado)} ${totalEnviado === 1 ? 'enviado' : 'enviados'} para ${nome}.${existente}`);
      else toast.info(`Nada a enviar.${existente}`);

      setMarcacao(NENHUM);
    });
  }

  function excluirMarcado() {
    const selecao = montarSelecao();
    const aviso = lista_saida.length ? ` As linhas criadas a partir deles em ${lista_saida.map((fluxo) => fluxo.nome).join(', ')} saem junto.` : '';

    if (!selecao || !window.confirm(`Excluir ${contarRegistro(quantidade)}?${aviso} Esta ação não pode ser desfeita.`)) return;

    startExclusao(async () => {
      const resultado = await excluirListaRegistro(entidadeId, selecao);

      if ('erro' in resultado) return void toast.error(resultado.erro);

      if (resultado.totalExcluido)
        toast.success(`${resultado.totalExcluido.toLocaleString('pt-BR')} ${resultado.totalExcluido === 1 ? 'registro excluído' : 'registros excluídos'}.`);
      if (resultado.aviso) toast.warning(resultado.aviso, { duration: 10_000 });

      setMarcacao(NENHUM);
      aoExcluirEmMassa();
    });
  }

  // O resumo do lote inteiro só muda com os dados ou as escolhas (pode ter centenas de milhares de linhas).
  const resumoLote = useMemo(
    () =>
      new Map(
        lista_coluna.map((coluna) => [
          coluna.chave,
          resumir(
            resumoPorColuna[coluna.chave] ?? resumoPadrao(coluna.tipo),
            coluna.tipo,
            lista_registro.map((registro) => valorResumo(coluna, atual(registro))),
            coluna.formato
          ),
        ])
      ),
    [lista_coluna, lista_registro, alteradoPorId, resumoPorColuna]
  );

  // Um erro da linha nova numa coluna oculta não teria como ser corrigido: ela volta à tela.
  const erroCadastro = naTabela?.cadastro.erroPorChave;

  useEffect(() => {
    if (erroCadastro && lista_oculta.some((chave) => erroCadastro[chave])) setListaOculta(lista_oculta.filter((chave) => !erroCadastro[chave]));
  }, [erroCadastro, lista_oculta, setListaOculta]);

  const temResumo = lista_coluna.some((coluna) => funcaoColuna(coluna) !== 'nenhum');

  function linhaResumo(rotulo: string, lista_linha: RegistroTabela[] | null, comEscolha: boolean) {
    return (
      <TableRow className="hover:bg-transparent">
        <TableCell className="text-muted-foreground text-xs font-medium">{rotulo}</TableCell>
        {lista_coluna.map((coluna) => {
          const funcao = funcaoColuna(coluna);
          const valor = lista_linha
            ? resumir(
                funcao,
                coluna.tipo,
                lista_linha.map((registro) => valorResumo(coluna, registro)),
                coluna.formato
              )
            : resumoLote.get(coluna.chave);

          return (
            <TableCell key={coluna.chave} className={cn('align-top', ehNumerico(coluna.tipo) && 'text-right')}>
              <div className={cn('flex items-center gap-1.5', ehNumerico(coluna.tipo) && 'justify-end')}>
                {comEscolha ? (
                  <Escolha
                    lista_item={RESUMO_POR_TIPO[coluna.tipo].map((item) => ({ valor: item, rotulo: ROTULO_RESUMO[item] }))}
                    valor={funcao}
                    aoEscolher={(nova) => setResumoPorColuna({ ...resumoPorColuna, [coluna.chave]: nova })}
                    rotulo={`Resumo da coluna ${coluna.nome}`}
                    className="text-muted-foreground h-6 border-transparent px-1.5 text-xs shadow-none"
                  />
                ) : (
                  funcao !== 'nenhum' && <span className="text-muted-foreground text-xs">{ROTULO_RESUMO[funcao]}</span>
                )}
                {valor !== null && <span className="font-semibold tabular-nums">{valor}</span>}
              </div>
            </TableCell>
          );
        })}
        {lista_coluna_fixa.length > 0 && <TableCell colSpan={lista_coluna_fixa.length} />}
      </TableRow>
    );
  }

  return (
    <section
      className={cn('grid min-w-0 grid-cols-1 gap-2 transition-opacity', carregando && 'pointer-events-none opacity-60')}
      aria-label="Registros"
      aria-busy={carregando}>
      {quantidade > 0 && (
        <div
          className="border-primary/30 bg-primary/5 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-1.5 text-sm"
          role="region"
          aria-label="Ações em massa">
          <span className="font-medium">
            {marcacao.tipo === 'banco'
              ? `Todos os ${quantidade.toLocaleString('pt-BR')} registros que atendem aos filtros`
              : `${contarRegistro(quantidade)} ${quantidade === 1 ? 'selecionado' : 'selecionados'}`}
          </span>
          {marcacao.tipo !== 'banco' && loteMarcado && podeMarcarBanco && (
            <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setMarcacao({ tipo: 'banco' })}>
              Selecionar todos os {totalFiltrado.toLocaleString('pt-BR')} que atendem aos filtros
            </Button>
          )}
          <div className="ml-auto flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const selecao = montarSelecao();

                if (selecao) setExportacao({ selecao, quantidade });
              }}
              disabled={ocupado}>
              <DownloadIcon />
              Exportar
            </Button>
            {podeEditar &&
              lista_saida.map((fluxo) => (
                <Button key={fluxo.id} size="sm" variant="outline" onClick={() => enviarMarcado(fluxo)} disabled={ocupado}>
                  {enviando ? <LoaderCircle className="animate-spin" /> : <SendIcon />}
                  Enviar para {fluxo.nome}
                </Button>
              ))}
            {podeEditar && (
              <Button size="sm" variant="outline" className="text-destructive" onClick={excluirMarcado} disabled={ocupado}>
                {excluindo ? <LoaderCircle className="animate-spin" /> : <Trash2Icon />}
                Excluir
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setMarcacao(NENHUM)} disabled={ocupado}>
              <XIcon />
              Limpar seleção
            </Button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground min-w-0 flex-1 text-xs">
          {naTabela && 'Clique em uma célula para alterar: Enter salva e desce, Tab vai para a próxima, Esc desfaz. '}
          Clique no nome de uma coluna para ordenar os registros carregados.
          {aoSelecionar &&
            ` Clique em uma linha para editar o registro. Use as caixas da coluna # para exportar${lista_saida.length ? ', enviar' : ''} ou excluir vários.`}
        </p>
        <EscolhaColunas
          lista_coluna={[...lista_coluna_total, ...lista_coluna_fixa_total].map(({ chave, nome }) => ({
            chave,
            nome,
            visivel: lista_chave_visivel.has(chave),
            podeOcultar: podeOcultar(chave),
          }))}
          aoAlternar={alternarColuna}
          aoMostrarTodas={() => setListaOculta([])}
        />
      </div>
      {exportacao && (
        <ExportarRegistros
          aberto
          aoFechar={() => setExportacao(null)}
          entidadeId={entidadeId}
          lista_coluna={lista_coluna}
          selecao={exportacao.selecao}
          quantidade={exportacao.quantidade}
        />
      )}

      <div className="rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-28">
                <div className="flex items-center gap-0.5">
                  <Checkbox
                    checked={paginaMarcada}
                    indeterminate={!paginaMarcada && algumMarcado}
                    onCheckedChange={() => marcarLinha(lista_registro_pagina, !paginaMarcada)}
                    aria-label="Selecionar as linhas desta página"
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Opções de seleção" />}>
                      <ChevronDownIcon />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-auto min-w-72">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Selecionar</DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => marcarLinha(lista_registro_pagina, true)}>
                          Esta página ({lista_registro_pagina.length.toLocaleString('pt-BR')})
                        </DropdownMenuItem>
                        {!soPagina && (
                          <DropdownMenuItem onClick={() => setMarcacao({ tipo: 'ids', lista_id: new Set(lista_id_carregado) })}>
                            {filtroTela ? 'Todos os filtrados' : 'Todos os carregados'} ({lista_registro.length.toLocaleString('pt-BR')})
                          </DropdownMenuItem>
                        )}
                        {podeMarcarBanco && (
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
              {[...lista_coluna, ...lista_coluna_fixa].map((coluna) => (
                <CabecalhoColuna
                  key={coluna.chave}
                  coluna={coluna}
                  aDireita={ehNumerico(coluna.tipo) || coluna.chave === 'criado_em' || coluna.chave === 'atualizado_em'}
                  obrigatorio={naTabela?.campoPorChave.get(coluna.chave)?.obrigatorio}
                  ordem={ordem}
                  aoOrdenar={ordenar}
                  podeOcultar={podeOcultar(coluna.chave)}
                  aoOcultar={() => alternarColuna(coluna.chave, false)}
                />
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {naTabela && (
              <LinhaNova cadastro={naTabela.cadastro} campoPorChave={naTabela.campoPorChave} lista_coluna={lista_coluna} totalFixa={lista_coluna_fixa.length} />
            )}
            {lista_registro_original.length > 0 && !lista_registro_pagina.length && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={1 + lista_coluna.length + lista_coluna_fixa.length} className="text-muted-foreground h-24 text-center">
                  {soPagina ? 'Nenhuma linha desta página atende ao filtro.' : 'Nenhum registro carregado atende ao filtro.'} Para procurar em todos, use
                  &quot;Buscar o mesmo no banco&quot;.
                </TableCell>
              </TableRow>
            )}
            {lista_registro_pagina.map((registro, indice) => {
              const ativo = registro.id === selecionado;
              const pendenciaPorChave = (formulario && registro.pendenciaPorLayout[formulario]) || {};
              const lista_problema = Object.values(pendenciaPorChave);
              const aviso = avisoPorRegistro.get(registro.id);
              const primeiraEditavel = naTabela && lista_coluna.find((coluna) => !naTabela.bloqueio(registro, coluna));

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
                  <TableCell
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    className={aviso && CLASSE_CATEGORIA[aviso.categoria].fundo}>
                    <div className="flex items-center gap-1">
                      <label className="text-muted-foreground flex flex-1 cursor-pointer items-center justify-between gap-2 text-xs tabular-nums">
                        <Checkbox
                          checked={marcado(registro.id)}
                          onCheckedChange={() => alternar(registro.id)}
                          aria-label={`Selecionar linha ${inicio + indice + 1}`}
                        />
                        {inicio + indice + 1}
                      </label>
                      {/* Espaços sempre reservados, para os números das linhas ficarem alinhados. */}
                      <span className="flex w-4 shrink-0">{aviso && <IconeAviso aviso={aviso} />}</span>
                      <span className="flex w-3.5 shrink-0">
                        {lista_problema.length > 0 && (
                          <IconeProblemas
                            titulo="Precisa de alteração"
                            lista_problema={lista_problema}
                            aoClicar={aoSelecionar && (() => aoSelecionar(registro))}
                          />
                        )}
                      </span>
                    </div>
                  </TableCell>
                  {lista_coluna.map((coluna) => {
                    const { chave } = coluna;
                    const motivo = naTabela && naTabela.bloqueio(registro, coluna);
                    const campo = motivo ? undefined : naTabela?.campoPorChave.get(chave);
                    const avisoCelula = aviso?.celulaPorChave[chave];

                    if (campo)
                      return (
                        <CelulaEditavel
                          key={chave}
                          campo={campo}
                          coluna={coluna}
                          registro={registro}
                          rascunho={rascunhoPorCelula.get(chaveCelula(registro.id, chave))}
                          pendencia={pendenciaPorChave[chave]}
                          aviso={avisoCelula}
                          primeira={coluna === primeiraEditavel}
                          lista_regra={regraPorChave.get(chave)}
                          hoje={hojeTexto}
                          salvar={salvar}
                          descartar={descartar}
                        />
                      );

                    const valor = valorCelula(coluna, registro);

                    return (
                      <TableCell
                        key={chave}
                        title={[avisoCelula?.detalhe, motivo].filter(Boolean).join('\n') || undefined}
                        onClick={motivo ? () => toast.info(motivo, { id: 'celula-bloqueada' }) : undefined}
                        className={cn(
                          'max-w-64 truncate',
                          ehNumerico(coluna.tipo) && 'text-right tabular-nums',
                          motivo && 'bg-muted/40 text-muted-foreground',
                          estiloCelula(regraPorChave.get(chave), coluna.tipo, valor, hojeTexto),
                          avisoCelula && CLASSE_CATEGORIA[avisoCelula.categoria].fundo
                        )}>
                        {formatarCelula(coluna.tipo === 'relacionamento' ? 'texto' : coluna.tipo, valor, coluna.formato)}
                        {avisoCelula && <ValorAnterior aviso={avisoCelula} />}
                      </TableCell>
                    );
                  })}
                  {lista_coluna_fixa.map(({ chave }) => (
                    <TableCell key={chave} className={cn('text-muted-foreground', CELULA_FIXA[chave].classe)}>
                      {CELULA_FIXA[chave].ler(registro)}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
          {lista_registro_original.length > 0 && (
            <TableFooter className="bg-muted/30">
              {totalPagina > 1 || soPagina ? (
                <>
                  {linhaResumo('Página', lista_registro_pagina, true)}
                  {linhaResumo(soPagina ? 'Carregados' : 'Total', null, false)}
                </>
              ) : (
                linhaResumo('Total', null, true)
              )}
            </TableFooter>
          )}
        </Table>
      </div>

      {lista_registro_original.length > 0 && (
        <nav className="text-muted-foreground flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm" aria-label="Paginação">
          <span className="tabular-nums">
            {soPagina
              ? `${lista_registro_pagina.length.toLocaleString('pt-BR')} de ${Math.min(linhaPorPagina, lista_registro.length - inicio).toLocaleString('pt-BR')} linhas desta página · `
              : lista_registro.length > 0 && `${(inicio + 1).toLocaleString('pt-BR')}–${(inicio + lista_registro_pagina.length).toLocaleString('pt-BR')} de `}
            {lista_registro.length.toLocaleString('pt-BR')} {lista_registro.length === 1 ? 'registro' : 'registros'}
            {soPagina && ' carregados'}
            {filtroTela && !soPagina && ` (de ${lista_registro_original.length.toLocaleString('pt-BR')} carregados)`}
            {!temResumo && ' · escolha um resumo no rodapé da coluna'}
          </span>

          <div className="flex flex-wrap items-center gap-3">
            <LinhasPorPagina
              valor={linhaPorPagina}
              aoAlterar={(itemPorLinha) => {
                setLinhaPorPagina(itemPorLinha);
                setPagina(1);
              }}
            />
            {totalPagina > 1 && (
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon-sm" onClick={() => setPagina(1)} disabled={pagina <= 1} aria-label="Primeira página">
                  <ChevronsLeftIcon />
                </Button>
                <Button variant="outline" size="icon-sm" onClick={() => setPagina(pagina - 1)} disabled={pagina <= 1} aria-label="Página anterior">
                  <ChevronLeftIcon />
                </Button>
                <span className="px-1 tabular-nums">
                  {pagina.toLocaleString('pt-BR')} / {totalPagina.toLocaleString('pt-BR')}
                </span>
                <Button variant="outline" size="icon-sm" onClick={() => setPagina(pagina + 1)} disabled={pagina >= totalPagina} aria-label="Próxima página">
                  <ChevronRightIcon />
                </Button>
                <Button variant="outline" size="icon-sm" onClick={() => setPagina(totalPagina)} disabled={pagina >= totalPagina} aria-label="Última página">
                  <ChevronsRightIcon />
                </Button>
              </div>
            )}
          </div>
        </nav>
      )}
    </section>
  );
}

/** Quantidade livre de linhas por página: vale ao sair do campo ou com Enter. */
function LinhasPorPagina({ valor, aoAlterar }: { valor: number; aoAlterar: (itemPorLinha: number) => void }) {
  const [texto, setTexto] = useState<string | null>(null);

  function confirmar() {
    const itemPorLinha = Number.parseInt(texto ?? '', 10);

    if (Number.isInteger(itemPorLinha) && itemPorLinha >= 1 && itemPorLinha !== valor) aoAlterar(itemPorLinha);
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
