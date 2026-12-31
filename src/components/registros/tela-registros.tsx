'use client';

import { criarRegistro, editarRegistro, excluirRegistro, type ResultadoRegistro } from '@/app/actions/registros';
import { FaixaNotificacao, reunirAviso } from '@/components/notificacoes/aviso-tabela';
import { useNotificacao } from '@/components/notificacoes/provedor';
import { RegrasEntidade } from '@/components/notificacoes/regras-entidade';
import type { LoteNotificacao } from '@/components/notificacoes/tipos';
import { formatarCelula, valorCelula } from '@/components/registros/celulas';
import { EntradaCampo } from '@/components/registros/entrada-campo';
import { FiltrosRegistros } from '@/components/registros/filtros-registros';
import { FormatacaoColunas } from '@/components/registros/formatacao-colunas';
import { TabelaRegistros } from '@/components/registros/tabela-registros';
import {
  chaveLayout,
  type CampoPreenchimento,
  type ColunaTabela,
  type FluxoEntidade,
  type InfoLote,
  type LayoutPreenchimento,
  type RegistroTabela,
} from '@/components/registros/tipos';
import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useEdicaoTabela, valorRegistro, type EdicaoTabela } from '@/hooks/use-edicao-tabela';
import { useModo } from '@/hooks/use-modo';
import { usePreferencia } from '@/hooks/use-preferencia';
import { agora } from '@/lib/datas';
import { listarCampoTabela, type ModoPreenchimento } from '@/lib/edicao-tabela';
import type { EscopoFiltro, FiltroTela } from '@/lib/filtro-tela';
import { filtroPadrao, filtroPendencia, mesmoFiltro, PARAMETRO_FILTRO, type Filtro } from '@/lib/schemas/filtros';
import type { RegraFormatacao } from '@/lib/schemas/formatacao';
import { CLASSE_LARGURA } from '@/lib/schemas/formularios';
import type { RegraNotificacao } from '@/lib/schemas/notificacoes';
import { erroPorCampo, listarDiaEdicao, montarSchemaRegistro, type EntradaPorChave } from '@/lib/schemas/registros';
import { padraoParaEntrada } from '@/lib/schemas/regras';
import { cn } from '@/lib/utils_shadcn';
import {
  CalculatorIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DatabaseIcon,
  LoaderCircle,
  LockIcon,
  PencilIcon,
  PencilRulerIcon,
  PlusIcon,
  RectangleEllipsisIcon,
  RefreshCwIcon,
  Table2Icon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

type Props = {
  areaId: string;
  entidadeId: string;
  dono: boolean;
  podeEditar: boolean;
  lista_layout: LayoutPreenchimento[];
  layoutInicial: string | null;
  /** Campos que não estão em nenhum formulário, mas podem ser alterados direto na tabela. */
  lista_avulso: CampoPreenchimento[];
  modoInicial: ModoPreenchimento;
  /** Campos visíveis da entidade, na ordem definida pelo dono. */
  lista_coluna: ColunaTabela[];
  /** Lote carregado do banco (a tabela pagina dentro dele). */
  lista_registro: RegistroTabela[];
  lote: InfoLote;
  /** Filtros aplicados, já conferidos pelo servidor. */
  filtro: Filtro;
  /** Nomes dos registros escolhidos nos filtros "é um de", por ID. */
  rotuloPorId: Record<string, string>;
  lista_regra: RegraFormatacao[];
  /** O que avisa quem vê a entidade, e os nomes dos registros escolhidos nas condições. Só para o dono. */
  notificacao: { lista_regra: RegraNotificacao[]; nomePorId: Record<string, string> } | null;
  /** O que a pessoa ainda não viu aqui. */
  naoVista: LoteNotificacao;
  /** Registros a corrigir em cada formulário (`chaveLayout`); `null` = entidade grande demais para contar. */
  totalPendenciaPorLayout: Record<string, number> | null;
  /** Fluxos que passam pela entidade: que colunas vêm prontas de outra, e para onde os registros vão. */
  fluxo: FluxoEntidade;
  /** "Agora" no servidor, para os valores padrão de data coincidirem com o HTML inicial. */
  momento: string;
};

const ehTempo = (valor: unknown): valor is number => typeof valor === 'number' && valor >= 0 && valor < 60_000;

/** Valores de um novo registro: os padrões do formulário; o resto, vazio. */
function valorInicial(lista_coluna: ColunaTabela[], layout: LayoutPreenchimento | null, momento: string): EntradaPorChave {
  const padraoPorChave = new Map(layout?.lista_linha.flat().map((campo) => [campo.chave, campo.padrao]));

  return Object.fromEntries(lista_coluna.map((coluna) => [coluna.chave, padraoParaEntrada(coluna.tipo, padraoPorChave.get(coluna.chave) ?? null, momento)]));
}

const rotuloRelacionamento = (registro: RegistroTabela) =>
  Object.fromEntries(Object.entries(registro.relacionamentoPorChave).map(([chave, relacionado]) => [chave, relacionado.rotulo]));

/** Nome curto de um registro: o primeiro campo de texto preenchido, ou o número. */
function nomeRegistro(lista_coluna: ColunaTabela[], registro: RegistroTabela) {
  const coluna = lista_coluna.find((item) => item.tipo === 'texto' && registro.valorPorChave[item.chave]);

  return coluna ? String(registro.valorPorChave[coluna.chave]) : `Registro #${registro.id}`;
}

/**
 * Tela de dados da entidade: formulário de preenchimento, filtros e tabela. Cada pessoa escolhe como
 * cadastra e edita: pelo formulário (clicar numa linha a abre nele) ou direto na tabela, célula por
 * célula. Nos dois valem as mesmas permissões e regras.
 */
export function TelaRegistros({
  areaId,
  entidadeId,
  dono,
  podeEditar,
  lista_layout,
  layoutInicial,
  lista_avulso,
  modoInicial,
  lista_coluna,
  lista_registro,
  lote,
  filtro,
  rotuloPorId,
  lista_regra,
  notificacao,
  naoVista,
  totalPendenciaPorLayout,
  fluxo,
  momento,
}: Props) {
  const [modo, setModo] = useModo(modoInicial);
  // Sem permissão de edição não há layouts (só a tabela é exibida).
  const [layoutId, setLayoutId] = useState(
    () => lista_layout.find((layout) => layout.id === layoutInicial)?.id ?? (lista_layout[0] ? chaveLayout(lista_layout[0]) : null)
  );
  const [emEdicao, setEmEdicao] = useState<RegistroTabela | null>(null);
  /** Fluxo que criou o registro em edição: as colunas dele só mudam na entidade de origem. */
  const entrada = fluxo.lista_entrada.find((item) => item.id === emEdicao?.fluxo);
  const layout = lista_layout.find((item) => chaveLayout(item) === layoutId) ?? lista_layout[0] ?? null;
  const formularioAtual = layout && chaveLayout(layout);
  const [valorPorChave, setValorPorChave] = useState<EntradaPorChave>(() => valorInicial(lista_coluna, layout, momento));
  const [erroPorChave, setErroPorChave] = useState<Record<string, string>>({});
  /** Nome exibido do registro escolhido em cada campo de relacionamento, pela chave. */
  const [rotuloPorChave, setRotuloPorChave] = useState<Record<string, string>>({});
  const [salvando, startTransition] = useTransition();
  const [consultando, startConsulta] = useTransition();
  /** Onde o próximo filtro vai procurar, e o filtro aplicado só na tela, sobre os registros carregados. */
  const [escopo, setEscopo] = useState<EscopoFiltro>('banco');
  const [filtroTela, setFiltroTela] = useState<FiltroTela | null>(null);
  /**
   * Quanto a pessoa espera além do tempo do banco (rede e desenho da tela), medido na última busca
   * deste navegador. Entra na estimativa das próximas; antes da primeira medição, vale um tempo típico.
   */
  const [espera, setEspera] = usePreferencia('fluxora:espera-busca', 300, ehTempo);
  const inicioBusca = useRef<number | null>(null);
  const formularioRef = useRef<HTMLFormElement>(null);
  const telaRef = useRef<HTMLDivElement>(null);
  /** Levar o foco ao primeiro campo quando terminar de salvar. */
  const focarDepois = useRef(false);
  const edicao = useEdicaoTabela(lista_coluna, lista_registro, layout?.id ?? null);
  const { foiVista } = useNotificacao();
  const avisoPorRegistro = useMemo(() => reunirAviso(naoVista.lista_notificacao.filter((item) => !foiVista(item))), [naoVista.lista_notificacao, foiVista]);
  const router = useRouter();
  const caminho = usePathname();
  const parametro = useSearchParams();

  useEffect(() => {
    if (consultando || inicioBusca.current === null) return;

    setEspera(Math.max(0, performance.now() - inicioBusca.current - lote.ms));
    inicioBusca.current = null;
  }, [consultando, lote.ms, setEspera]);

  // Só depois de salvar: até lá os campos estão desabilitados e não recebem o foco.
  useEffect(() => {
    if (salvando || !focarDepois.current) return;

    focarDepois.current = false;
    telaRef.current?.querySelector<HTMLElement>('[data-campo]')?.focus();
  }, [salvando]);

  /**
   * Muda a consulta pela URL (o servidor aplica os filtros no banco). Mudar os filtros volta
   * ao primeiro lote e à trava de ~1 MB, e tira o filtro de tela: ele era sobre os registros antigos.
   */
  function consultar(mudanca: { filtro?: Filtro; lote?: number; tudo?: boolean }) {
    const parametroNovo = new URLSearchParams(parametro.toString());
    const definir = (nome: string, valor: string | null) => (valor === null ? parametroNovo.delete(nome) : parametroNovo.set(nome, valor));

    if (mudanca.filtro) {
      definir(PARAMETRO_FILTRO, mesmoFiltro(mudanca.filtro, filtroPadrao()) ? null : JSON.stringify(mudanca.filtro));
      definir('lote', null);
      definir('tudo', null);
      setFiltroTela(null);
    }
    if (mudanca.lote !== undefined) definir('lote', mudanca.lote > 1 ? String(mudanca.lote) : null);
    if (mudanca.tudo !== undefined) {
      definir('tudo', mudanca.tudo ? '1' : null);
      definir('lote', null);
    }

    const busca = parametroNovo.toString();

    // Só as buscas por filtro: "Carregar todos" traz muito mais dados e distorceria a medida.
    inicioBusca.current = mudanca.filtro && busca !== parametro.toString() ? performance.now() : null;

    startConsulta(() => router.push(busca ? `${caminho}?${busca}` : caminho, { scroll: false }));
  }

  const podePreencher = podeEditar && !!layout;
  const naTabela = podePreencher && modo === 'tabela';
  const mostrarFormulario = podePreencher && !naTabela;
  /** O total que veio do banco, com as correções e os erros que a edição na tabela já trouxe. */
  const totalPendencia = useMemo(() => {
    const total = formularioAtual ? totalPendenciaPorLayout?.[formularioAtual] : undefined;

    if (!formularioAtual || total === undefined || !edicao.alteradoPorId.size) return total;

    return lista_registro.reduce((soma, registro) => {
      const alterado = edicao.alteradoPorId.get(registro.id);

      return alterado ? soma + Number(formularioAtual in alterado.pendenciaPorLayout) - Number(formularioAtual in registro.pendenciaPorLayout) : soma;
    }, total);
  }, [formularioAtual, totalPendenciaPorLayout, edicao.alteradoPorId, lista_registro]);
  const podeTerPendencia = !!layout?.lista_linha.flat().some((campo) => campo.obrigatorio || campo.lista_regra.length);
  // Sem contagem (entidade grande), o botão aparece sempre que houver regra a conferir.
  const mostrarPendencia = podeEditar && (!!filtro.pendencias || (totalPendenciaPorLayout ? !!totalPendencia : podeTerPendencia));

  /** Problemas do registro no formulário, para já aparecerem nos campos ao abrir a edição. */
  const problemaRegistro = (registro: RegistroTabela, formulario: string | null) => (formulario && registro.pendenciaPorLayout[formulario]) || {};

  function trocarLayout(chave: string) {
    const novo = lista_layout.find((item) => chaveLayout(item) === chave);

    if (!novo) return;

    setLayoutId(chave);
    setErroPorChave(emEdicao ? problemaRegistro(emEdicao, chave) : {});

    // No cadastro, valores já digitados ficam; o que ainda estava no padrão assume o do novo formulário.
    if (!emEdicao) {
      const padraoAntigo = valorInicial(lista_coluna, layout, agora());
      const padraoNovo = valorInicial(lista_coluna, novo, agora());

      setValorPorChave((atual) =>
        Object.fromEntries(Object.entries(atual).map(([chave, valor]) => [chave, !valor || valor === padraoAntigo[chave] ? padraoNovo[chave] : valor]))
      );
    }

    // O filtro de pendências segue as regras do formulário escolhido.
    if (filtro.pendencias) consultar({ filtro: { ...filtro, pendencias: chave } });
  }

  // A tabela usa os rótulos e a ordem do formulário escolhido; campos fora dele vêm no fim, com o nome da entidade.
  const lista_coluna_tabela = useMemo(() => {
    // O layout padrão não traz as colunas calculadas: seguir a ordem dele as jogaria para o fim.
    if (!layout?.id) return lista_coluna;

    const lista_campo = layout.lista_linha.flat();
    const lista_chave = new Set(lista_campo.map((campo) => campo.chave));
    const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));

    return [
      ...lista_campo.flatMap((campo) => (colunaPorChave.has(campo.chave) ? [{ ...colunaPorChave.get(campo.chave)!, nome: campo.rotulo }] : [])),
      ...lista_coluna.filter((coluna) => !lista_chave.has(coluna.chave)),
    ];
  }, [layout, lista_coluna]);

  /** O que a tabela deixa alterar, com as regras de cada campo. */
  const campoPorChave = useMemo(
    () => new Map(layout ? listarCampoTabela(layout, lista_layout, lista_avulso).map((campo) => [campo.chave, campo]) : []),
    [layout, lista_layout, lista_avulso]
  );

  /** Por que uma célula só pode ser lida, ou `null`. */
  function bloqueio(registro: RegistroTabela, { chave, nome, calculado }: ColunaTabela) {
    if (calculado) return `"${nome}" é calculada: muda sozinha, conforme os outros valores.`;

    const origem = registro.fluxo ? fluxo.lista_entrada.find((item) => item.id === registro.fluxo) : undefined;

    if (origem?.lista_chave.includes(chave)) return `"${nome}" vem de ${origem.nome} e só muda lá.`;

    return campoPorChave.has(chave) ? null : `"${nome}" não está nos seus formulários: você pode ver, mas não alterar.`;
  }

  function trocarModo(novo: ModoPreenchimento) {
    if (novo === modo) return;

    if (emEdicao) {
      const salvo = valorRegistro(lista_coluna, emEdicao);

      if (
        lista_coluna.some(({ chave }) => valorPorChave[chave] !== salvo[chave]) &&
        !window.confirm('Descartar as alterações que você não salvou neste registro?')
      )
        return;

      cancelarEdicao();
    }

    setErroPorChave({});
    setModo(novo);
  }

  function editar(registro: RegistroTabela) {
    if (emEdicao?.id === registro.id) return cancelarEdicao();

    setEmEdicao(registro);
    setValorPorChave(valorRegistro(lista_coluna, registro));
    setRotuloPorChave(rotuloRelacionamento(registro));
    setErroPorChave(problemaRegistro(registro, formularioAtual));

    // Com o formulário acima da tabela, rola até ele para mostrar que entrou em edição.
    const formulario = formularioRef.current;

    if (formulario && formulario.getBoundingClientRect().top < 0) formulario.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cancelarEdicao() {
    setEmEdicao(null);
    setValorPorChave(valorInicial(lista_coluna, layout, agora()));
    setRotuloPorChave({});
    setErroPorChave({});
  }

  function alterarValor({ chave, tipo }: CampoPreenchimento, valor: string, rotulo = '') {
    setValorPorChave((atual) => ({ ...atual, [chave]: valor }));
    if (tipo === 'relacionamento') setRotuloPorChave((atual) => ({ ...atual, [chave]: rotulo }));
    if (erroPorChave[chave]) setErroPorChave(({ [chave]: _removido, ...restante }) => restante);
  }

  /** O registro mudou enquanto a pessoa editava: o que ela não tinha mexido assume o valor novo; o que digitou fica. */
  function atualizarEdicao(antigo: RegistroTabela, novo: RegistroTabela) {
    const valorAntigo = valorRegistro(lista_coluna, antigo);
    const valorNovo = valorRegistro(lista_coluna, novo);
    const mexeu = (chave: string) => valorPorChave[chave] !== valorAntigo[chave];

    setEmEdicao(novo);
    setValorPorChave((atual) => Object.fromEntries(Object.entries(atual).map(([chave, valor]) => [chave, mexeu(chave) ? valor : valorNovo[chave]])));
    setRotuloPorChave((atual) => ({ ...rotuloRelacionamento(novo), ...Object.fromEntries(Object.entries(atual).filter(([chave]) => mexeu(chave))) }));
  }

  function tratarResultado(resultado: ResultadoRegistro, sucesso: string) {
    if ('erro' in resultado) {
      toast.error(resultado.erro);
      setErroPorChave(resultado.erroPorChave ?? {});
      if (emEdicao && resultado.registro) atualizarEdicao(emEdicao, resultado.registro);
      return;
    }

    toast.success(sucesso);
    cancelarEdicao();
    // Pronto para o próximo cadastro, como numa planilha.
    focarDepois.current = true;
  }

  function salvar() {
    if (!layout || salvando) return;

    const lista_campo = naTabela
      ? [...campoPorChave.values()]
      : layout.lista_linha.flat().filter((campo) => !campo.calculado && !entrada?.lista_chave.includes(campo.chave));
    const valorFormulario = Object.fromEntries(lista_campo.map((campo) => [campo.chave, valorPorChave[campo.chave]]));
    const listarDia = listarDiaEdicao(valorFormulario, emEdicao && valorRegistro(lista_coluna, emEdicao), emEdicao?.lista_dia ?? []);
    const validacao = montarSchemaRegistro(lista_campo, listarDia).safeParse(valorFormulario);

    if (!validacao.success) {
      setErroPorChave(erroPorCampo(validacao.error));
      toast.error(validacao.error.issues[0]?.message ?? 'Confira os campos destacados.');
      // Numa tabela larga, a coluna com o erro pode estar fora da tela.
      if (naTabela) requestAnimationFrame(() => telaRef.current?.querySelector<HTMLElement>('[data-campo][aria-invalid]')?.focus());
      return;
    }

    const registro = emEdicao;

    startTransition(async () => {
      const comum = { Formulario_id: layout.id, valorPorChave: valorFormulario };
      const resultado = registro
        ? await editarRegistro({ ...comum, Registro_id: registro.id, vistoPorChave: registro.fluxo ? valorRegistro(lista_coluna, registro) : {} })
        : await criarRegistro({ ...comum, Entidade_id: entidadeId, naTabela });

      tratarResultado(resultado, registro ? 'Alterações salvas.' : 'Registro cadastrado.');
    });
  }

  function excluir() {
    const registro = emEdicao;

    if (!registro) return;

    const aviso = [
      registro.enviadoPara && `A linha dele em ${registro.enviadoPara} sai junto.`,
      entrada && `O registro continua em ${entrada.nome}, sem a linha dele aqui.`,
    ].filter(Boolean);

    if (!window.confirm([`Excluir "${nomeRegistro(lista_coluna, registro)}"?`, ...aviso].join(' '))) return;

    startTransition(async () => tratarResultado(await excluirRegistro(registro.id), 'Registro excluído.'));
  }

  const escolhaLayout = lista_layout.length > 1 && (
    <Select
      items={lista_layout.map((item) => ({ value: chaveLayout(item), label: item.nome }))}
      value={layoutId}
      onValueChange={(valor) => valor && trocarLayout(valor as string)}>
      <SelectTrigger size="sm" aria-label="Formulário usado" title={naTabela ? 'Formulário que define os nomes, a ordem e as regras das colunas' : undefined}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {lista_layout.map((item) => (
          <SelectItem key={chaveLayout(item)} value={chaveLayout(item)}>
            {item.nome}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div ref={telaRef} className="grid grid-cols-1 gap-6">
      {podePreencher && <EscolhaModo modo={modo} aoEscolher={trocarModo} />}

      {mostrarFormulario && (
        <form
          ref={formularioRef}
          onSubmit={(e) => {
            e.preventDefault();
            salvar();
          }}
          onKeyDown={(e) => e.key === 'Escape' && emEdicao && cancelarEdicao()}
          noValidate
          className={cn(
            'bg-card grid scroll-mt-4 gap-5 rounded-xl border p-4 transition-shadow md:p-5',
            emEdicao && 'border-primary/50 ring-primary/20 ring-4'
          )}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              {emEdicao ? (
                <h2 className="flex items-center gap-2 font-semibold">
                  <PencilIcon className="text-primary size-4 shrink-0" />
                  <span className="truncate">Editando: {nomeRegistro(lista_coluna, emEdicao)}</span>
                </h2>
              ) : (
                <h2 className="flex items-center gap-2 font-semibold">
                  <PlusIcon className="size-4 shrink-0" />
                  Novo registro
                </h2>
              )}
              {layout.descricao && <p className="text-muted-foreground text-sm">{layout.descricao}</p>}
              {entrada && (
                <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
                  <LockIcon className="size-3.5 shrink-0" />O que vem de {entrada.nome} só muda lá.
                </p>
              )}
            </div>

            <div className="flex items-center gap-1">
              {escolhaLayout}
              {dono && (
                <Link
                  href={
                    layout.id
                      ? `/dashboard/areas/${areaId}/formularios/${layout.id}/editar`
                      : `/dashboard/areas/${areaId}/formularios/novo?entidade=${entidadeId}`
                  }
                  className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                  title={layout.id ? 'Editar o layout deste formulário' : 'Criar um formulário com layout próprio para esta entidade'}>
                  <PencilRulerIcon />
                  {layout.id ? 'Editar layout' : 'Personalizar layout'}
                </Link>
              )}
            </div>
          </div>

          <div className="grid gap-3">
            {layout.lista_linha.map((linha, indice) => (
              // Mesma grade do construtor: o que se monta lá é o que aparece aqui.
              <div key={indice} className="grid grid-cols-1 gap-3 md:grid-cols-12">
                {linha.map((campo) =>
                  campo.calculado || (emEdicao && entrada?.lista_chave.includes(campo.chave)) ? (
                    <CampoTravado key={campo.campoId} campo={campo} registro={emEdicao} erro={erroPorChave[campo.chave]} />
                  ) : (
                    <CampoEntrada
                      key={campo.campoId}
                      campo={campo}
                      formulario={layout.id}
                      valor={valorPorChave[campo.chave] ?? ''}
                      erro={erroPorChave[campo.chave]}
                      rotulo={rotuloPorChave[campo.chave]}
                      desabilitado={salvando}
                      aoAlterar={(valor, rotulo) => alterarValor(campo, valor, rotulo)}
                    />
                  )
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <Button type="submit" disabled={salvando}>
              {salvando ? <LoaderCircle className="animate-spin" /> : emEdicao ? <PencilIcon /> : <PlusIcon />}
              {emEdicao ? 'Salvar alterações' : 'Cadastrar'}
            </Button>
            {emEdicao ? (
              <>
                <Button type="button" variant="outline" onClick={cancelarEdicao} disabled={salvando} title="Voltar a cadastrar (Esc)">
                  <XIcon />
                  Cancelar
                </Button>
                <Button type="button" variant="ghost" className="text-destructive ml-auto" onClick={excluir} disabled={salvando}>
                  <Trash2Icon />
                  Excluir
                </Button>
              </>
            ) : (
              <Button type="button" variant="ghost" onClick={cancelarEdicao} disabled={salvando}>
                Limpar
              </Button>
            )}
          </div>
        </form>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="font-semibold">Registros</h2>
            {naTabela && <SituacaoEdicao edicao={edicao} />}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {naTabela && escolhaLayout}
            {mostrarPendencia && formularioAtual && (
              <Button
                type="button"
                variant={filtro.pendencias ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={!!filtro.pendencias}
                disabled={consultando}
                onClick={() => consultar({ filtro: filtro.pendencias ? filtroPadrao() : filtroPendencia(formularioAtual) })}
                title={
                  filtro.pendencias
                    ? 'Voltar a ver os registros deste mês'
                    : `Ver só os registros, de qualquer período, em desacordo com as regras de "${layout?.nome}"`
                }>
                <TriangleAlertIcon className="text-amber-600 dark:text-amber-400" />
                {totalPendencia ? `Precisam de alteração (${totalPendencia.toLocaleString('pt-BR')})` : 'Precisam de alteração'}
                {filtro.pendencias && <XIcon />}
              </Button>
            )}
            {notificacao && (
              <RegrasEntidade areaId={areaId} entidadeId={entidadeId} lista_coluna={lista_coluna} lista_entrada={fluxo.lista_entrada} {...notificacao} />
            )}
            {dono && <FormatacaoColunas entidadeId={entidadeId} lista_coluna={lista_coluna} lista_regra={lista_regra} />}
          </div>
        </div>

        <FaixaNotificacao
          entidadeId={entidadeId}
          lista_notificacao={naoVista.lista_notificacao}
          mais={naoVista.proxima !== null}
          filtro={filtro}
          ocupado={consultando}
          aoFiltrar={(novo) => consultar({ filtro: novo })}
          aoAtualizar={edicao.atualizar}
        />

        <FiltrosRegistros
          key={JSON.stringify(filtro)}
          entidadeId={entidadeId}
          lista_coluna={lista_coluna}
          aplicado={filtro}
          rotuloPorId={rotuloPorId}
          aplicando={consultando}
          lista_registro={lista_registro}
          lote={lote}
          espera={espera}
          escopo={escopo}
          aoMudarEscopo={setEscopo}
          filtroTela={filtroTela}
          aoFiltrarTela={setFiltroTela}
          aoAplicar={(novo) => consultar({ filtro: novo })}
        />

        <AvisoLote lote={lote} totalCarregado={lista_registro.length} consultando={consultando} aoConsultar={consultar} />

        {(lista_registro.length > 0 || naTabela) && (
          <TabelaRegistros
            // Nova consulta (filtros ou lote) volta à primeira página.
            key={`${JSON.stringify(filtro)}|${lote.lote}|${lote.tudo}`}
            entidadeId={entidadeId}
            lista_coluna={lista_coluna_tabela}
            lista_registro={lista_registro}
            lista_regra={lista_regra}
            avisoPorRegistro={avisoPorRegistro}
            formulario={formularioAtual}
            selecionado={emEdicao?.id ?? null}
            aoSelecionar={mostrarFormulario ? editar : undefined}
            carregando={consultando}
            filtro={filtro}
            filtroTela={filtroTela}
            totalFiltrado={lote.total}
            podeEditar={podeEditar}
            lista_saida={fluxo.lista_saida}
            aoExcluirEmMassa={() => emEdicao && cancelarEdicao()}
            edicao={edicao}
            naTabela={
              naTabela
                ? { campoPorChave, bloqueio, cadastro: { valorPorChave, rotuloPorChave, erroPorChave, salvando, aoAlterar: alterarValor, aoCadastrar: salvar } }
                : null
            }
          />
        )}
        {!lista_registro.length && (
          <div className="text-muted-foreground flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center text-sm">
            {filtro.pendencias ? (
              <>
                <p className="text-foreground font-medium">
                  Nenhum registro precisa de alteração{(filtro.periodo || filtro.condicoes.length > 0) && ' com estes filtros'}
                </p>
                <Button variant="outline" size="sm" onClick={() => consultar({ filtro: filtroPadrao() })} disabled={consultando}>
                  Voltar aos registros
                </Button>
              </>
            ) : lote.totalEntidade ? (
              <>
                <p className="text-foreground font-medium">Nenhum registro encontrado com estes filtros</p>
                {filtro.periodo && (
                  <Button variant="outline" size="sm" onClick={() => consultar({ filtro: { ...filtro, periodo: null } })} disabled={consultando}>
                    Ver todo o período
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-foreground font-medium">Nenhum registro ainda</p>
                <p>
                  {naTabela
                    ? 'Preencha a primeira linha da tabela e aperte Enter para cadastrar.'
                    : mostrarFormulario
                      ? 'Preencha o formulário para cadastrar o primeiro.'
                      : 'Os registros cadastrados aparecerão aqui.'}
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const LISTA_ESCOLHA_MODO = [
  { modo: 'formulario', rotulo: 'Pelo formulário', Icone: RectangleEllipsisIcon },
  { modo: 'tabela', rotulo: 'Direto na tabela', Icone: Table2Icon },
] as const;

function EscolhaModo({ modo: atual, aoEscolher }: { modo: ModoPreenchimento; aoEscolher: (modo: ModoPreenchimento) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span id="escolha-modo" className="text-muted-foreground">
        Cadastrar e editar
      </span>
      <div role="group" aria-labelledby="escolha-modo" className="bg-muted flex gap-0.5 rounded-lg p-0.5">
        {LISTA_ESCOLHA_MODO.map(({ modo, rotulo, Icone }) => (
          <Button
            key={modo}
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={modo === atual}
            onClick={() => aoEscolher(modo)}
            className={cn(modo === atual ? 'bg-background hover:bg-background dark:hover:bg-background shadow-sm' : 'text-muted-foreground')}>
            <Icone />
            {rotulo}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** O que aconteceu com as alterações feitas na tabela: elas são salvas sozinhas, sem um botão que confirme. */
function SituacaoEdicao({ edicao: { alteradoPorId, rascunhoPorCelula, atualizar } }: { edicao: EdicaoTabela }) {
  const lista_rascunho = [...rascunhoPorCelula.values()];
  const totalErro = lista_rascunho.filter((rascunho) => rascunho.erro).length;
  const texto = totalErro
    ? `${totalErro} ${totalErro === 1 ? 'célula não foi salva' : 'células não foram salvas'}`
    : lista_rascunho.length
      ? 'Salvando...'
      : alteradoPorId.size
        ? 'Tudo salvo'
        : 'Cada alteração é salva na hora';

  return (
    <div className="flex items-center gap-1 text-sm">
      <span role="status" className={totalErro ? 'text-destructive' : 'text-muted-foreground'}>
        {texto}
      </span>
      {alteradoPorId.size > 0 && (
        <Button type="button" variant="ghost" size="sm" onClick={atualizar} title="Reaplicar os filtros e a ordem com os valores novos">
          <RefreshCwIcon />
          Atualizar tabela
        </Button>
      )}
    </div>
  );
}

/** Campo que aqui só é lido: vem de outra entidade por um fluxo, e acompanha a origem, ou é calculado. */
function CampoTravado({
  campo,
  registro,
  erro,
}: {
  campo: CampoPreenchimento;
  /** `null` = ainda não foi cadastrado. */ registro: RegistroTabela | null;
  erro?: string;
}) {
  const id = `campo-${campo.campoId}`;
  const Icone = campo.calculado ? CalculatorIcon : LockIcon;

  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', CLASSE_LARGURA[campo.largura])} role="group" aria-labelledby={id}>
      <span id={id} className="text-sm leading-snug font-medium wrap-break-word">
        {campo.rotulo}
      </span>
      <div
        className={cn(
          'bg-muted/60 flex min-h-8 items-center gap-2 rounded-lg border border-dashed px-2.5 py-1 text-sm',
          erro && 'border-destructive bg-destructive/5'
        )}>
        <Icone className="text-muted-foreground size-3.5 shrink-0" aria-label={campo.calculado ? 'Calculado' : 'Só leitura'} />
        {registro ? (
          <span className="min-w-0 wrap-break-word whitespace-pre-wrap">
            {formatarCelula(campo.tipo === 'relacionamento' ? 'texto' : campo.tipo, valorCelula({ ...campo, nome: campo.rotulo }, registro), campo.formato)}
          </span>
        ) : (
          <span className="text-muted-foreground">Calculado ao cadastrar</span>
        )}
      </div>
      {(erro || campo.descricao) && (
        <p className={cn('text-xs wrap-break-word', erro ? 'text-destructive' : 'text-muted-foreground')}>{erro || campo.descricao}</p>
      )}
    </div>
  );
}

function CampoEntrada({
  campo,
  formulario,
  valor,
  erro,
  rotulo,
  desabilitado,
  aoAlterar,
}: {
  campo: CampoPreenchimento;
  /** ID do formulário em preenchimento (`null` = layout padrão). */
  formulario: string | null;
  valor: string;
  erro?: string;
  /** Nome do registro escolhido (campos de relacionamento). */
  rotulo?: string;
  desabilitado: boolean;
  aoAlterar: (valor: string, rotulo?: string) => void;
}) {
  const id = `campo-${campo.campoId}`;
  const idAjuda = `${id}-ajuda`;

  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', CLASSE_LARGURA[campo.largura])}>
      <Label htmlFor={id} className="leading-snug wrap-break-word">
        <span>
          {campo.rotulo}
          {campo.obrigatorio && <span className="text-destructive"> *</span>}
        </span>
      </Label>
      <EntradaCampo
        campo={campo}
        formulario={formulario}
        valor={valor}
        rotulo={rotulo}
        aoAlterar={aoAlterar}
        id={id}
        data-campo
        disabled={desabilitado}
        aria-invalid={!!erro || undefined}
        aria-describedby={erro || campo.descricao ? idAjuda : undefined}
      />
      {(erro || campo.descricao) && (
        <p id={idAjuda} className={cn('text-xs wrap-break-word', erro ? 'text-destructive' : 'text-muted-foreground')}>
          {erro || campo.descricao}
        </p>
      )}
    </div>
  );
}

/**
 * Aviso quando os registros filtrados passam da trava de ~1 MB por carga: navegar entre os
 * lotes (paginação no banco) ou carregar tudo de uma vez.
 */
function AvisoLote({
  lote,
  totalCarregado,
  consultando,
  aoConsultar,
}: {
  lote: InfoLote;
  totalCarregado: number;
  consultando: boolean;
  aoConsultar: (mudanca: { lote?: number; tudo?: boolean }) => void;
}) {
  const tamanho = (bytes: number) =>
    `${(bytes / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: bytes < 1e7 ? 1 : 0 })} MB`;

  if (lote.tudo && lote.bytes > 1_000_000)
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        <DatabaseIcon className="size-4 shrink-0" />
        <span>
          Todos os {lote.total.toLocaleString('pt-BR')} registros carregados (≈ {tamanho(lote.bytes)}).
        </span>
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => aoConsultar({ tudo: false })} disabled={consultando}>
          Voltar ao limite de 1 MB
        </Button>
      </div>
    );

  if (lote.totalLote <= 1) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <DatabaseIcon className="text-muted-foreground size-4 shrink-0" />
      <span>
        Lote {lote.lote} de {lote.totalLote}: {totalCarregado.toLocaleString('pt-BR')} de {lote.total.toLocaleString('pt-BR')} registros (até ~1 MB por carga,
        os mais recentes primeiro).
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <Button variant="outline" size="sm" onClick={() => aoConsultar({ lote: lote.lote - 1 })} disabled={consultando || lote.lote <= 1}>
          <ChevronLeftIcon />
          Mais recentes
        </Button>
        <Button variant="outline" size="sm" onClick={() => aoConsultar({ lote: lote.lote + 1 })} disabled={consultando || lote.lote >= lote.totalLote}>
          Mais antigos
          <ChevronRightIcon />
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={consultando}
          onClick={() =>
            window.confirm(
              `Carregar todos os ${lote.total.toLocaleString('pt-BR')} registros (≈ ${tamanho(lote.bytes)})? Pode demorar e deixar a tela mais lenta.`
            ) && aoConsultar({ tudo: true })
          }>
          Carregar todos (≈ {tamanho(lote.bytes)})
        </Button>
      </div>
    </div>
  );
}
