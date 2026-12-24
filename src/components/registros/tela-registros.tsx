'use client';

import { criarRegistro, editarRegistro, excluirRegistro, type ResultadoRegistro } from '@/app/actions/registros';
import { EntradaNumero } from '@/components/registros/entrada-numero';
import { FiltrosRegistros } from '@/components/registros/filtros-registros';
import { FormatacaoColunas } from '@/components/registros/formatacao-colunas';
import { PesquisaRegistros } from '@/components/registros/pesquisa-registros';
import { TabelaRegistros } from '@/components/registros/tabela-registros';
import {
  chaveLayout,
  type CampoPreenchimento,
  type ColunaTabela,
  type InfoLote,
  type LayoutPreenchimento,
  type RegistroTabela,
} from '@/components/registros/tipos';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { agora } from '@/lib/datas';
import { ehNumerico } from '@/lib/schemas/entidades';
import { filtrosDePendencias, filtrosPadrao, mesmosFiltros, PARAMETRO_FILTROS, type Filtros } from '@/lib/schemas/filtros';
import type { RegraFormatacao } from '@/lib/schemas/formatacao';
import { CLASSES_LARGURA } from '@/lib/schemas/formularios';
import { diasDaEdicao, errosPorCampo, montarSchemaRegistro, valorParaEntrada, type ValorEntrada, type ValoresEntrada } from '@/lib/schemas/registros';
import { padraoParaEntrada } from '@/lib/schemas/regras';
import { cn } from '@/lib/utils_shadcn';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DatabaseIcon,
  LoaderCircle,
  PencilIcon,
  PencilRulerIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import { toast } from 'sonner';

type Props = {
  areaId: string;
  entidadeId: string;
  dono: boolean;
  podeEditar: boolean;
  layouts: LayoutPreenchimento[];
  layoutInicial: string | null;
  /** Campos visíveis da entidade, na ordem definida pelo dono. */
  colunas: ColunaTabela[];
  /** Lote carregado do banco (a tabela pagina dentro dele). */
  registros: RegistroTabela[];
  lote: InfoLote;
  /** Filtros aplicados, já conferidos pelo servidor. */
  filtros: Filtros;
  /** Nomes dos registros escolhidos nos filtros "é um de", por ID. */
  rotulosFiltro: Record<string, string>;
  regras: RegraFormatacao[];
  /** Registros a corrigir em cada formulário (`chaveLayout`); `null` = entidade grande demais para contar. */
  totaisPendencias: Record<string, number> | null;
  /** "Agora" no servidor, para os valores padrão de data coincidirem com o HTML inicial. */
  momento: string;
};

/** Valores de um novo registro: os padrões do formulário; o resto, vazio. */
function valoresIniciais(colunas: ColunaTabela[], layout: LayoutPreenchimento | null, momento: string): ValoresEntrada {
  const padroes = new Map(layout?.linhas.flat().map((campo) => [campo.chave, campo.padrao]));

  return Object.fromEntries(colunas.map((coluna) => [coluna.chave, padraoParaEntrada(coluna.tipo, padroes.get(coluna.chave) ?? null, momento)]));
}

function valoresDoRegistro(colunas: ColunaTabela[], registro: RegistroTabela): ValoresEntrada {
  return Object.fromEntries(
    colunas.map((coluna) => [
      coluna.chave,
      coluna.tipo === 'relacionamento' ? (registro.relacionamentos[coluna.chave]?.id ?? '') : valorParaEntrada(coluna.tipo, registro.valores[coluna.chave]),
    ])
  );
}

/** Nome curto de um registro: o primeiro campo de texto preenchido, ou o número. */
function nomeDoRegistro(colunas: ColunaTabela[], registro: RegistroTabela) {
  const coluna = colunas.find((item) => item.tipo === 'texto' && registro.valores[item.chave]);

  return coluna ? String(registro.valores[coluna.chave]) : `Registro #${registro.id}`;
}

/**
 * Tela de dados da entidade: formulário de preenchimento, filtros e tabela.
 * Clicar numa linha da tabela coloca o formulário em modo de edição daquele registro.
 */
export function TelaRegistros({
  areaId,
  entidadeId,
  dono,
  podeEditar,
  layouts,
  layoutInicial,
  colunas,
  registros,
  lote,
  filtros,
  rotulosFiltro,
  regras,
  totaisPendencias,
  momento,
}: Props) {
  // Sem permissão de edição não há layouts (só a tabela é exibida).
  const [layoutId, setLayoutId] = useState(() => layouts.find((layout) => layout.id === layoutInicial)?.id ?? (layouts[0] ? chaveLayout(layouts[0]) : null));
  const [emEdicao, setEmEdicao] = useState<RegistroTabela | null>(null);
  const layout = layouts.find((item) => chaveLayout(item) === layoutId) ?? layouts[0] ?? null;
  const formularioAtual = layout && chaveLayout(layout);
  const [valores, setValores] = useState<ValoresEntrada>(() => valoresIniciais(colunas, layout, momento));
  const [erros, setErros] = useState<Record<string, string>>({});
  /** Nome exibido do registro escolhido em cada campo de relacionamento, pela chave. */
  const [rotulos, setRotulos] = useState<Record<string, string>>({});
  const [salvando, startTransition] = useTransition();
  const [consultando, startConsulta] = useTransition();
  const formularioRef = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const caminho = usePathname();
  const parametros = useSearchParams();

  /**
   * Muda a consulta pela URL (o servidor aplica os filtros no banco). Mudar os filtros volta
   * ao primeiro lote e à trava de ~1 MB.
   */
  function consultar(mudanca: { filtros?: Filtros; lote?: number; tudo?: boolean }) {
    const novos = new URLSearchParams(parametros.toString());
    const definir = (nome: string, valor: string | null) => (valor === null ? novos.delete(nome) : novos.set(nome, valor));

    if (mudanca.filtros) {
      definir(PARAMETRO_FILTROS, mesmosFiltros(mudanca.filtros, filtrosPadrao()) ? null : JSON.stringify(mudanca.filtros));
      definir('lote', null);
      definir('tudo', null);
    }
    if (mudanca.lote !== undefined) definir('lote', mudanca.lote > 1 ? String(mudanca.lote) : null);
    if (mudanca.tudo !== undefined) {
      definir('tudo', mudanca.tudo ? '1' : null);
      definir('lote', null);
    }

    const busca = novos.toString();

    startConsulta(() => router.push(busca ? `${caminho}?${busca}` : caminho, { scroll: false }));
  }

  const mostrarFormulario = podeEditar && !!layout;
  const totalPendencias = formularioAtual ? totaisPendencias?.[formularioAtual] : undefined;
  const podeTerPendencias = !!layout?.linhas.flat().some((campo) => campo.obrigatorio || campo.regras.length);
  // Sem contagem (entidade grande), o botão aparece sempre que houver regra a conferir.
  const mostrarPendencias = podeEditar && (!!filtros.pendencias || (totaisPendencias ? !!totalPendencias : podeTerPendencias));

  /** Problemas do registro no formulário, para já aparecerem nos campos ao abrir a edição. */
  const problemasDe = (registro: RegistroTabela, formulario: string | null) => (formulario && registro.pendencias[formulario]) || {};

  function trocarLayout(chave: string) {
    const novo = layouts.find((item) => chaveLayout(item) === chave);

    if (!novo) return;

    setLayoutId(chave);
    setErros(emEdicao ? problemasDe(emEdicao, chave) : {});

    // No cadastro, valores já digitados ficam; o que ainda estava no padrão assume o do novo formulário.
    if (!emEdicao) {
      const antigos = valoresIniciais(colunas, layout, agora());
      const novos = valoresIniciais(colunas, novo, agora());

      setValores((atuais) =>
        Object.fromEntries(Object.entries(atuais).map(([chave, valor]) => [chave, !valor || valor === antigos[chave] ? novos[chave] : valor]))
      );
    }

    // O filtro de pendências segue as regras do formulário escolhido.
    if (filtros.pendencias) consultar({ filtros: { ...filtros, pendencias: chave } });
  }

  // A tabela usa os rótulos e a ordem do formulário escolhido; campos fora dele vêm no fim, com o nome da entidade.
  const colunasDaTabela = useMemo(() => {
    if (!layout) return colunas;

    const doFormulario = layout.linhas.flat();
    const chavesDoFormulario = new Set(doFormulario.map((campo) => campo.chave));
    const colunaPorChave = new Map(colunas.map((coluna) => [coluna.chave, coluna]));

    return [
      ...doFormulario.flatMap((campo) => (colunaPorChave.has(campo.chave) ? [{ ...colunaPorChave.get(campo.chave)!, nome: campo.rotulo }] : [])),
      ...colunas.filter((coluna) => !chavesDoFormulario.has(coluna.chave)),
    ];
  }, [layout, colunas]);

  function focarPrimeiroCampo() {
    formularioRef.current?.querySelector<HTMLElement>('[data-campo]')?.focus();
  }

  function editar(registro: RegistroTabela) {
    if (emEdicao?.id === registro.id) return cancelarEdicao();

    setEmEdicao(registro);
    setValores(valoresDoRegistro(colunas, registro));
    setRotulos(Object.fromEntries(Object.entries(registro.relacionamentos).map(([chave, relacionado]) => [chave, relacionado.rotulo])));
    setErros(problemasDe(registro, formularioAtual));

    // Com o formulário acima da tabela, rola até ele para mostrar que entrou em edição.
    const formulario = formularioRef.current;

    if (formulario && formulario.getBoundingClientRect().top < 0) formulario.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function cancelarEdicao() {
    setEmEdicao(null);
    setValores(valoresIniciais(colunas, layout, agora()));
    setRotulos({});
    setErros({});
  }

  function alterarValor(chave: string, valor: ValorEntrada) {
    setValores((atuais) => ({ ...atuais, [chave]: valor }));
    if (erros[chave]) setErros(({ [chave]: _removido, ...outros }) => outros);
  }

  function tratarResultado(resultado: ResultadoRegistro, sucesso: string) {
    if ('erro' in resultado) {
      toast.error(resultado.erro);
      setErros(resultado.errosCampos ?? {});
      return;
    }

    toast.success(sucesso);
    cancelarEdicao();
    // Pronto para o próximo cadastro, como numa planilha.
    requestAnimationFrame(focarPrimeiroCampo);
  }

  function salvar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();

    if (!layout) return;

    const campos = layout.linhas.flat();
    const doFormulario = Object.fromEntries(campos.map((campo) => [campo.chave, valores[campo.chave]]));
    const dias = diasDaEdicao(doFormulario, emEdicao && valoresDoRegistro(colunas, emEdicao), emEdicao?.dias ?? []);
    const validacao = montarSchemaRegistro(campos, dias).safeParse(doFormulario);

    if (!validacao.success) {
      setErros(errosPorCampo(validacao.error));
      toast.error(validacao.error.issues[0]?.message ?? 'Confira os campos destacados.');
      return;
    }

    const registro = emEdicao;

    startTransition(async () => {
      const comum = { Formulario_id: layout.id, valores: doFormulario };
      const resultado = registro ? await editarRegistro({ ...comum, Registro_id: registro.id }) : await criarRegistro({ ...comum, Entidade_id: entidadeId });

      tratarResultado(resultado, registro ? 'Alterações salvas.' : 'Registro cadastrado.');
    });
  }

  function excluir() {
    const registro = emEdicao;

    if (!registro || !window.confirm(`Excluir "${nomeDoRegistro(colunas, registro)}"?`)) return;

    startTransition(async () => tratarResultado(await excluirRegistro(registro.id), 'Registro excluído.'));
  }

  return (
    <div className="grid gap-6">
      {mostrarFormulario && (
        <form
          ref={formularioRef}
          onSubmit={salvar}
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
                  <span className="truncate">Editando: {nomeDoRegistro(colunas, emEdicao)}</span>
                </h2>
              ) : (
                <h2 className="flex items-center gap-2 font-semibold">
                  <PlusIcon className="size-4 shrink-0" />
                  Novo registro
                </h2>
              )}
              {layout.descricao && <p className="text-muted-foreground text-sm">{layout.descricao}</p>}
            </div>

            <div className="flex items-center gap-1">
              {layouts.length > 1 && (
                <Select
                  items={layouts.map((item) => ({ value: chaveLayout(item), label: item.nome }))}
                  value={layoutId}
                  onValueChange={(valor) => valor && trocarLayout(valor as string)}>
                  <SelectTrigger size="sm" aria-label="Formulário usado">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {layouts.map((item) => (
                      <SelectItem key={chaveLayout(item)} value={chaveLayout(item)}>
                        {item.nome}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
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
            {layout.linhas.map((linha, indice) => (
              // Mesma grade do construtor: o que se monta lá é o que aparece aqui.
              <div key={indice} className="grid grid-cols-1 gap-3 md:grid-cols-12">
                {linha.map((campo) => (
                  <CampoEntrada
                    key={campo.campoId}
                    campo={campo}
                    formulario={layout.id}
                    valor={valores[campo.chave] ?? (campo.tipo === 'booleano' ? false : '')}
                    erro={erros[campo.chave]}
                    rotulo={rotulos[campo.chave]}
                    desabilitado={salvando}
                    aoAlterar={(valor, rotulo) => {
                      alterarValor(campo.chave, valor);
                      if (campo.tipo === 'relacionamento') setRotulos((atuais) => ({ ...atuais, [campo.chave]: rotulo ?? '' }));
                    }}
                  />
                ))}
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

      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Registros</h2>
          <div className="flex flex-wrap items-center gap-2">
            {mostrarPendencias && formularioAtual && (
              <Button
                type="button"
                variant={filtros.pendencias ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={!!filtros.pendencias}
                disabled={consultando}
                onClick={() => consultar({ filtros: filtros.pendencias ? filtrosPadrao() : filtrosDePendencias(formularioAtual) })}
                title={
                  filtros.pendencias
                    ? 'Voltar a ver os registros deste mês'
                    : `Ver só os registros, de qualquer período, em desacordo com as regras de "${layout?.nome}"`
                }>
                <TriangleAlertIcon className="text-amber-600 dark:text-amber-400" />
                {totalPendencias ? `Precisam de alteração (${totalPendencias.toLocaleString('pt-BR')})` : 'Precisam de alteração'}
                {filtros.pendencias && <XIcon />}
              </Button>
            )}
            {dono && <FormatacaoColunas entidadeId={entidadeId} colunas={colunas} regras={regras} />}
          </div>
        </div>

        <FiltrosRegistros
          key={JSON.stringify(filtros)}
          colunas={colunas}
          aplicados={filtros}
          rotulos={rotulosFiltro}
          aplicando={consultando}
          aoAplicar={(novos) => consultar({ filtros: novos })}
        />

        <AvisoLote lote={lote} carregados={registros.length} consultando={consultando} aoConsultar={consultar} />

        {registros.length ? (
          <TabelaRegistros
            // Nova consulta (filtros ou lote) volta à primeira página.
            key={`${JSON.stringify(filtros)}|${lote.lote}|${lote.tudo}`}
            entidadeId={entidadeId}
            colunas={colunasDaTabela}
            registros={registros}
            regras={regras}
            formulario={formularioAtual}
            selecionado={emEdicao?.id ?? null}
            aoSelecionar={mostrarFormulario ? editar : undefined}
            carregando={consultando}
            filtros={filtros}
            totalFiltrado={lote.total}
            podeExcluir={podeEditar}
            aoExcluirEmMassa={cancelarEdicao}
          />
        ) : (
          <div className="text-muted-foreground flex min-h-40 flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-8 text-center text-sm">
            {filtros.pendencias ? (
              <>
                <p className="text-foreground font-medium">
                  Nenhum registro precisa de alteração{(filtros.periodo || filtros.condicoes.length > 0) && ' com estes filtros'}
                </p>
                <Button variant="outline" size="sm" onClick={() => consultar({ filtros: filtrosPadrao() })} disabled={consultando}>
                  Voltar aos registros
                </Button>
              </>
            ) : lote.totalEntidade ? (
              <>
                <p className="text-foreground font-medium">Nenhum registro encontrado com estes filtros</p>
                {filtros.periodo && (
                  <Button variant="outline" size="sm" onClick={() => consultar({ filtros: { ...filtros, periodo: null } })} disabled={consultando}>
                    Ver todo o período
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-foreground font-medium">Nenhum registro ainda</p>
                <p>{mostrarFormulario ? 'Preencha o formulário para cadastrar o primeiro.' : 'Os registros cadastrados aparecerão aqui.'}</p>
              </>
            )}
          </div>
        )}
      </div>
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
  valor: ValorEntrada;
  erro?: string;
  /** Nome do registro escolhido (campos de relacionamento). */
  rotulo?: string;
  desabilitado: boolean;
  aoAlterar: (valor: ValorEntrada, rotulo?: string) => void;
}) {
  const [pesquisando, setPesquisando] = useState(false);
  const id = `campo-${campo.campoId}`;
  const idAjuda = `${id}-ajuda`;
  const comum = {
    id,
    'data-campo': true,
    disabled: desabilitado,
    'aria-invalid': !!erro || undefined,
    'aria-describedby': erro || campo.descricao ? idAjuda : undefined,
  };

  function entrada() {
    if (ehNumerico(campo.tipo))
      return (
        <EntradaNumero
          {...comum}
          tipo={campo.tipo}
          formato={campo.formato}
          value={valor as string}
          onChange={(e) => aoAlterar(e.target.value)}
          placeholder={campo.placeholder}
        />
      );

    switch (campo.tipo) {
      case 'texto_longo':
        return <Textarea {...comum} value={valor as string} onChange={(e) => aoAlterar(e.target.value)} placeholder={campo.placeholder} className="min-h-20" />;
      case 'data':
        return <Input {...comum} type="date" value={valor as string} onChange={(e) => aoAlterar(e.target.value)} />;
      case 'data_hora':
        return <Input {...comum} type="datetime-local" value={valor as string} onChange={(e) => aoAlterar(e.target.value)} />;
      case 'booleano':
        return (
          <label className="flex min-h-8 items-center gap-2 text-sm">
            <Checkbox {...comum} checked={valor === true} onCheckedChange={(marcado) => aoAlterar(marcado)} />
            <span className="min-w-0 wrap-break-word">{campo.placeholder || 'Sim'}</span>
          </label>
        );
      case 'relacionamento':
        // Janela de pesquisa (paginada no banco) em vez de lista: funciona com qualquer quantidade de registros.
        return (
          <div className="flex min-w-0 gap-1">
            <Button
              {...comum}
              type="button"
              variant="outline"
              onClick={() => setPesquisando(true)}
              className="min-w-0 flex-1 justify-start font-normal"
              aria-haspopup="dialog">
              <SearchIcon className="text-muted-foreground" />
              <span className={cn('truncate', !valor && 'text-muted-foreground')}>
                {valor ? rotulo || `Registro #${valor}` : campo.placeholder || `Escolher ${campo.destinoNome ?? 'registro'}...`}
              </span>
            </Button>
            {valor && !campo.obrigatorio && (
              <Button type="button" variant="ghost" size="icon" onClick={() => aoAlterar('')} disabled={desabilitado} aria-label={`Limpar ${campo.rotulo}`}>
                <XIcon />
              </Button>
            )}
            <PesquisaRegistros
              aberto={pesquisando}
              aoFechar={() => setPesquisando(false)}
              chave={campo.chave}
              formulario={formulario}
              titulo={`Escolher ${campo.destinoNome ?? 'registro'}`}
              aoEscolher={([escolhido]) => escolhido && aoAlterar(escolhido.id, escolhido.rotulo)}
            />
          </div>
        );
      default:
        return (
          <Input {...comum} type="text" value={valor as string} onChange={(e) => aoAlterar(e.target.value)} placeholder={campo.placeholder} maxLength={255} />
        );
    }
  }

  return (
    <div className={cn('grid min-w-0 content-start gap-1.5', CLASSES_LARGURA[campo.largura])}>
      <Label htmlFor={id} className="leading-snug wrap-break-word">
        <span>
          {campo.rotulo}
          {campo.obrigatorio && <span className="text-destructive"> *</span>}
        </span>
      </Label>
      {entrada()}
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
  carregados,
  consultando,
  aoConsultar,
}: {
  lote: InfoLote;
  carregados: number;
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

  if (lote.totalLotes <= 1) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <DatabaseIcon className="text-muted-foreground size-4 shrink-0" />
      <span>
        Lote {lote.lote} de {lote.totalLotes}: {carregados.toLocaleString('pt-BR')} de {lote.total.toLocaleString('pt-BR')} registros (até ~1 MB por carga, os
        mais recentes primeiro).
      </span>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <Button variant="outline" size="sm" onClick={() => aoConsultar({ lote: lote.lote - 1 })} disabled={consultando || lote.lote <= 1}>
          <ChevronLeftIcon />
          Mais recentes
        </Button>
        <Button variant="outline" size="sm" onClick={() => aoConsultar({ lote: lote.lote + 1 })} disabled={consultando || lote.lote >= lote.totalLotes}>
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
