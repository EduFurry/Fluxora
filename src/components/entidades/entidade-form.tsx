'use client';

import { criarEntidade, editarEntidade } from '@/app/actions/entidades';
import {
  type CalculoEditado,
  type ColunaCondicao,
  editarCalculo,
  EditorCondicional,
  EditorSoma,
  type FonteSoma,
  novaSoma,
  novoCondicional,
} from '@/components/entidades/editor-calculo';
import { EditorOpcao, novaOpcao, type OpcaoEditada } from '@/components/entidades/editor-opcao';
import { Escolha } from '@/components/registros/escolha';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { aceitaCondicao } from '@/lib/calculos';
import type { Calculo } from '@/lib/schemas/calculos';
import {
  aceitaIndice,
  ehNumerico,
  FORMATO_PADRAO,
  type FormatoCampo,
  LISTA_TIPO_CAMPO,
  LISTA_TIPO_NUMERICO,
  listarOpcao,
  MAXIMO_CASA_DECIMAL,
  ROTULO_TIPO_CAMPO,
  type TipoCampo,
} from '@/lib/schemas/entidades';
import { cn } from '@/lib/utils_shadcn';
import { LoaderCircle, LockIcon, PlusIcon, Trash2Icon, Undo2Icon } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

/** Campo já salvo, para abrir o formulário em modo de edição. */
export type CampoExistente = {
  id: string;
  chave: string;
  nome: string;
  tipo: TipoCampo;
  obrigatorio: boolean;
  unico: boolean;
  indexado: boolean;
  formato: FormatoCampo;
  calculo: Calculo | null;
  Entidade_destino_id: string | null;
  totalValor: number;
};

export type EntidadeExistente = { id: string; nome: string; descricao: string; lista_campo: CampoExistente[] };

type Campo = {
  /** Nos campos já salvos, a chave: é por ela que as condições salvas os citam. */
  uid: string;
  /** Presente nos campos já salvos. */
  id?: string;
  nome: string;
  tipo: TipoCampo;
  obrigatorio: boolean;
  unico: boolean;
  indexado: boolean;
  formato: FormatoCampo;
  /** Opções em edição, nas listas de opções. */
  lista_opcao: OpcaoEditada[];
  /** `null` = as pessoas preenchem o campo. */
  calculo: CalculoEditado | null;
  Entidade_destino_id: string | null;
  /** Registros com valor (ou vínculos) neste campo, nos campos já salvos. */
  totalValor: number;
  /** Campo salvo marcado para exclusão (ocultação) ao salvar. */
  excluir: boolean;
};

type Destino = { id: string; nome: string; area: string };

const lista_opcao_tipo = LISTA_TIPO_CAMPO.map((tipo) => ({ value: tipo, label: ROTULO_TIPO_CAMPO[tipo] }));

const novoCampo = (): Campo => ({
  uid: crypto.randomUUID(),
  nome: '',
  tipo: 'texto',
  obrigatorio: false,
  unico: false,
  indexado: false,
  formato: FORMATO_PADRAO,
  lista_opcao: [],
  calculo: null,
  Entidade_destino_id: null,
  totalValor: 0,
  excluir: false,
});

const plural = (total: number, singular: string, plural: string) => `${total} ${total === 1 ? singular : plural}`;

type Props = {
  areaId: string;
  lista_destino: Destino[];
  /** O que os campos calculados podem somar: objetos de outras entidades que apontam para esta. */
  lista_fonte?: FonteSoma[];
  entidade?: EntidadeExistente;
};

/** Cria uma entidade ou, recebendo `entidade`, edita a estrutura de uma existente. */
export function EntidadeForm({ areaId, lista_destino, lista_fonte = [], entidade }: Props) {
  const [nome, setNome] = useState(entidade?.nome ?? '');
  const [descricao, setDescricao] = useState(entidade?.descricao ?? '');
  const [lista_campo, setListaCampo] = useState<Campo[]>(() => {
    const tipoPorChave = new Map(entidade?.lista_campo.map((campo) => [campo.chave, campo.tipo]));

    return (
      entidade?.lista_campo.map(({ chave, ...campo }) => ({
        ...campo,
        uid: chave,
        excluir: false,
        lista_opcao: listarOpcao(campo.formato).map(({ valor, rotulo, cor = null }) => ({ uid: valor, chave: valor, rotulo, cor })),
        calculo: editarCalculo(campo.calculo, tipoPorChave),
      })) ?? [novoCampo()]
    );
  });
  const [salvando, startTransition] = useTransition();

  const lista_opcao_destino = lista_destino.map((destino) => ({ value: destino.id, label: `${destino.nome} (${destino.area})` }));
  const lista_campo_ativo = lista_campo.filter((campo) => !campo.excluir);
  const original = new Map(entidade?.lista_campo.map((campo) => [campo.id, campo]));
  /** O que as condições podem olhar, com o nome de cada campo mesmo antes de ele ser digitado. */
  const lista_coluna_condicao = lista_campo.flatMap(({ uid, nome, tipo, calculo, lista_opcao, excluir }, i): ColunaCondicao[] =>
    !excluir && aceitaCondicao({ tipo, calculo }) ? [{ uid, nome: nome.trim() || `Campo ${i + 1}`, tipo, somada: calculo?.tipo === 'soma', lista_opcao }] : []
  );

  function alterarCampo(uid: string, alteracao: Partial<Campo>) {
    setListaCampo((lista_atual) => lista_atual.map((campo) => (campo.uid === uid ? { ...campo, ...alteracao } : campo)));
  }

  // Campo novo some da lista; campo salvo fica marcado (pode desfazer até salvar).
  function removerCampo(campo: Campo) {
    if (campo.id) alterarCampo(campo.uid, { excluir: true });
    else setListaCampo((lista_atual) => lista_atual.filter((item) => item.uid !== campo.uid));
  }

  /** Alguém preenche o campo, ou o valor sai de uma conta? */
  function trocarPreenchimento(campo: Campo, calculado: boolean) {
    if (calculado === !!campo.calculo) return;
    if (!calculado) return alterarCampo(campo.uid, { calculo: null });
    // O servidor também recusa. Aqui, a pessoa fica sabendo antes de montar a conta.
    if (campo.totalValor && !original.get(campo.id!)?.calculo)
      return void toast.error(`"${campo.nome}" já tem valores preenchidos, que se perderiam. Crie um campo novo para o cálculo.`);

    alterarCampo(campo.uid, {
      calculo:
        campo.tipo === 'opcao'
          ? novoCondicional(
              campo.lista_opcao,
              lista_coluna_condicao.filter((coluna) => coluna.uid !== campo.uid)
            )
          : novaSoma(lista_fonte),
    });
  }

  function salvar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();

    const definicao = ({ id, uid, nome, tipo, obrigatorio, unico, indexado, formato, lista_opcao, calculo, Entidade_destino_id }: Campo) => ({
      id,
      uid,
      nome,
      tipo,
      obrigatorio,
      unico,
      indexado,
      formato,
      // Linhas deixadas em branco não viram opções. As salvas vão mesmo vazias: apagar o texto não é remover.
      lista_opcao: tipo === 'opcao' ? lista_opcao.filter((opcao) => opcao.chave || opcao.rotulo.trim()) : [],
      calculo,
      Entidade_destino_id,
    });

    startTransition(async () => {
      const resultado = entidade
        ? await editarEntidade(entidade.id, {
            nome,
            descricao,
            lista_campo: lista_campo_ativo.map(definicao),
            lista_excluir: lista_campo.filter((campo) => campo.excluir).map((campo) => campo.id!),
          })
        : await criarEntidade({ Espaco_trabalho_id: areaId, nome, descricao, lista_campo: lista_campo_ativo.map(definicao) });

      if (resultado?.erro) toast.error(resultado.erro);
    });
  }

  return (
    <form onSubmit={salvar} className="grid max-w-4xl gap-8">
      <section className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="entidade-nome">Nome da entidade</Label>
          <Input
            id="entidade-nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex.: Cliente"
            maxLength={150}
            required
            disabled={salvando}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="entidade-descricao">Descrição (opcional)</Label>
          <Textarea
            id="entidade-descricao"
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="O que esta entidade representa?"
            maxLength={2000}
            disabled={salvando}
          />
        </div>
      </section>

      <section className="grid gap-3">
        <div>
          <h2 className="text-base font-semibold">Campos</h2>
          <p className="text-muted-foreground text-sm">
            {entidade
              ? 'Renomear um campo não afeta os dados: cada campo tem uma identidade própria, independente do nome.'
              : 'Defina as informações que cada registro vai ter.'}
          </p>
          <p className="text-muted-foreground text-sm">
            Campos <strong className="font-medium">únicos</strong> não aceitam o mesmo valor em dois registros (vazios podem se repetir). Campos{' '}
            <strong className="font-medium">indexados</strong> deixam os filtros por eles mais rápidos.
          </p>
        </div>

        <ul className="grid gap-3">
          {lista_campo.map((campo, indice) => {
            const travado = !!campo.id && campo.totalValor > 0;
            // Com valores, só dá para trocar entre os tipos numéricos: o número guardado é o mesmo, muda a exibição.
            const lista_tipo_permitido = travado && ehNumerico(campo.tipo) ? lista_opcao_tipo.filter((opcao) => ehNumerico(opcao.value)) : lista_opcao_tipo;
            const tipoOriginal = campo.id ? original.get(campo.id)?.tipo : undefined;
            const unico = campo.unico && !campo.calculo;
            const nomeCampo = campo.nome.trim() || `campo ${indice + 1}`;

            if (campo.excluir)
              return (
                <li key={campo.uid} className="border-destructive/40 bg-destructive/5 flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium line-through">{campo.nome}</p>
                    <p className="text-muted-foreground text-xs">
                      Será excluído ao salvar: some das telas e dos formulários.
                      {campo.totalValor > 0 && ` Os valores de ${plural(campo.totalValor, 'registro', 'registros')} ficam guardados.`}
                    </p>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={() => alterarCampo(campo.uid, { excluir: false })} disabled={salvando}>
                    <Undo2Icon />
                    Desfazer
                  </Button>
                </li>
              );

            return (
              <li key={campo.uid} className="bg-card grid grid-cols-1 gap-3 rounded-xl border p-4 lg:grid-cols-[1fr_12.5rem_6rem_auto] lg:items-start">
                <div className="grid gap-1.5">
                  <Label htmlFor={`campo-nome-${campo.uid}`} className="lg:sr-only">
                    Nome do campo {indice + 1}
                  </Label>
                  <Input
                    id={`campo-nome-${campo.uid}`}
                    value={campo.nome}
                    onChange={(e) => alterarCampo(campo.uid, { nome: e.target.value })}
                    placeholder="Nome do campo, ex.: CPF"
                    maxLength={150}
                    required
                    disabled={salvando}
                  />
                  {campo.id ? (
                    <span className="text-muted-foreground text-xs">
                      {campo.totalValor ? `${plural(campo.totalValor, 'registro', 'registros')} com valor` : 'Nenhum valor cadastrado ainda'}
                    </span>
                  ) : (
                    entidade && <span className="text-xs text-emerald-700 dark:text-emerald-400">Campo novo</span>
                  )}
                </div>

                <div className="grid min-w-0 gap-2">
                  <Select
                    items={lista_opcao_tipo}
                    value={campo.tipo}
                    onValueChange={(tipo) =>
                      alterarCampo(campo.uid, {
                        tipo: tipo as TipoCampo,
                        Entidade_destino_id: tipo === tipoOriginal ? (original.get(campo.id!)?.Entidade_destino_id ?? null) : null,
                        lista_opcao: tipo === 'opcao' && !campo.lista_opcao.length ? [novaOpcao(), novaOpcao()] : campo.lista_opcao,
                        // Uma soma continua valendo entre os tipos numéricos.
                        calculo: ehNumerico(tipo as TipoCampo) && ehNumerico(campo.tipo) ? campo.calculo : null,
                      })
                    }
                    disabled={salvando || (travado && !ehNumerico(campo.tipo))}>
                    <SelectTrigger className="w-full" aria-label={`Tipo do campo ${indice + 1}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {lista_tipo_permitido.map((opcao) => (
                        <SelectItem key={opcao.value} value={opcao.value}>
                          {opcao.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {ehNumerico(campo.tipo) && (
                    <FormatoNumerico campo={campo} indice={indice} desabilitado={salvando} aoAlterar={(formato) => alterarCampo(campo.uid, { formato })} />
                  )}

                  {(ehNumerico(campo.tipo) || campo.tipo === 'opcao') && (
                    <Escolha
                      lista_item={
                        campo.tipo === 'opcao'
                          ? [
                              { valor: 'pessoa', rotulo: 'Escolhida à mão' },
                              { valor: 'calculo', rotulo: 'Definida por condições' },
                            ]
                          : [
                              { valor: 'pessoa', rotulo: 'Digitado à mão' },
                              { valor: 'calculo', rotulo: 'Soma de outra entidade' },
                            ]
                      }
                      valor={campo.calculo ? 'calculo' : 'pessoa'}
                      aoEscolher={(modo) => trocarPreenchimento(campo, modo === 'calculo')}
                      rotulo={`De onde vem o valor do campo ${indice + 1}`}
                      desabilitado={salvando}
                      className="w-full"
                    />
                  )}

                  {campo.tipo === 'relacionamento' &&
                    (lista_opcao_destino.length ? (
                      <Select
                        items={lista_opcao_destino}
                        value={campo.Entidade_destino_id}
                        onValueChange={(destino) => alterarCampo(campo.uid, { Entidade_destino_id: destino as string | null })}
                        disabled={salvando || travado}>
                        <SelectTrigger className="w-full" aria-label={`Entidade relacionada do campo ${indice + 1}`}>
                          <SelectValue placeholder="Qual entidade?" />
                        </SelectTrigger>
                        <SelectContent>
                          {lista_opcao_destino.map((opcao) => (
                            <SelectItem key={opcao.value} value={opcao.value}>
                              {opcao.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-muted-foreground text-xs">Crie outra entidade antes para poder usá-la como objeto.</span>
                    ))}

                  {travado && (
                    <span className="text-muted-foreground flex items-start gap-1 text-xs">
                      <LockIcon className="mt-0.5 size-3 shrink-0" />
                      {campo.tipo === 'relacionamento'
                        ? 'Tipo e entidade travados: há vínculos.'
                        : ehNumerico(campo.tipo)
                          ? `Há valores cadastrados: só muda entre ${LISTA_TIPO_NUMERICO.map((tipo) => ROTULO_TIPO_CAMPO[tipo].toLowerCase()).join(', ')}.`
                          : 'Tipo travado: há valores cadastrados.'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-x-4 lg:flex-col">
                  {/* Ninguém preenche um campo calculado: não há o que exigir nem o que impedir de repetir. */}
                  {!campo.calculo && (
                    <Label className="flex h-8 items-center gap-2 font-normal">
                      <Checkbox
                        checked={campo.obrigatorio}
                        onCheckedChange={(marcado) => alterarCampo(campo.uid, { obrigatorio: marcado })}
                        disabled={salvando}
                      />
                      Obrigatório
                    </Label>
                  )}
                  {aceitaIndice(campo.tipo) && !campo.calculo && (
                    <Label className="flex h-8 items-center gap-2 font-normal">
                      <Checkbox checked={campo.unico} onCheckedChange={(marcado) => alterarCampo(campo.uid, { unico: marcado })} disabled={salvando} />
                      Único
                    </Label>
                  )}
                  {aceitaIndice(campo.tipo) && (
                    <Label className="flex h-8 items-center gap-2 font-normal" title={unico ? 'Campos únicos são sempre indexados' : undefined}>
                      <Checkbox
                        checked={campo.indexado || unico}
                        onCheckedChange={(marcado) => alterarCampo(campo.uid, { indexado: marcado })}
                        disabled={salvando || unico}
                      />
                      Indexado
                    </Label>
                  )}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn(campo.id && 'hover:text-destructive')}
                  onClick={() => removerCampo(campo)}
                  disabled={salvando || lista_campo_ativo.length === 1}
                  aria-label={`${campo.id ? 'Excluir' : 'Remover'} campo ${indice + 1}`}
                  title={campo.id ? 'Excluir campo (os valores ficam guardados)' : 'Remover campo'}>
                  <Trash2Icon />
                </Button>

                {campo.tipo === 'opcao' && (
                  <EditorOpcao
                    lista_opcao={campo.lista_opcao}
                    nomeCampo={nomeCampo}
                    emUso={campo.totalValor > 0}
                    calculado={!!campo.calculo}
                    desabilitado={salvando}
                    aoAlterar={(lista_opcao) => alterarCampo(campo.uid, { lista_opcao })}
                  />
                )}
                {campo.calculo?.tipo === 'soma' && (
                  <EditorSoma
                    calculo={campo.calculo}
                    lista_fonte={lista_fonte}
                    nomeCampo={nomeCampo}
                    entidadeNova={!entidade}
                    desabilitado={salvando}
                    aoAlterar={(calculo) => alterarCampo(campo.uid, { calculo })}
                  />
                )}
                {campo.calculo?.tipo === 'condicao' && (
                  <EditorCondicional
                    calculo={campo.calculo}
                    lista_opcao={campo.lista_opcao}
                    lista_coluna={lista_coluna_condicao}
                    nomeCampo={nomeCampo}
                    desabilitado={salvando}
                    aoAlterar={(calculo) => alterarCampo(campo.uid, { calculo })}
                  />
                )}
              </li>
            );
          })}
        </ul>

        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          onClick={() => setListaCampo((lista_atual) => [...lista_atual, novoCampo()])}
          disabled={salvando}>
          <PlusIcon />
          Adicionar campo
        </Button>
      </section>

      <div className="flex gap-2 border-t pt-6">
        <Button type="submit" disabled={salvando}>
          {salvando && <LoaderCircle className="animate-spin" />}
          {entidade ? 'Salvar alterações' : 'Criar entidade'}
        </Button>
        <Link
          href={entidade ? `/dashboard/areas/${areaId}/entidades/${entidade.id}` : `/dashboard/areas/${areaId}`}
          className={buttonVariants({ variant: 'outline' })}>
          Cancelar
        </Link>
      </div>
    </form>
  );
}

/** Como o número é exibido na tabela, nos formulários e na exportação. Não altera os valores guardados. */
function FormatoNumerico({
  campo,
  indice,
  desabilitado,
  aoAlterar,
}: {
  campo: Campo;
  indice: number;
  desabilitado: boolean;
  aoAlterar: (formato: FormatoCampo) => void;
}) {
  const automatico = campo.tipo === 'moeda' ? '2 casas decimais' : 'Casas automáticas';

  return (
    <>
      {/* {campo.tipo === 'moeda' && (
        <Escolha
          itens={MOEDAS.map((moeda) => ({ valor: moeda, rotulo: ROTULOS_MOEDA[moeda] }))}
          valor={campo.formato.moeda}
          aoEscolher={(moeda) => aoAlterar({ ...campo.formato, moeda })}
          rotulo={`Moeda do campo ${indice + 1}`}
          desabilitado={desabilitado}
          className="w-full"
        />
      )} */}
      <Escolha
        lista_item={[
          { valor: 'auto', rotulo: automatico },
          ...Array.from({ length: MAXIMO_CASA_DECIMAL + 1 }, (_, casas) => ({
            valor: String(casas),
            rotulo: casas === 0 ? 'Sem casas decimais' : `${casas} ${casas === 1 ? 'casa decimal' : 'casas decimais'}`,
          })).filter(({ rotulo }) => rotulo !== automatico),
        ]}
        valor={campo.formato.casas === null || (campo.tipo === 'moeda' && campo.formato.casas === 2) ? 'auto' : String(campo.formato.casas)}
        aoEscolher={(casas) => aoAlterar({ ...campo.formato, casas: casas === 'auto' ? null : Number(casas) })}
        rotulo={`Casas decimais do campo ${indice + 1}`}
        desabilitado={desabilitado}
        className="w-full"
      />
    </>
  );
}
