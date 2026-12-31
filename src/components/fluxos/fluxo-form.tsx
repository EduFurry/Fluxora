'use client';

import { salvarFluxo } from '@/app/actions/fluxos';
import { EntradaFixa } from '@/components/formularios/entrada-fixa';
import { editarRegra, EditorRegra, lerRegraEditada, novaRegra } from '@/components/notificacoes/editor-regra';
import { Escolha } from '@/components/registros/escolha';
import { EscolherColuna } from '@/components/registros/escolher-coluna';
import { LinhaCondicao } from '@/components/registros/linha-condicao';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { normalizarNome, ROTULO_TIPO_CAMPO } from '@/lib/schemas/entidades';
import { condicaoCompleta, type CondicaoFiltro, OPERADOR_FILTRO_POR_TIPO } from '@/lib/schemas/filtros';
import {
  aceitaColuna,
  aceitaValorFixo,
  type ColunaFluxo,
  type ConfiguracaoFluxo,
  type Gatilho,
  impedimentoPar,
  LISTA_GATILHO,
  MAXIMO_MUDANCA,
  NOME_COLUNA_ORIGEM,
  nomearNovo,
  type ParFluxo,
  ROTULO_GATILHO,
} from '@/lib/schemas/fluxos';
import { LISTA_AVISO_PADRAO, MAXIMO_REGRA_NOTIFICACAO, type RegraNotificacao } from '@/lib/schemas/notificacoes';
import { padraoParaTela } from '@/lib/schemas/regras';
import { cn } from '@/lib/utils_shadcn';
import { ArrowRightIcon, EyeIcon, HandIcon, ListChecksIcon, LoaderCircle, PlusIcon, Trash2Icon, XIcon, ZapIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

export type EntidadeFluxo = { id: string; nome: string; area: string; totalRegistro: number; totalFormulario: number; lista_coluna: ColunaFluxo[] };

/** Fluxo já salvo, para abrir o formulário em modo de edição. */
export type FluxoInicial = {
  id: string;
  origemId: string;
  destinoId: string;
  gatilho: Gatilho;
  configuracao: ConfiguracaoFluxo;
  /** Linhas que o fluxo já criou. */
  totalLinha: number;
  /** Nomes dos registros escolhidos nas condições, por ID. */
  rotuloPorId: Record<string, string>;
};

type Props = {
  areaId: string;
  lista_entidade: EntidadeFluxo[];
  /** Fluxos que já existem, com a coluna do destino que mostra a origem. */
  lista_par: (ParFluxo & { rotulo: string | null })[];
  /** Entidades ligadas por uma coluna que soma os registros da outra. */
  lista_soma: ParFluxo[];
  fluxo?: FluxoInicial;
};

type Condicao = CondicaoFiltro & { uid: string };

type Mudanca = { uid: string; lista_chave: string[]; valorPorChave: Record<string, string> };

/** Para onde vai uma coluna da origem: uma coluna do destino (a chave dela), uma nova ou nenhuma. */
const CRIAR = 'criar';
const NAO_LEVAR = 'nao';

const ICONE_GATILHO: Record<Gatilho, typeof ZapIcon> = { cadastro: ZapIcon, regra: ListChecksIcon, manual: HandIcon };

const plural = (total: number, singular: string, plural: string) => `${total.toLocaleString('pt-BR')} ${total === 1 ? singular : plural}`;

/** Sugestão ao escolher as entidades: a coluna do destino com o mesmo nome, se ela aceitar os valores; senão, uma nova. */
function sugerirColuna(origem: EntidadeFluxo, destino: EntidadeFluxo, rotulo: string): Record<string, string> {
  const lista_usada = new Set([rotulo]);

  return Object.fromEntries(
    origem.lista_coluna.map((coluna) => {
      const igual = destino.lista_coluna.find(
        (item) => !lista_usada.has(item.chave) && normalizarNome(item.nome) === normalizarNome(coluna.nome) && aceitaColuna(item, coluna)
      );

      if (igual) lista_usada.add(igual.chave);

      return [coluna.chave, igual?.chave ?? CRIAR];
    })
  );
}

/** Colunas de um fluxo salvo: o que não está nele não é levado. */
function lerColuna(origem: EntidadeFluxo | undefined, { origemPorDestino }: ConfiguracaoFluxo): Record<string, string> {
  const destinoPorOrigem = new Map(Object.entries(origemPorDestino).map(([destino, chave]) => [chave, destino]));

  return Object.fromEntries(origem?.lista_coluna.map((coluna) => [coluna.chave, destinoPorOrigem.get(coluna.chave) ?? NAO_LEVAR]) ?? []);
}

/** Valores fixos guardados → como se editam na tela (números com vírgula). */
function valorParaTela(destino: EntidadeFluxo | undefined, valorPorChave: Record<string, string>): Record<string, string> {
  const colunaPorChave = new Map(destino?.lista_coluna.map((coluna) => [coluna.chave, coluna]));

  return Object.fromEntries(
    Object.entries(valorPorChave).flatMap(([chave, valor]) =>
      colunaPorChave.has(chave) ? [[chave, padraoParaTela(colunaPorChave.get(chave)!.tipo, valor)]] : []
    )
  );
}

const montarAviso = (lista_aviso: RegraNotificacao[]) => lista_aviso.map((regra, i) => editarRegra(regra, `inicial-${i}`));

/** Cria um fluxo entre duas entidades ou, recebendo `fluxo`, altera um existente. */
export function FluxoForm({ areaId, lista_entidade, lista_par, lista_soma, fluxo }: Props) {
  const entidadePorId = new Map(lista_entidade.map((entidade) => [entidade.id, entidade]));
  const [origemId, setOrigemId] = useState(fluxo?.origemId ?? null);
  const [destinoId, setDestinoId] = useState(fluxo?.destinoId ?? null);
  const origem = origemId ? entidadePorId.get(origemId) : undefined;
  const destino = destinoId ? entidadePorId.get(destinoId) : undefined;

  const [gatilho, setGatilho] = useState<Gatilho>(fluxo?.gatilho ?? 'cadastro');
  const [lista_condicao, setListaCondicao] = useState<Condicao[]>(
    () => fluxo?.configuracao.lista_condicao.map((condicao, i) => ({ ...condicao, uid: `inicial-${i}` })) ?? []
  );
  const [nomePorId, setNomePorId] = useState(fluxo?.rotuloPorId ?? {});
  const [escolhaPorColuna, setEscolhaPorColuna] = useState(() => (fluxo ? lerColuna(origem, fluxo.configuracao) : {}));
  const [rotulo, setRotulo] = useState(fluxo ? (fluxo.configuracao.rotulo?.chave ?? NAO_LEVAR) : CRIAR);
  const [inicialPorChave, setInicialPorChave] = useState(() => (fluxo ? valorParaTela(destino, fluxo.configuracao.inicialPorChave) : {}));
  const [lista_mudanca, setListaMudanca] = useState<Mudanca[]>(
    () =>
      fluxo?.configuracao.lista_mudanca.map((regra, i) => ({
        uid: `inicial-${i}`,
        lista_chave: regra.lista_chave,
        valorPorChave: valorParaTela(destino, regra.valorPorChave),
      })) ?? []
  );
  const [lista_aviso, setListaAviso] = useState(() => montarAviso(fluxo?.configuracao.lista_aviso ?? LISTA_AVISO_PADRAO));
  const [enviarExistente, setEnviarExistente] = useState(!fluxo);
  const [salvando, startTransition] = useTransition();
  const router = useRouter();

  const impedimento = !fluxo && origem && destino ? impedimentoPar(lista_par, lista_soma, { origem: origem.id, destino: destino.id }) : null;
  const pronto = origem && destino && !impedimento;

  /** Outra entidade: colunas, condições e valores eram das de antes. */
  function escolherPar(novaOrigem: string | null, novoDestino: string | null) {
    const para = novoDestino ? entidadePorId.get(novoDestino) : undefined;
    const de = novaOrigem ? entidadePorId.get(novaOrigem) : undefined;
    // Se outra origem já alimenta este destino, a coluna que mostra de onde vem cada linha é a mesma.
    const rotuloExistente = lista_par.find((par) => par.destino === novoDestino && par.rotulo)?.rotulo;
    const rotuloNovo = rotuloExistente && para?.lista_coluna.some((coluna) => coluna.chave === rotuloExistente) ? rotuloExistente : CRIAR;

    setOrigemId(novaOrigem);
    setDestinoId(novoDestino);
    setRotulo(rotuloNovo);
    setEscolhaPorColuna(de && para ? sugerirColuna(de, para, rotuloNovo) : {});
    setListaMudanca([]);
    setListaAviso(montarAviso(LISTA_AVISO_PADRAO));
    if (novaOrigem !== origemId) setListaCondicao([]);
    if (novoDestino !== destinoId) setInicialPorChave({});
  }

  // ------------------------------------------------------------ colunas
  const lista_chave_trazida = new Set([rotulo, ...Object.values(escolhaPorColuna)]);
  /** Colunas que continuam sendo do destino: só nelas o fluxo escreve valores fixos. */
  const lista_propria = destino?.lista_coluna.filter((coluna) => !lista_chave_trazida.has(coluna.chave) && aceitaValorFixo(coluna)) ?? [];
  const propriaPorChave = new Map(lista_propria.map((coluna) => [coluna.chave, coluna]));
  const lista_criada = origem?.lista_coluna.filter((coluna) => escolhaPorColuna[coluna.chave] === CRIAR) ?? [];
  const lista_levada = origem?.lista_coluna.filter((coluna) => escolhaPorColuna[coluna.chave] !== NAO_LEVAR) ?? [];
  const lista_objeto = [...new Set(lista_levada.flatMap((coluna) => (coluna.tipo === 'relacionamento' && coluna.destinoNome ? [coluna.destinoNome] : [])))];

  /** Nomes que as colunas novas vão ter no destino, na ordem em que o servidor as cria. */
  const lista_pedida = [...(rotulo === CRIAR ? [NOME_COLUNA_ORIGEM] : []), ...lista_criada.map((coluna) => coluna.nome)];
  const lista_nome_novo = nomearNovo(lista_pedida, origem?.nome ?? '', destino?.lista_coluna.map((coluna) => coluna.nome) ?? []);
  const nomeRotulo = rotulo === CRIAR ? lista_nome_novo[0] : NOME_COLUNA_ORIGEM;
  const nomeNovoPorColuna = new Map(lista_criada.map((coluna, i) => [coluna.chave, lista_nome_novo[i + (rotulo === CRIAR ? 1 : 0)]]));

  /** Destinos possíveis de uma coluna: as que aceitam os valores dela e que nenhuma outra já usa. */
  const listarDestino = (coluna: ColunaFluxo) => {
    const escolha = escolhaPorColuna[coluna.chave];

    return [
      { valor: CRIAR, rotulo: `Criar a coluna "${nomeNovoPorColuna.get(coluna.chave) ?? coluna.nome}"` },
      ...destino!.lista_coluna
        .filter((item) => aceitaColuna(item, coluna) && (item.chave === escolha || !lista_chave_trazida.has(item.chave)))
        .map((item) => ({ valor: item.chave, rotulo: item.nome })),
      { valor: NAO_LEVAR, rotulo: 'Não levar' },
    ];
  };

  // ------------------------------------------------------------ condições e regras de mudança
  const alterarCondicao = (uid: string, mudanca: Partial<CondicaoFiltro>) =>
    setListaCondicao((atual) => atual.map((condicao) => (condicao.uid === uid ? { ...condicao, ...mudanca } : condicao)));

  const alterarMudanca = (uid: string, mudanca: Partial<Mudanca>) =>
    setListaMudanca((atual) => atual.map((regra) => (regra.uid === uid ? { ...regra, ...mudanca } : regra)));

  /** Só colunas que ainda são do destino: uma que passou a ser trazida não recebe valor fixo. */
  const soPropria = (valorPorChave: Record<string, string>) =>
    Object.fromEntries(Object.entries(valorPorChave).filter(([chave]) => propriaPorChave.has(chave)));

  function salvar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();

    if (!origem || !destino) return void toast.error('Escolha as duas entidades.');
    if (impedimento) return void toast.error(impedimento);

    const colunaPorChave = new Map(origem.lista_coluna.map((coluna) => [coluna.chave, coluna]));
    const incompleta = gatilho === 'regra' && lista_condicao.find((condicao) => !condicaoCompleta(condicao, colunaPorChave.get(condicao.chave)!.tipo));

    if (incompleta) return void toast.error(`Complete ou remova a condição de "${colunaPorChave.get(incompleta.chave)!.nome}".`);
    if (gatilho === 'regra' && !lista_condicao.length) return void toast.error('Adicione pelo menos uma condição à regra.');

    const lista_regra_aviso = lerRegraEditada(lista_aviso, lista_levada);

    if ('erro' in lista_regra_aviso) return void toast.error(lista_regra_aviso.erro);

    startTransition(async () => {
      const resultado = await salvarFluxo(fluxo?.id ?? null, {
        Entidade_origem_id: origem.id,
        Entidade_destino_id: destino.id,
        gatilho,
        lista_condicao: gatilho === 'regra' ? lista_condicao.map(({ uid: _uid, ...condicao }) => condicao) : [],
        lista_coluna: lista_levada.map((coluna) => ({
          origem: coluna.chave,
          destino: escolhaPorColuna[coluna.chave] === CRIAR ? null : escolhaPorColuna[coluna.chave],
        })),
        rotulo: rotulo === NAO_LEVAR ? null : { destino: rotulo === CRIAR ? null : rotulo },
        inicialPorChave: soPropria(inicialPorChave),
        lista_mudanca: lista_mudanca.map((regra) => ({ lista_chave: regra.lista_chave, valorPorChave: soPropria(regra.valorPorChave) })),
        lista_aviso: lista_regra_aviso,
        enviarExistente: enviarExistente && gatilho !== 'manual',
      });

      if ('erro' in resultado) return void toast.error(resultado.erro);

      const criada = resultado.totalCriado ? ` ${plural(resultado.totalCriado, 'linha criada', 'linhas criadas')} em ${destino.nome}.` : '';

      toast.success(`${fluxo ? 'Fluxo salvo.' : 'Fluxo criado.'}${criada}`);
      router.push(`/dashboard/areas/${areaId}/fluxos`);
    });
  }

  const lista_item_entidade = lista_entidade.map((entidade) => ({ valor: entidade.id, rotulo: `${entidade.nome} (${entidade.area})` }));
  const totalSemLinha = origem ? origem.totalRegistro - (fluxo?.totalLinha ?? 0) : 0;

  return (
    <form onSubmit={salvar} className="grid max-w-4xl gap-8">
      <Secao
        titulo="De onde para onde"
        descricao="Cada registro da primeira entidade ganha uma linha na segunda. É uma para uma: o mesmo registro nunca aparece duas vezes.">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <div className="grid gap-2">
            <Label>Quando há um registro em</Label>
            <Escolha
              lista_item={lista_item_entidade}
              valor={origemId}
              aoEscolher={(id) => escolherPar(id, destinoId)}
              rotulo="Entidade de origem"
              placeholder="Ex.: Vendas do varejo"
              tamanho="default"
              desabilitado={salvando || !!fluxo}
              className="w-full"
            />
          </div>
          <ArrowRightIcon className="text-muted-foreground mb-2 hidden size-4 sm:block" aria-hidden />
          <div className="grid gap-2">
            <Label>criar uma linha em</Label>
            <Escolha
              lista_item={lista_item_entidade}
              valor={destinoId}
              aoEscolher={(id) => escolherPar(origemId, id)}
              rotulo="Entidade de destino"
              placeholder="Ex.: Conferência"
              tamanho="default"
              desabilitado={salvando || !!fluxo}
              className="w-full"
            />
          </div>
        </div>
        {impedimento && (
          <p className="text-destructive text-sm" role="alert">
            {impedimento}
          </p>
        )}
        {fluxo && <p className="text-muted-foreground text-xs">As entidades não mudam depois que o fluxo é criado.</p>}
      </Secao>

      {pronto && (
        <>
          <Secao titulo="Quando criar a linha" descricao={`Em qualquer opção, também dá para marcar registros em ${origem.nome} e enviar à mão.`}>
            <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Quando criar a linha">
              {LISTA_GATILHO.map((opcao) => {
                const Icone = ICONE_GATILHO[opcao];

                return (
                  <label
                    key={opcao}
                    className={cn(
                      'has-focus-visible:border-ring has-focus-visible:ring-ring/50 flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors has-focus-visible:ring-3',
                      gatilho === opcao ? 'border-primary bg-primary/5' : 'hover:bg-muted/50'
                    )}>
                    <input
                      type="radio"
                      name="gatilho"
                      value={opcao}
                      checked={gatilho === opcao}
                      onChange={() => setGatilho(opcao)}
                      disabled={salvando}
                      className="sr-only"
                    />
                    <Icone className={cn('size-4 shrink-0', gatilho === opcao ? 'text-primary' : 'text-muted-foreground')} />
                    {ROTULO_GATILHO[opcao]}
                  </label>
                );
              })}
            </div>

            {gatilho === 'regra' && (
              <div className="grid gap-2 rounded-xl border p-3">
                <p className="text-muted-foreground text-xs">
                  O registro precisa cumprir todas. Se ele só passar a cumprir depois de uma alteração, a linha é criada nessa hora.
                </p>
                {lista_condicao.length > 0 && (
                  <ul className="grid gap-2">
                    {lista_condicao.map((condicao) => {
                      const coluna = origem.lista_coluna.find((item) => item.chave === condicao.chave);

                      return (
                        coluna && (
                          <LinhaCondicao
                            key={condicao.uid}
                            coluna={coluna}
                            condicao={condicao}
                            nomePorId={nomePorId}
                            aoAlterar={(mudanca) => alterarCondicao(condicao.uid, mudanca)}
                            aoRemover={() => setListaCondicao((atual) => atual.filter((item) => item.uid !== condicao.uid))}
                            aoNomear={(novo) => setNomePorId((atual) => ({ ...atual, ...novo }))}
                          />
                        )
                      );
                    })}
                  </ul>
                )}
                <EscolherColuna
                  titulo="Adicionar condição"
                  lista_coluna={origem.lista_coluna}
                  desabilitado={salvando}
                  aoEscolher={(coluna) =>
                    setListaCondicao((atual) => [...atual, { uid: crypto.randomUUID(), chave: coluna.chave, op: OPERADOR_FILTRO_POR_TIPO[coluna.tipo][0] }])
                  }
                />
              </div>
            )}
          </Secao>

          <Secao
            titulo={`Colunas que vão para ${destino.nome}`}
            descricao={`Acompanham ${origem.nome}: se o registro mudar lá, a linha muda junto. Em ${destino.nome} elas ficam só para leitura.`}>
            <div className="divide-y rounded-xl border">
              <LinhaColuna nome="Nome da entidade" detalhe={`mostra de onde a linha veio: "${origem.nome}"`}>
                <Escolha
                  lista_item={[
                    { valor: CRIAR, rotulo: `Criar a coluna "${nomeRotulo}"` },
                    ...destino.lista_coluna
                      .filter((coluna) => coluna.tipo === 'opcao' && !coluna.calculado && (coluna.chave === rotulo || !lista_chave_trazida.has(coluna.chave)))
                      .map((coluna) => ({ valor: coluna.chave, rotulo: coluna.nome })),
                    { valor: NAO_LEVAR, rotulo: 'Não levar' },
                  ]}
                  valor={rotulo}
                  aoEscolher={setRotulo}
                  rotulo="Coluna que mostra a origem"
                  desabilitado={salvando}
                  className="w-full"
                />
              </LinhaColuna>
              {origem.lista_coluna.map((coluna) => (
                <LinhaColuna
                  key={coluna.chave}
                  nome={coluna.nome}
                  detalhe={ROTULO_TIPO_CAMPO[coluna.tipo]}
                  apagada={escolhaPorColuna[coluna.chave] === NAO_LEVAR}>
                  <Escolha
                    lista_item={listarDestino(coluna)}
                    valor={escolhaPorColuna[coluna.chave]}
                    aoEscolher={(escolha) => setEscolhaPorColuna((atual) => ({ ...atual, [coluna.chave]: escolha }))}
                    rotulo={`Coluna de ${destino.nome} que recebe ${coluna.nome}`}
                    desabilitado={salvando}
                    className="w-full"
                  />
                </LinhaColuna>
              ))}
            </div>
            <div className="bg-muted/60 flex items-start gap-2 rounded-lg p-3 text-sm">
              <EyeIcon className="mt-0.5 size-4 shrink-0" />
              <div className="grid gap-1">
                <p>
                  Quem vê {destino.nome} passa a ver estas colunas, mesmo sem acesso a {origem.nome}.
                  {lista_objeto.length > 0 && ` Pelos objetos, também pesquisa os registros de ${lista_objeto.join(', ')}.`}
                </p>
                {destino.totalFormulario > 0 && (
                  <p>
                    Os formulários de {destino.nome} não ganham colunas novas sozinhos: inclua nos formulários as que a pessoa precisa ver ao preencher. Quem
                    recebeu só um formulário vê apenas as colunas dele.
                  </p>
                )}
              </div>
            </div>
          </Secao>

          <Secao titulo="Como a linha nasce" descricao={`O que preencher nas colunas que são só de ${destino.nome}. Ex.: Situação = Não conferida.`}>
            {lista_propria.length ? (
              <div className="divide-y rounded-xl border">
                {lista_propria.map((coluna) => (
                  <LinhaColuna key={coluna.chave} nome={coluna.nome} detalhe={ROTULO_TIPO_CAMPO[coluna.tipo]}>
                    <EntradaFixa
                      coluna={coluna}
                      valor={inicialPorChave[coluna.chave] ?? ''}
                      aoAlterar={(valor) => setInicialPorChave((atual) => ({ ...atual, [coluna.chave]: valor }))}
                      rotulo={`Valor inicial de ${coluna.nome}`}
                      vazio="Deixar vazia"
                      agora="Momento em que a linha é criada"
                    />
                  </LinhaColuna>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground rounded-xl border border-dashed p-4 text-sm">
                {destino.lista_coluna.some((coluna) => !lista_chave_trazida.has(coluna.chave))
                  ? `Não há o que preencher aqui: as outras colunas de ${destino.nome} são calculadas, únicas ou objetos.`
                  : `${destino.nome} não tem colunas próprias. Crie nela as que só existem lá, como Situação e Data da conferência, e volte aqui para definir como elas começam.`}
              </p>
            )}
          </Secao>

          {(lista_propria.length > 0 || lista_mudanca.length > 0) && (
            <Secao
              titulo={`Se o registro mudar em ${origem.nome}`}
              descricao={`As colunas levadas já acompanham sozinhas. Aqui você decide o que mais muda em ${destino.nome}. Ex.: se Valor mudar, Situação volta para Não conferida.`}>
              {lista_mudanca.map((regra, indice) => (
                <RegraMudanca
                  key={regra.uid}
                  numero={indice + 1}
                  regra={regra}
                  lista_coluna={origem.lista_coluna}
                  lista_propria={lista_propria}
                  nomeDestino={destino.nome}
                  desabilitado={salvando}
                  aoAlterar={(mudanca) => alterarMudanca(regra.uid, mudanca)}
                  aoRemover={() => setListaMudanca((atual) => atual.filter((item) => item.uid !== regra.uid))}
                />
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={() => setListaMudanca((atual) => [...atual, { uid: crypto.randomUUID(), lista_chave: [], valorPorChave: {} }])}
                disabled={salvando || lista_mudanca.length >= MAXIMO_MUDANCA}>
                <PlusIcon />
                Adicionar regra
              </Button>
            </Secao>
          )}

          <Secao
            titulo="Notificações"
            descricao={`Avise quem vê ${destino.nome} do que acontece em ${origem.nome}. A linha fica marcada na tabela até a pessoa dizer que viu.`}>
            <EditorRegra
              lista_regra={lista_aviso}
              aoAlterar={setListaAviso}
              lista_coluna={lista_levada}
              origem={origem.nome}
              rotularAusente={(chave) =>
                `${origem.lista_coluna.find((coluna) => coluna.chave === chave)?.nome ?? 'Coluna excluída'} (não vai para ${destino.nome})`
              }
              desabilitado={salvando}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="justify-self-start"
              onClick={() => setListaAviso((atual) => [...atual, novaRegra(true)])}
              disabled={salvando || lista_aviso.length >= MAXIMO_REGRA_NOTIFICACAO}>
              <PlusIcon />
              Adicionar notificação
            </Button>
          </Secao>

          {totalSemLinha > 0 && (
            <Secao titulo="Registros que já existem">
              {gatilho === 'manual' ? (
                <p className="text-muted-foreground text-sm">
                  Para mandar os que já existem, marque-os na tabela de {origem.nome} e clique em “Enviar para {destino.nome}”.
                </p>
              ) : (
                <Label className="flex items-start gap-2 font-normal">
                  <Checkbox checked={enviarExistente} onCheckedChange={setEnviarExistente} disabled={salvando} className="mt-0.5" />
                  <span>
                    Criar agora a linha {totalSemLinha === 1 ? 'do registro' : `dos ${totalSemLinha.toLocaleString('pt-BR')} registros`} de {origem.nome} que{' '}
                    {fluxo ? (totalSemLinha === 1 ? 'ainda não tem' : 'ainda não têm') : totalSemLinha === 1 ? 'já existe' : 'já existem'}
                    {gatilho === 'regra' && `, se ${totalSemLinha === 1 ? 'cumprir' : 'cumprirem'} a regra`}
                  </span>
                </Label>
              )}
            </Secao>
          )}
        </>
      )}

      <div className="flex items-center gap-2 border-t pt-6">
        <Button type="submit" disabled={salvando || !pronto}>
          {salvando && <LoaderCircle className="animate-spin" />}
          {fluxo ? 'Salvar alterações' : 'Criar fluxo'}
        </Button>
        <Link href={`/dashboard/areas/${areaId}/fluxos`} className={buttonVariants({ variant: 'outline' })}>
          Cancelar
        </Link>
        {salvando && enviarExistente && gatilho !== 'manual' && totalSemLinha > 2_000 && (
          <span className="text-muted-foreground text-sm" role="status">
            Criando as linhas. Pode levar alguns segundos…
          </span>
        )}
      </div>
    </form>
  );
}

function Secao({ titulo, descricao, children }: { titulo: string; descricao?: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <div>
        <h2 className="text-base font-semibold">{titulo}</h2>
        {descricao && <p className="text-muted-foreground text-sm">{descricao}</p>}
      </div>
      {children}
    </section>
  );
}

/** Uma coluna à esquerda e o que acontece com ela à direita. */
function LinhaColuna({ nome, detalhe, apagada, children }: { nome: string; detalhe: string; apagada?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 p-3 sm:grid-cols-2 sm:items-center">
      <div className={cn('min-w-0', apagada && 'opacity-60')}>
        <p className="truncate text-sm font-medium">{nome}</p>
        <p className="text-muted-foreground truncate text-xs">{detalhe}</p>
      </div>
      {children}
    </div>
  );
}

/** "Se mudar Valor ou Cliente → Situação = Não conferida e Data da conferência = vazia." */
function RegraMudanca({
  numero,
  regra,
  lista_coluna,
  lista_propria,
  nomeDestino,
  desabilitado,
  aoAlterar,
  aoRemover,
}: {
  numero: number;
  regra: Mudanca;
  /** Colunas da origem que podem disparar a regra. */
  lista_coluna: ColunaFluxo[];
  /** Colunas do destino que a regra pode alterar. */
  lista_propria: ColunaFluxo[];
  nomeDestino: string;
  desabilitado: boolean;
  aoAlterar: (mudanca: Partial<Mudanca>) => void;
  aoRemover: () => void;
}) {
  const { lista_chave, valorPorChave } = regra;
  const alternar = (chave: string) =>
    aoAlterar({ lista_chave: lista_chave.includes(chave) ? lista_chave.filter((item) => item !== chave) : [...lista_chave, chave] });

  return (
    <div className="grid gap-4 rounded-xl border p-3" role="group" aria-label={`Regra ${numero}`}>
      <div className="grid gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">Se mudar qualquer uma destas colunas</p>
          <Button type="button" variant="ghost" size="icon-sm" onClick={aoRemover} disabled={desabilitado} aria-label={`Remover regra ${numero}`}>
            <Trash2Icon />
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {lista_coluna.map((coluna) => {
            const marcada = lista_chave.includes(coluna.chave);

            return (
              <Button
                key={coluna.chave}
                type="button"
                size="sm"
                variant={marcada ? 'default' : 'outline'}
                aria-pressed={marcada}
                onClick={() => alternar(coluna.chave)}
                disabled={desabilitado}
                className="max-w-56">
                <span className="truncate">{coluna.nome}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-sm font-medium">Então, em {nomeDestino}</p>
        {lista_propria
          .filter((coluna) => coluna.chave in valorPorChave)
          .map((coluna) => (
            <div key={coluna.chave} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto] items-start gap-2">
              <span className="truncate py-1 text-sm">{coluna.nome}</span>
              <EntradaFixa
                coluna={coluna}
                valor={valorPorChave[coluna.chave]}
                aoAlterar={(valor) => aoAlterar({ valorPorChave: { ...valorPorChave, [coluna.chave]: valor } })}
                rotulo={`Novo valor de ${coluna.nome}`}
                vazio="Fica vazia"
                agora="Momento da mudança"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => aoAlterar({ valorPorChave: Object.fromEntries(Object.entries(valorPorChave).filter(([chave]) => chave !== coluna.chave)) })}
                disabled={desabilitado}
                aria-label={`Não alterar ${coluna.nome}`}>
                <XIcon />
              </Button>
            </div>
          ))}
        <EscolherColuna
          titulo="Alterar uma coluna"
          lista_coluna={lista_propria.filter((coluna) => !(coluna.chave in valorPorChave))}
          desabilitado={desabilitado}
          aoEscolher={(coluna) => aoAlterar({ valorPorChave: { ...valorPorChave, [coluna.chave]: '' } })}
        />
      </div>
    </div>
  );
}
