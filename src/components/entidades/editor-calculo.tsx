'use client';

import type { OpcaoEditada } from '@/components/entidades/editor-opcao';
import { Escolha } from '@/components/registros/escolha';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { aceitaOutraColuna, comparaColuna, listarOperadorCondicao } from '@/lib/calculos';
import { numeroParaTela } from '@/lib/formatos';
import { type Calculo, MAXIMO_CONDICAO_CASO } from '@/lib/schemas/calculos';
import { ehData, ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import { type OperadorFormatacao, ROTULO_OPERADOR_FORMATACAO, totalValorOperador } from '@/lib/schemas/formatacao';
import { cn } from '@/lib/utils_shadcn';
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';

type CondicaoEditada = {
  uid: string;
  /** Coluna testada e coluna de comparação: `uid` do campo no formulário, porque um campo novo ainda não tem chave. */
  chave: string;
  coluna: string | null;
  operador: OperadorFormatacao;
  /** Como se digita (números com vírgula); nas listas de opções, o `uid` da opção. */
  valor: string;
  valor2: string;
};

type CasoEditado = { uid: string; opcao: string; lista_condicao: CondicaoEditada[] };

type SomaEditada = Extract<Calculo, { tipo: 'soma' }>;

type CondicionalEditado = { tipo: 'condicao'; lista_caso: CasoEditado[]; /** `null` = fica vazio. */ senao: string | null };

/** Cálculo em edição, com campos e opções citados pelo `uid` (o servidor troca pelas chaves). */
export type CalculoEditado = SomaEditada | CondicionalEditado;

/** O que esta entidade pode somar: um objeto de outra entidade que aponta para ela, e as colunas numéricas de lá. */
export type FonteSoma = { campo: string; nome: string; entidade: string; lista_valor: { chave: string; nome: string }[] };

/** Coluna que uma condição pode olhar. */
export type ColunaCondicao = { uid: string; nome: string; tipo: TipoCampo; somada: boolean; lista_opcao: OpcaoEditada[] };

/** Cálculo salvo → como se edita. Nos campos e nas opções já salvos, o `uid` é a própria chave. */
export function editarCalculo(calculo: Calculo | null, tipoPorChave: Map<string, TipoCampo>): CalculoEditado | null {
  if (calculo?.tipo !== 'condicao') return calculo;

  return {
    tipo: 'condicao',
    senao: calculo.senao ?? null,
    lista_caso: calculo.lista_caso.map(({ opcao, lista_condicao }, i) => ({
      uid: `caso-${i}`,
      opcao,
      lista_condicao: lista_condicao.map(({ chave, operador, valor, valor2, coluna }, j) => {
        const paraTela = (texto: string | null | undefined) => (ehNumerico(tipoPorChave.get(chave) ?? 'texto') ? numeroParaTela(texto ?? '') : (texto ?? ''));

        return {
          uid: `condicao-${i}-${j}`,
          chave,
          coluna: coluna ?? null,
          operador: operador as OperadorFormatacao,
          valor: paraTela(valor),
          valor2: paraTela(valor2),
        };
      }),
    })),
  };
}

/** A soma vem primeiro: é ela que costuma decidir um status. */
function novaCondicao(lista_coluna: ColunaCondicao[]): CondicaoEditada {
  const coluna = lista_coluna.find((item) => item.somada) ?? lista_coluna[0];

  return {
    uid: crypto.randomUUID(),
    chave: coluna?.uid ?? '',
    coluna: null,
    operador: listarOperadorCondicao(coluna?.tipo ?? 'texto')[0],
    valor: '',
    valor2: '',
  };
}

const novoCaso = (opcao: string, lista_coluna: ColunaCondicao[], mudanca: Partial<CondicaoEditada> = {}): CasoEditado => ({
  uid: crypto.randomUUID(),
  opcao,
  lista_condicao: [{ ...novaCondicao(lista_coluna), ...mudanca }],
});

/** Ponto de partida ao escolher que o campo é calculado. Com uma só escolha possível, ela já vem feita. */
export const novaSoma = (lista_fonte: FonteSoma[]): SomaEditada => ({
  tipo: 'soma',
  campo: lista_fonte.length === 1 ? lista_fonte[0].campo : '',
  valor: lista_fonte.length === 1 && lista_fonte[0].lista_valor.length === 1 ? lista_fonte[0].lista_valor[0].chave : '',
});

/** Se já houver uma soma e outro número, o primeiro caso compara os dois: "Total pago maior ou igual a Valor". */
export function novoCondicional(lista_opcao: OpcaoEditada[], lista_coluna: ColunaCondicao[]): CondicionalEditado {
  const total = lista_coluna.find((item) => item.somada);
  const outra = total && lista_coluna.find((item) => !item.somada && comparaColuna(total.tipo, item.tipo));

  return {
    tipo: 'condicao',
    lista_caso: [novoCaso(lista_opcao[0]?.uid ?? '', lista_coluna, outra && { operador: 'maior_igual', coluna: outra.uid })],
    senao: lista_opcao[1]?.uid ?? null,
  };
}

function Painel({ titulo, ajuda, children }: { titulo: string; ajuda: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="bg-muted/40 col-span-full grid grid-cols-1 gap-3 rounded-lg border p-3" role="group" aria-label={titulo}>
      <div>
        <p className="text-sm font-medium">{titulo}</p>
        <p className="text-muted-foreground text-xs">{ajuda}</p>
      </div>
      {children}
    </div>
  );
}

/** O que a coluna soma: a coluna numérica dos registros de outra entidade que apontam para cada registro desta. */
export function EditorSoma({
  calculo,
  lista_fonte,
  nomeCampo,
  entidadeNova,
  desabilitado,
  aoAlterar,
}: {
  calculo: SomaEditada;
  lista_fonte: FonteSoma[];
  nomeCampo: string;
  /** A entidade ainda não foi criada: nenhuma outra pode apontar para ela. */
  entidadeNova: boolean;
  desabilitado: boolean;
  aoAlterar: (calculo: SomaEditada) => void;
}) {
  const fonte = lista_fonte.find((item) => item.campo === calculo.campo);
  const titulo = `O que ${nomeCampo} soma`;

  if (!lista_fonte.length)
    return (
      <Painel
        titulo={titulo}
        ajuda={
          <>
            A soma junta os registros de outra entidade que apontam para cada registro desta. Ex.: os pagamentos de cada dívida.{' '}
            {entidadeNova ? 'Crie esta entidade primeiro. Depois, crie' : 'Nenhuma entidade aponta para esta ainda. Crie'} na outra um campo do tipo{' '}
            <strong className="font-medium">Objeto</strong> que aponte para esta e uma coluna com o valor a somar. Aí volte aqui e escolha a soma.
          </>
        }
      />
    );

  return (
    <Painel
      titulo={titulo}
      ajuda={
        <>
          O total muda sozinho quando um registro de lá é cadastrado, alterado ou excluído. Quem vê esta entidade vê o total, mesmo sem acesso
          {fonte ? ` a ${fonte.entidade}` : ' à outra'}.
        </>
      }>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Dos registros de</span>
        <Escolha
          lista_item={lista_fonte.map((item) => ({ valor: item.campo, rotulo: item.nome }))}
          valor={fonte?.campo ?? null}
          aoEscolher={(campo) => {
            const lista_valor = lista_fonte.find((item) => item.campo === campo)!.lista_valor;

            aoAlterar({ ...calculo, campo, valor: lista_valor.length === 1 ? lista_valor[0].chave : '' });
          }}
          rotulo={`Entidade somada em ${nomeCampo}`}
          placeholder="Escolha a entidade"
          desabilitado={desabilitado}
          className="max-w-full"
        />
        <span>somar</span>
        <Escolha
          lista_item={fonte?.lista_valor.map((coluna) => ({ valor: coluna.chave, rotulo: coluna.nome })) ?? []}
          valor={fonte?.lista_valor.some((coluna) => coluna.chave === calculo.valor) ? calculo.valor : null}
          aoEscolher={(valor) => aoAlterar({ ...calculo, valor })}
          rotulo={`Coluna somada em ${nomeCampo}`}
          placeholder={fonte && !fonte.lista_valor.length ? 'Nenhuma coluna numérica' : 'Escolha a coluna'}
          desabilitado={desabilitado || !fonte?.lista_valor.length}
          className="max-w-full"
        />
      </div>
    </Painel>
  );
}

/** "a coluna Valor", em vez de um valor fixo. */
const VALOR_FIXO = 'fixo';
const VAZIO = 'vazio';

/** Quando cada opção aparece: vale o primeiro caso que o registro cumprir por inteiro. */
export function EditorCondicional({
  calculo,
  lista_opcao,
  lista_coluna,
  nomeCampo,
  desabilitado,
  aoAlterar,
}: {
  calculo: CondicionalEditado;
  /** Opções do campo calculado. */
  lista_opcao: OpcaoEditada[];
  lista_coluna: ColunaCondicao[];
  nomeCampo: string;
  desabilitado: boolean;
  aoAlterar: (calculo: CondicionalEditado) => void;
}) {
  const { lista_caso, senao } = calculo;
  const lista_escolha = lista_opcao.map(({ uid, rotulo, cor }, i) => ({ valor: uid, rotulo: rotulo.trim() || `Opção ${i + 1}`, cor: cor ?? undefined }));

  /** Uma opção que saiu da lista, ou uma coluna que mudou, aparece como não escolhida. */
  const existente = (uid: string | null, lista_item: { valor: string }[]) => (lista_item.some((item) => item.valor === uid) ? uid : null);

  const alterarCaso = (uid: string, mudanca: Partial<CasoEditado>) =>
    aoAlterar({ ...calculo, lista_caso: lista_caso.map((caso) => (caso.uid === uid ? { ...caso, ...mudanca } : caso)) });

  function mover(indice: number, passo: -1 | 1) {
    const lista_nova = [...lista_caso];

    [lista_nova[indice], lista_nova[indice + passo]] = [lista_nova[indice + passo], lista_nova[indice]];
    aoAlterar({ ...calculo, lista_caso: lista_nova });
  }

  return (
    <Painel
      titulo={`Quando cada opção de ${nomeCampo} aparece`}
      ajuda="Vale o primeiro caso que o registro cumprir, de cima para baixo. A opção muda sozinha quando o registro muda.">
      <ol className="grid gap-2">
        {lista_caso.map(({ uid, opcao, lista_condicao }, indice) => (
          <li key={uid} className="bg-background grid gap-2 rounded-lg border p-2" aria-label={`Caso ${indice + 1}`}>
            <ul className="grid gap-2">
              {lista_condicao.map((condicao, i) => (
                <LinhaCondicaoCalculo
                  key={condicao.uid}
                  condicao={condicao}
                  ligacao={i ? 'e' : 'Se'}
                  lista_coluna={lista_coluna}
                  desabilitado={desabilitado}
                  aoAlterar={(mudanca) =>
                    alterarCaso(uid, { lista_condicao: lista_condicao.map((item) => (item.uid === condicao.uid ? { ...item, ...mudanca } : item)) })
                  }
                  aoRemover={
                    lista_condicao.length > 1
                      ? () => alterarCaso(uid, { lista_condicao: lista_condicao.filter((item) => item.uid !== condicao.uid) })
                      : undefined
                  }
                />
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-12 shrink-0 text-right">mostrar</span>
              <Escolha
                lista_item={lista_escolha}
                valor={existente(opcao, lista_escolha)}
                aoEscolher={(valor) => alterarCaso(uid, { opcao: valor })}
                rotulo={`Opção do caso ${indice + 1}`}
                placeholder="Escolha a opção"
                desabilitado={desabilitado}
                className="max-w-60"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => alterarCaso(uid, { lista_condicao: [...lista_condicao, novaCondicao(lista_coluna)] })}
                disabled={desabilitado || lista_condicao.length >= MAXIMO_CONDICAO_CASO}
                title="O registro precisa cumprir todas as condições do caso">
                <PlusIcon />E também...
              </Button>
              <div className="ml-auto flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => mover(indice, -1)}
                  disabled={desabilitado || !indice}
                  aria-label="Subir caso">
                  <ArrowUpIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => mover(indice, 1)}
                  disabled={desabilitado || indice === lista_caso.length - 1}
                  aria-label="Descer caso">
                  <ArrowDownIcon />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => aoAlterar({ ...calculo, lista_caso: lista_caso.filter((item) => item.uid !== uid) })}
                  disabled={desabilitado || lista_caso.length === 1}
                  aria-label={`Remover caso ${indice + 1}`}>
                  <Trash2Icon />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Senão, mostrar</span>
        <Escolha
          lista_item={[...lista_escolha, { valor: VAZIO, rotulo: 'Deixar vazio' }]}
          valor={senao === null ? VAZIO : existente(senao, lista_escolha)}
          aoEscolher={(valor) => aoAlterar({ ...calculo, senao: valor === VAZIO ? null : valor })}
          rotulo="Opção de quem não cumpre nenhum caso"
          placeholder="Escolha a opção"
          desabilitado={desabilitado}
          className="max-w-60"
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => aoAlterar({ ...calculo, lista_caso: [...lista_caso, novoCaso('', lista_coluna)] })}
          disabled={desabilitado || lista_caso.length >= 50}>
          <PlusIcon />
          Outro caso
        </Button>
      </div>
    </Painel>
  );
}

/** Uma condição: "Se Total pago maior ou igual a coluna Valor". */
function LinhaCondicaoCalculo({
  condicao: { chave, operador, valor, valor2, coluna: outra },
  ligacao,
  lista_coluna,
  desabilitado,
  aoAlterar,
  aoRemover,
}: {
  condicao: CondicaoEditada;
  ligacao: string;
  lista_coluna: ColunaCondicao[];
  desabilitado: boolean;
  aoAlterar: (mudanca: Partial<CondicaoEditada>) => void;
  aoRemover?: () => void;
}) {
  const coluna = lista_coluna.find((item) => item.uid === chave);
  const tipo = coluna?.tipo ?? 'texto';
  const lista_operador = coluna ? listarOperadorCondicao(tipo) : [];
  const valida = lista_operador.includes(operador);
  const lista_comparavel = valida && aceitaOutraColuna(operador) ? lista_coluna.filter((item) => item.uid !== chave && comparaColuna(tipo, item.tipo)) : [];
  const totalValor = valida && !outra ? totalValorOperador(operador) : 0;
  const comum = { desabilitado };

  const entrada = (campo: 'valor' | 'valor2', rotulo: string) => {
    const digitado = { valor, valor2 }[campo];

    if (tipo === 'opcao')
      return (
        <Escolha
          {...comum}
          lista_item={coluna!.lista_opcao.map((opcao, i) => ({ valor: opcao.uid, rotulo: opcao.rotulo || `Opção ${i + 1}`, cor: opcao.cor ?? undefined }))}
          valor={coluna!.lista_opcao.some((opcao) => opcao.uid === digitado) ? digitado : null}
          aoEscolher={(uid) => aoAlterar({ [campo]: uid })}
          rotulo={rotulo}
          placeholder="Escolha a opção"
          className="max-w-60"
        />
      );

    return (
      <Input
        type={ehData(tipo) ? 'date' : 'text'}
        inputMode={ehNumerico(tipo) ? 'decimal' : undefined}
        value={digitado}
        onChange={(e) => aoAlterar({ [campo]: e.target.value })}
        placeholder={rotulo}
        aria-label={rotulo}
        maxLength={255}
        disabled={desabilitado}
        className={cn('h-7', ehData(tipo) ? 'w-36' : ehNumerico(tipo) ? 'w-28' : 'w-44')}
      />
    );
  };

  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span className="w-12 shrink-0 text-right">{ligacao}</span>
      <Escolha
        {...comum}
        lista_item={lista_coluna.map((item) => ({ valor: item.uid, rotulo: item.nome }))}
        valor={coluna?.uid ?? null}
        aoEscolher={(uid) => {
          const novoTipo = lista_coluna.find((item) => item.uid === uid)!.tipo;

          // Trocou de coluna: a condição precisa servir para o novo tipo, e o valor era do antigo.
          if (uid !== chave) aoAlterar({ chave: uid, operador: listarOperadorCondicao(novoTipo)[0], valor: '', valor2: '', coluna: null });
        }}
        rotulo="Coluna"
        placeholder="Escolha a coluna"
        className="max-w-52"
      />
      <Escolha
        {...comum}
        lista_item={lista_operador.map((item) => ({ valor: item, rotulo: ROTULO_OPERADOR_FORMATACAO[item] }))}
        valor={valida ? operador : null}
        aoEscolher={(novo) => aoAlterar({ operador: novo, coluna: aceitaOutraColuna(novo) ? outra : null })}
        rotulo="Condição"
        placeholder="Escolha a condição"
      />
      {lista_comparavel.length > 0 && (
        <Escolha
          {...comum}
          lista_item={[{ valor: VALOR_FIXO, rotulo: 'o valor' }, ...lista_comparavel.map((item) => ({ valor: item.uid, rotulo: `a coluna ${item.nome}` }))]}
          valor={!outra ? VALOR_FIXO : lista_comparavel.some((item) => item.uid === outra) ? outra : null}
          aoEscolher={(escolha) => aoAlterar({ coluna: escolha === VALOR_FIXO ? null : escolha })}
          rotulo="Comparar com"
          placeholder="Escolha a coluna"
          className="max-w-60"
        />
      )}
      {totalValor >= 1 && entrada('valor', totalValor === 2 ? 'De' : 'Valor')}
      {totalValor === 2 && (
        <>
          <span className="text-muted-foreground">e</span>
          {entrada('valor2', 'Até')}
        </>
      )}
      {aoRemover && (
        <Button type="button" variant="ghost" size="icon-sm" onClick={aoRemover} disabled={desabilitado} aria-label="Remover condição" className="ml-auto">
          <XIcon />
        </Button>
      )}
    </li>
  );
}
