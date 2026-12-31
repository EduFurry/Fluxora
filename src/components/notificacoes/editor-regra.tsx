'use client';

import { IconeCategoria } from '@/components/notificacoes/icone-categoria';
import { Escolha } from '@/components/registros/escolha';
import { EscolherColuna } from '@/components/registros/escolher-coluna';
import { LinhaCondicao } from '@/components/registros/linha-condicao';
import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { condicaoCompleta, type CondicaoFiltro, OPERADOR_FILTRO_POR_TIPO } from '@/lib/schemas/filtros';
import {
  CLASSE_CATEGORIA,
  type EventoNotificacao,
  LISTA_AVISO_PADRAO,
  LISTA_CATEGORIA,
  LISTA_EVENTO,
  listaRegraNotificacaoSchema,
  type RegraNotificacao,
  RETENCAO_PADRAO,
  ROTULO_CATEGORIA,
  TAMANHO_TITULO,
  tituloAutomatico,
} from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';
import { Trash2Icon, XIcon } from 'lucide-react';
import { useId } from 'react';

const HORA_POR_UNIDADE = { horas: 1, dias: 24 } as const;

type Unidade = keyof typeof HORA_POR_UNIDADE;

type CondicaoEditada = CondicaoFiltro & { uid: string };

/** Regra como a pessoa a monta: o prazo é um texto, na unidade que ela escolheu. */
export type RegraEditada = Omit<RegraNotificacao, 'retencao' | 'lista_condicao'> & {
  uid: string;
  lista_condicao: CondicaoEditada[];
  prazo: string;
  unidade: Unidade;
};

/** Regra salva → como se edita na tela. */
export function editarRegra({ retencao, lista_condicao, ...regra }: RegraNotificacao, uid: string): RegraEditada {
  const unidade: Unidade = retencao > 24 && retencao % 24 === 0 ? 'dias' : 'horas';

  return {
    ...regra,
    uid,
    lista_condicao: lista_condicao.map((condicao, i) => ({ ...condicao, uid: `${uid}-${i}` })),
    prazo: String(retencao / HORA_POR_UNIDADE[unidade]),
    unidade,
  };
}

/** Regra nova: num fluxo, a que ele já teria se o dono não mexesse em nada. */
export const novaRegra = (noFluxo = false) =>
  editarRegra(
    noFluxo
      ? LISTA_AVISO_PADRAO[0]
      : { evento: 'cadastro', lista_chave: null, lista_condicao: [], categoria: 'informacao', titulo: '', retencao: RETENCAO_PADRAO, avisarAutor: false },
    crypto.randomUUID()
  );

/** As regras prontas para o servidor, que as confere de novo; ou o que falta em alguma. */
export function lerRegraEditada(lista_regra: RegraEditada[], lista_coluna: ColunaTabela[]): RegraNotificacao[] | { erro: string } {
  const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));

  for (const condicao of lista_regra.flatMap((regra) => regra.lista_condicao)) {
    const coluna = colunaPorChave.get(condicao.chave);

    if (coluna && !condicaoCompleta(condicao, coluna.tipo)) return { erro: `Complete ou remova a condição de "${coluna.nome}" nas notificações.` };
  }

  const resultado = listaRegraNotificacaoSchema.safeParse(
    lista_regra.map(({ uid: _uid, prazo, unidade, lista_condicao, lista_chave, ...regra }) => ({
      ...regra,
      lista_chave: regra.evento === 'alteracao' ? lista_chave : null,
      lista_condicao: lista_condicao.map(({ uid: _uidCondicao, ...condicao }) => condicao),
      retencao: prazo.trim() ? Number(prazo) * HORA_POR_UNIDADE[unidade] : NaN,
    }))
  );

  return resultado.success ? resultado.data : { erro: resultado.error.issues[0]?.message ?? 'Confira as notificações.' };
}

/** @param origem Entidade de onde a linha vem, nas regras de um fluxo. */
function rotularEvento(evento: EventoNotificacao, origem?: string) {
  switch (evento) {
    case 'cadastro':
      return origem ? `chegar um registro de ${origem}` : 'alguém adicionar um registro';
    case 'alteracao':
      return origem ? `algo mudar em ${origem}` : 'alguém alterar um registro';
    case 'exclusao':
      return origem ? `o registro for excluído em ${origem}` : 'alguém excluir um registro';
  }
}

type Props = {
  lista_regra: RegraEditada[];
  aoAlterar: (lista_regra: RegraEditada[]) => void;
  /** Colunas que podem disparar uma notificação. */
  lista_coluna: ColunaTabela[];
  /** Num fluxo, a entidade de origem: os eventos são os dela, e não há condições. */
  origem?: string;
  /** Nomes dos registros escolhidos nas condições, por ID. */
  nomePorId?: Record<string, string>;
  aoNomear?: (nomePorId: Record<string, string>) => void;
  /** O que mostrar no lugar de uma coluna escolhida que não está mais em `lista_coluna`. */
  rotularAusente: (chave: string) => string;
  desabilitado?: boolean;
};

/** Regras de notificação de uma entidade ou de um fluxo: o que avisa, com que aparência e por quanto tempo. */
export function EditorRegra({ lista_regra, aoAlterar, ...comum }: Props) {
  return (
    <ol className="grid gap-3">
      {lista_regra.map((regra, indice) => (
        <CartaoRegra
          key={regra.uid}
          numero={indice + 1}
          regra={regra}
          aoAlterar={(mudanca) => aoAlterar(lista_regra.map((item) => (item.uid === regra.uid ? { ...item, ...mudanca } : item)))}
          aoRemover={() => aoAlterar(lista_regra.filter((item) => item.uid !== regra.uid))}
          {...comum}
        />
      ))}
    </ol>
  );
}

function CartaoRegra({
  numero,
  regra,
  aoAlterar,
  aoRemover,
  lista_coluna,
  origem,
  nomePorId = {},
  aoNomear = () => {},
  rotularAusente,
  desabilitado,
}: Omit<Props, 'lista_regra' | 'aoAlterar'> & {
  numero: number;
  regra: RegraEditada;
  aoAlterar: (mudanca: Partial<RegraEditada>) => void;
  aoRemover: () => void;
}) {
  const { evento, lista_chave, lista_condicao, categoria: categoriaAtual, titulo, prazo, unidade, avisarAutor } = regra;
  const id = useId();
  const colunaPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna]));
  const lista_ausente = lista_chave?.filter((chave) => !colunaPorChave.has(chave)) ?? [];

  const alternarColuna = (chave: string) =>
    aoAlterar({ lista_chave: lista_chave?.includes(chave) ? lista_chave.filter((item) => item !== chave) : [...(lista_chave ?? []), chave] });

  const alterarCondicao = (uid: string, mudanca: Partial<CondicaoFiltro>) =>
    aoAlterar({ lista_condicao: lista_condicao.map((condicao) => (condicao.uid === uid ? { ...condicao, ...mudanca } : condicao)) });

  const removerCondicao = (uid: string) => aoAlterar({ lista_condicao: lista_condicao.filter((condicao) => condicao.uid !== uid) });

  const botaoColuna = (chave: string | null, rotulo: string, marcada: boolean, aoClicar: () => void) => (
    <Button
      key={chave}
      type="button"
      size="sm"
      variant={marcada ? 'default' : 'outline'}
      aria-pressed={marcada}
      onClick={aoClicar}
      disabled={desabilitado}
      className="max-w-56">
      <span className="truncate">{rotulo}</span>
    </Button>
  );

  return (
    <li className="grid gap-3 rounded-xl border p-3" aria-label={`Notificação ${numero}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">Avisar quando</span>
        <Escolha
          lista_item={LISTA_EVENTO.map((item) => ({ valor: item, rotulo: rotularEvento(item, origem) }))}
          valor={evento}
          aoEscolher={(novo) => aoAlterar({ evento: novo })}
          rotulo="O que dispara a notificação"
          desabilitado={desabilitado}
          className="max-w-full"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="text-destructive ml-auto"
          onClick={aoRemover}
          disabled={desabilitado}
          aria-label={`Remover notificação ${numero}`}>
          <Trash2Icon />
        </Button>
      </div>

      {evento === 'alteracao' && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Colunas que contam">
          {botaoColuna(null, 'Qualquer coluna', lista_chave === null, () => aoAlterar({ lista_chave: null }))}
          {lista_coluna.map(({ chave, nome }) => botaoColuna(chave, nome, !!lista_chave?.includes(chave), () => alternarColuna(chave)))}
          {/* Nunca some sozinha: sem ela, a regra passaria a valer para outra coisa. */}
          {lista_ausente.map((chave) => (
            <Button
              key={chave}
              type="button"
              size="sm"
              variant="destructive"
              onClick={() => alternarColuna(chave)}
              disabled={desabilitado}
              className="max-w-72"
              title="Clique para tirar da notificação">
              <span className="truncate">{rotularAusente(chave)}</span>
              <XIcon />
            </Button>
          ))}
        </div>
      )}

      {!origem && (
        <div className="grid gap-2">
          {lista_condicao.length > 0 && (
            <>
              <p className="text-muted-foreground text-sm">
                Só se o registro cumprir {lista_condicao.length === 1 ? 'esta condição' : 'todas estas condições'}:
              </p>
              <ul className="grid gap-2">
                {lista_condicao.map((condicao) => {
                  const coluna = colunaPorChave.get(condicao.chave);

                  return coluna ? (
                    <LinhaCondicao
                      key={condicao.uid}
                      coluna={coluna}
                      condicao={condicao}
                      nomePorId={nomePorId}
                      aoAlterar={(mudanca) => alterarCondicao(condicao.uid, mudanca)}
                      aoRemover={() => removerCondicao(condicao.uid)}
                      aoNomear={aoNomear}
                    />
                  ) : (
                    <li key={condicao.uid} className="text-destructive flex items-center gap-2 text-sm">
                      Condição sobre {rotularAusente(condicao.chave).toLowerCase()}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => removerCondicao(condicao.uid)}
                        aria-label="Remover condição"
                        className="ml-auto">
                        <XIcon />
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <EscolherColuna
            titulo="Só se o registro cumprir uma condição"
            lista_coluna={lista_coluna}
            desabilitado={desabilitado}
            aoEscolher={(coluna) =>
              aoAlterar({
                lista_condicao: [...lista_condicao, { uid: crypto.randomUUID(), chave: coluna.chave, op: OPERADOR_FILTRO_POR_TIPO[coluna.tipo][0] }],
              })
            }
          />
        </div>
      )}

      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Categoria">
        {LISTA_CATEGORIA.map((categoria) => {
          const { fundo, borda } = CLASSE_CATEGORIA[categoria];

          return (
            <label
              key={categoria}
              className={cn(
                'has-focus-visible:ring-ring/50 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-sm transition-colors has-focus-visible:ring-3',
                categoria === categoriaAtual ? [fundo, borda, 'font-medium'] : 'hover:bg-muted/50'
              )}>
              <input
                type="radio"
                name={`${id}-categoria`}
                value={categoria}
                checked={categoria === categoriaAtual}
                onChange={() => aoAlterar({ categoria })}
                disabled={desabilitado}
                className="sr-only"
              />
              <IconeCategoria categoria={categoria} />
              {ROTULO_CATEGORIA[categoria]}
            </label>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="grid min-w-56 flex-1 gap-1.5">
          <Label htmlFor={`${id}-titulo`}>Título</Label>
          <Input
            id={`${id}-titulo`}
            value={titulo}
            onChange={(e) => aoAlterar({ titulo: e.target.value })}
            placeholder={tituloAutomatico(evento, 1, origem ?? null)}
            maxLength={TAMANHO_TITULO}
            disabled={desabilitado}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-prazo`}>Guardar por</Label>
          <div className="flex gap-1.5">
            <Input
              id={`${id}-prazo`}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={prazo}
              onChange={(e) => aoAlterar({ prazo: e.target.value })}
              disabled={desabilitado}
              className="w-20 tabular-nums"
            />
            <Escolha
              lista_item={[
                { valor: 'horas', rotulo: 'horas' },
                { valor: 'dias', rotulo: 'dias' },
              ]}
              valor={unidade}
              aoEscolher={(nova: Unidade) => aoAlterar({ unidade: nova })}
              rotulo="Unidade do prazo"
              tamanho="default"
              desabilitado={desabilitado}
            />
          </div>
        </div>
      </div>

      <Label className="w-fit font-normal">
        <Checkbox checked={avisarAutor} onCheckedChange={(marcado) => aoAlterar({ avisarAutor: marcado })} disabled={desabilitado} />
        Avisar também quem fez a ação
      </Label>
    </li>
  );
}
