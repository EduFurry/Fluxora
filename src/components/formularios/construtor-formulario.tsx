'use client';

import { criarFormulario, editarFormulario } from '@/app/actions/formularios';
import { PreviaCampo } from '@/components/formularios/previa-campo';
import { RegrasCampo, ValorPadrao } from '@/components/formularios/regras-campo';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ROTULO_TIPO_CAMPO, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { CLASSE_LARGURA, LISTA_LARGURA, maiorLargura, ROTULO_LARGURA, TOTAL_COLUNA_GRADE, type Largura } from '@/lib/schemas/formularios';
import { type Atributo, type RegraValor } from '@/lib/schemas/regras';
import { cn } from '@/lib/utils_shadcn';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangleIcon, CalculatorIcon, GripVerticalIcon, LoaderCircle, MousePointerClickIcon, PlusIcon, RowsIcon, XIcon } from 'lucide-react';
import Link from 'next/link';
import { useId, useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';

export type CampoDisponivel = {
  id: string;
  nome: string;
  tipo: TipoCampo;
  obrigatorio: boolean;
  /** O valor sai de uma conta: no formulário, só pode ser lido. */
  calculado: boolean;
  destino: string | null;
  formato: FormatoCampo;
  /** Atributos do objeto que podem ser usados em regras (só em relacionamentos). */
  lista_atributo: Atributo[];
};

export type EntidadeDisponivel = { id: string; nome: string; lista_campo: CampoDisponivel[] };

export type ItemLayout = {
  campoId: string;
  largura: Largura;
  rotulo: string;
  placeholder: string;
  descricao: string;
  obrigatorio: boolean;
  /** Valor padrão como se digita ('' = nenhum); datas aceitam `hoje+N` e data e hora, `agora`. */
  padrao: string;
  lista_regra: RegraValor[];
};

/** Formulário já salvo, para abrir o construtor em modo de edição. */
export type FormularioInicial = { id: string; nome: string; descricao: string; entidadeId: string; lista_linha: ItemLayout[][] };

type Linha = { id: string; lista_item: ItemLayout[] };

// IDs usados pelo dnd-kit para diferenciar campos e áreas de soltura.
const ID_DISPONIVEL = 'disponiveis';
const ID_NOVA_LINHA = 'nova-linha';
const idCampo = (campoId: string) => `campo:${campoId}`;
const idLinha = (linhaId: string) => `linha:${linhaId}`;

const lista_opcao_largura = LISTA_LARGURA.map((largura) => ({ value: largura, label: ROTULO_LARGURA[largura] }));

const espacoOcupado = (linha: Linha) => linha.lista_item.reduce((total, item) => total + item.largura, 0);

/** Prioriza o campo sob o ponteiro; se não houver, a linha/área; por último, o que estiver mais perto. */
const detectarColisao: CollisionDetection = (args) => {
  const lista_colisao = pointerWithin(args);
  const campo = lista_colisao.find((colisao) => String(colisao.id).startsWith('campo:'));

  if (campo) return [campo];
  if (lista_colisao.length) return [lista_colisao[0]];

  return rectIntersection(args);
};

type Props = { areaId: string; lista_entidade: EntidadeDisponivel[]; entidadeInicial?: string; formulario?: FormularioInicial };

/** Construtor de formulários: cria um novo ou, recebendo `formulario`, edita um existente. */
export function ConstrutorFormulario({ areaId, lista_entidade, entidadeInicial, formulario }: Props) {
  const dndId = useId();
  const editando = !!formulario;
  const [nome, setNome] = useState(formulario?.nome ?? '');
  const [descricao, setDescricao] = useState(formulario?.descricao ?? '');
  const [entidadeId, setEntidadeId] = useState<string | null>(
    formulario?.entidadeId ?? entidadeInicial ?? (lista_entidade.length === 1 ? lista_entidade[0].id : null)
  );
  // IDs determinísticos nas linhas iniciais, para o HTML do servidor e do cliente coincidirem.
  const [lista_linha, setListaLinha] = useState<Linha[]>(
    () => formulario?.lista_linha.map((lista_item, indice) => ({ id: `inicial-${indice}`, lista_item })) ?? []
  );
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [salvando, startTransition] = useTransition();

  const lista_sensor = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const entidade = lista_entidade.find((item) => item.id === entidadeId) ?? null;
  const campoPorId = useMemo(() => new Map(entidade?.lista_campo.map((campo) => [campo.id, campo])), [entidade]);
  const lista_id_layout = new Set(lista_linha.flatMap((linha) => linha.lista_item.map((item) => item.campoId)));
  const lista_disponivel = entidade?.lista_campo.filter((campo) => !lista_id_layout.has(campo.id)) ?? [];
  const lista_obrigatorio_faltante = lista_disponivel.filter((campo) => campo.obrigatorio);
  const itemSelecionado = lista_linha.flatMap((linha) => linha.lista_item).find((item) => item.campoId === selecionado) ?? null;

  const novoItem = (campo: CampoDisponivel, largura: Largura): ItemLayout => ({
    campoId: campo.id,
    largura,
    rotulo: campo.nome,
    placeholder: '',
    descricao: '',
    obrigatorio: campo.obrigatorio,
    padrao: '',
    lista_regra: [],
  });

  const novaLinha = (lista_item: ItemLayout[]): Linha => ({ id: crypto.randomUUID(), lista_item });

  function trocarEntidade(id: string | null) {
    if (id === entidadeId) return;
    if (lista_linha.length && !window.confirm('Trocar a entidade remove os campos já colocados no formulário. Continuar?')) return;

    setEntidadeId(id);
    setListaLinha([]);
    setSelecionado(null);
  }

  function adicionarNovaLinha(campo: CampoDisponivel) {
    setListaLinha((lista_atual) => [...lista_atual, novaLinha([novoItem(campo, 12)])]);
    setSelecionado(campo.id);
  }

  function adicionarTodos() {
    setListaLinha((lista_atual) => [...lista_atual, ...lista_disponivel.map((campo) => novaLinha([novoItem(campo, 12)]))]);
  }

  function removerCampo(campoId: string) {
    setListaLinha((lista_atual) =>
      lista_atual
        .map((linha) => ({ ...linha, lista_item: linha.lista_item.filter((item) => item.campoId !== campoId) }))
        .filter((linha) => linha.lista_item.length)
    );
    if (selecionado === campoId) setSelecionado(null);
  }

  function alterarItem(campoId: string, alteracao: Partial<ItemLayout>) {
    setListaLinha((lista_atual) =>
      lista_atual.map((linha) => ({ ...linha, lista_item: linha.lista_item.map((item) => (item.campoId === campoId ? { ...item, ...alteracao } : item)) }))
    );
  }

  function aoComecarArrastar(evento: DragStartEvent) {
    setArrastando(String(evento.active.id).slice('campo:'.length));
  }

  function aoSoltar({ active, over }: DragEndEvent) {
    setArrastando(null);

    if (!over) return;

    const campoId = String(active.id).slice('campo:'.length);
    const destinoId = String(over.id);
    const campo = campoPorId.get(campoId);

    if (!campo) return;

    const linhaOrigem = lista_linha.find((linha) => linha.lista_item.some((item) => item.campoId === campoId)) ?? null;
    const itemAtual = linhaOrigem?.lista_item.find((item) => item.campoId === campoId) ?? novoItem(campo, 12);

    // Soltou na lista de campos: tira do formulário.
    if (destinoId === ID_DISPONIVEL || (destinoId.startsWith('campo:') && !lista_id_layout.has(destinoId.slice(6)))) {
      if (linhaOrigem) removerCampo(campoId);
      return;
    }

    // Soltou na área "nova linha": cria uma linha só com este campo, em largura inteira.
    if (destinoId === ID_NOVA_LINHA) {
      setListaLinha((lista_atual) => [
        ...lista_atual
          .map((linha) => ({ ...linha, lista_item: linha.lista_item.filter((item) => item.campoId !== campoId) }))
          .filter((linha) => linha.lista_item.length),
        novaLinha([{ ...itemAtual, largura: 12 }]),
      ]);
      setSelecionado(campoId);
      return;
    }

    // Soltou numa linha ou sobre outro campo: descobre a linha e a posição.
    const linhaDestino = destinoId.startsWith('linha:')
      ? lista_linha.find((linha) => idLinha(linha.id) === destinoId)
      : lista_linha.find((linha) => linha.lista_item.some((item) => idCampo(item.campoId) === destinoId));

    if (!linhaDestino) return;

    const indiceSobre = linhaDestino.lista_item.findIndex((item) => idCampo(item.campoId) === destinoId);

    if (linhaOrigem?.id === linhaDestino.id) {
      const indiceAtual = linhaDestino.lista_item.findIndex((item) => item.campoId === campoId);
      const novoIndice = indiceSobre === -1 ? linhaDestino.lista_item.length - 1 : indiceSobre;

      setListaLinha((lista_atual) =>
        lista_atual.map((linha) => (linha.id === linhaDestino.id ? { ...linha, lista_item: arrayMove(linha.lista_item, indiceAtual, novoIndice) } : linha))
      );
      return;
    }

    const espacoLivre = TOTAL_COLUNA_GRADE - espacoOcupado(linhaDestino);
    const largura = itemAtual.largura <= espacoLivre ? itemAtual.largura : maiorLargura(espacoLivre);

    if (!largura) {
      toast.error('Não há espaço nesta linha. Diminua um campo ou solte em "Nova linha".');
      return;
    }

    const indiceInsercao = indiceSobre === -1 ? linhaDestino.lista_item.length : indiceSobre;

    setListaLinha((lista_atual) =>
      lista_atual
        .map((linha) => {
          const lista_item = linha.lista_item.filter((item) => item.campoId !== campoId);

          if (linha.id === linhaDestino.id) lista_item.splice(indiceInsercao, 0, { ...itemAtual, largura });

          return { ...linha, lista_item };
        })
        .filter((linha) => linha.lista_item.length)
    );
    setSelecionado(campoId);
  }

  function salvar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();

    if (!entidade) return void toast.error('Escolha a entidade do formulário.');
    if (lista_obrigatorio_faltante.length)
      return void toast.error(`Coloque no formulário os campos obrigatórios: ${lista_obrigatorio_faltante.map((campo) => campo.nome).join(', ')}.`);

    const dados = {
      Entidade_id: entidade.id,
      nome,
      descricao,
      lista_linha: lista_linha.map((linha) =>
        linha.lista_item.map((item) => ({
          Campo_entidade_id: item.campoId,
          largura: item.largura,
          // Rótulo igual ao nome do campo não é gravado: assim acompanha renomeações do campo.
          rotulo: item.rotulo.trim() === campoPorId.get(item.campoId)?.nome ? '' : item.rotulo,
          placeholder: item.placeholder,
          descricao: item.descricao,
          obrigatorio: item.obrigatorio,
          config: { padrao: item.padrao, regras: item.lista_regra },
        }))
      ),
    };

    startTransition(async () => {
      const resultado = formulario ? await editarFormulario(formulario.id, dados) : await criarFormulario(dados);

      if (resultado?.erro) toast.error(resultado.erro);
    });
  }

  const campoArrastado = arrastando ? campoPorId.get(arrastando) : null;
  const itemArrastado = arrastando ? lista_linha.flatMap((linha) => linha.lista_item).find((item) => item.campoId === arrastando) : null;

  return (
    <form onSubmit={salvar} className="grid gap-6">
      <section className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="formulario-nome">Nome do formulário</Label>
          <Input
            id="formulario-nome"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Ex.: Cadastro de cliente"
            maxLength={150}
            required
            disabled={salvando}
          />
        </div>
        <div className="grid gap-2">
          <Label>Entidade</Label>
          <Select
            items={lista_entidade.map((item) => ({ value: item.id, label: item.nome }))}
            value={entidadeId}
            onValueChange={(valor) => trocarEntidade(valor as string | null)}
            disabled={salvando || editando}>
            <SelectTrigger className="w-full" aria-label="Entidade do formulário">
              <SelectValue placeholder="Escolha a entidade..." />
            </SelectTrigger>
            <SelectContent>
              {lista_entidade.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.nome}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {editando && <p className="text-muted-foreground text-xs">A entidade de um formulário salvo não pode ser trocada.</p>}
        </div>
        <div className="grid gap-2 md:col-span-2">
          <Label htmlFor="formulario-descricao">Descrição (opcional)</Label>
          <Textarea
            id="formulario-descricao"
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="Aparece no topo do formulário, para orientar quem preenche."
            maxLength={2000}
            className="min-h-14"
            disabled={salvando}
          />
        </div>
      </section>

      {!entidade ? (
        <div className="text-muted-foreground rounded-xl border border-dashed p-10 text-center text-sm">Escolha uma entidade para montar o formulário.</div>
      ) : (
        <DndContext
          id={dndId}
          sensors={lista_sensor}
          collisionDetection={detectarColisao}
          onDragStart={aoComecarArrastar}
          onDragEnd={aoSoltar}
          onDragCancel={() => setArrastando(null)}>
          <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_18rem]">
            {/* Campos da entidade ainda fora do formulário */}
            <ListaDisponiveis lista_campo={lista_disponivel} aoAdicionar={adicionarNovaLinha} aoAdicionarTodos={adicionarTodos} desabilitado={salvando} />

            {/* Prévia ao vivo do formulário */}
            <section className="bg-muted/30 grid gap-3 rounded-xl border p-4" aria-label="Prévia do formulário">
              <div>
                <h2 className="text-lg font-semibold">{nome.trim() || 'Formulário sem nome'}</h2>
                {descricao.trim() && <p className="text-muted-foreground text-sm">{descricao}</p>}
              </div>

              {lista_linha.map((linha) => (
                <LinhaFormulario key={linha.id} linha={linha}>
                  {linha.lista_item.map((item) => {
                    const campo = campoPorId.get(item.campoId)!;

                    return (
                      <CampoNoFormulario
                        key={item.campoId}
                        item={item}
                        campo={campo}
                        espacoLivre={TOTAL_COLUNA_GRADE - espacoOcupado(linha)}
                        selecionado={selecionado === item.campoId}
                        aoSelecionar={() => setSelecionado(item.campoId)}
                        aoAlterar={(alteracao) => alterarItem(item.campoId, alteracao)}
                        aoRemover={() => removerCampo(item.campoId)}
                      />
                    );
                  })}
                </LinhaFormulario>
              ))}

              <AreaNovaLinha vazia={!lista_linha.length} />
            </section>

            {/* Propriedades do campo selecionado */}
            <PainelPropriedades
              item={itemSelecionado}
              campo={itemSelecionado ? campoPorId.get(itemSelecionado.campoId)! : null}
              espacoLivre={itemSelecionado ? TOTAL_COLUNA_GRADE - espacoOcupado(lista_linha.find((linha) => linha.lista_item.includes(itemSelecionado))!) : 0}
              aoAlterar={(alteracao) => itemSelecionado && alterarItem(itemSelecionado.campoId, alteracao)}
              aoRemover={() => itemSelecionado && removerCampo(itemSelecionado.campoId)}
            />
          </div>

          <DragOverlay dropAnimation={null}>
            {campoArrastado && (
              <div className="bg-background ring-primary/40 grid w-64 gap-1.5 rounded-lg p-3 shadow-lg ring-2">
                <span className="text-sm font-medium">{itemArrastado?.rotulo || campoArrastado.nome}</span>
                <PreviaCampo tipo={campoArrastado.tipo} destino={campoArrastado.destino} formato={campoArrastado.formato} />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      {lista_obrigatorio_faltante.length > 0 && (
        <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangleIcon className="size-4 shrink-0" />
          Campos obrigatórios ainda fora do formulário: {lista_obrigatorio_faltante.map((campo) => campo.nome).join(', ')}.
        </p>
      )}

      <div className="flex gap-2 border-t pt-6">
        <Button type="submit" disabled={salvando || !entidade}>
          {salvando && <LoaderCircle className="animate-spin" />}
          {editando ? 'Salvar alterações' : 'Criar formulário'}
        </Button>
        <Link href={`/dashboard/areas/${areaId}/formularios`} className={buttonVariants({ variant: 'outline' })}>
          Cancelar
        </Link>
      </div>
    </form>
  );
}

function ListaDisponiveis({
  lista_campo,
  aoAdicionar,
  aoAdicionarTodos,
  desabilitado,
}: {
  lista_campo: CampoDisponivel[];
  aoAdicionar: (campo: CampoDisponivel) => void;
  aoAdicionarTodos: () => void;
  desabilitado: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: ID_DISPONIVEL });

  return (
    <aside ref={setNodeRef} className={cn('bg-card grid gap-3 rounded-xl border p-3 transition-colors', isOver && 'border-destructive/50 bg-destructive/5')}>
      <div>
        <h2 className="text-sm font-semibold">Campos da entidade</h2>
        <p className="text-muted-foreground text-xs">Arraste para a prévia. Solte aqui para tirar do formulário.</p>
      </div>

      {lista_campo.length ? (
        <>
          <ul className="grid gap-1.5">
            {lista_campo.map((campo) => (
              <CampoDisponivelItem key={campo.id} campo={campo} aoAdicionar={() => aoAdicionar(campo)} desabilitado={desabilitado} />
            ))}
          </ul>
          {lista_campo.length > 1 && (
            <Button type="button" variant="ghost" size="sm" onClick={aoAdicionarTodos} disabled={desabilitado}>
              <RowsIcon />
              Adicionar todos
            </Button>
          )}
        </>
      ) : (
        <p className="text-muted-foreground py-4 text-center text-xs">Todos os campos já estão no formulário.</p>
      )}
    </aside>
  );
}

function CampoDisponivelItem({ campo, aoAdicionar, desabilitado }: { campo: CampoDisponivel; aoAdicionar: () => void; desabilitado: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: idCampo(campo.id), disabled: desabilitado });

  return (
    <li ref={setNodeRef} className={cn('bg-background flex items-center gap-2 rounded-lg border py-1.5 pr-1 pl-2 text-sm', isDragging && 'opacity-40')}>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground flex min-w-0 flex-1 cursor-grab touch-none items-center gap-2 text-left active:cursor-grabbing"
        aria-label={`Arrastar ${campo.nome}`}
        {...attributes}
        {...listeners}>
        <GripVerticalIcon className="size-4 shrink-0" />
        <span className="min-w-0">
          <span className="text-foreground block truncate">
            {campo.nome}
            {campo.obrigatorio && <span className="text-destructive"> *</span>}
          </span>
          <span className="block truncate text-xs">{ROTULO_TIPO_CAMPO[campo.tipo]}</span>
        </span>
      </button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        onClick={aoAdicionar}
        disabled={desabilitado}
        aria-label={`Adicionar ${campo.nome} em uma nova linha`}>
        <PlusIcon />
      </Button>
    </li>
  );
}

function LinhaFormulario({ linha, children }: { linha: Linha; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: idLinha(linha.id) });

  return (
    <SortableContext items={linha.lista_item.map((item) => idCampo(item.campoId))} strategy={rectSortingStrategy}>
      <div
        ref={setNodeRef}
        className={cn(
          'grid grid-cols-1 gap-3 rounded-lg border border-transparent p-1.5 transition-colors md:grid-cols-12',
          isOver ? 'border-primary/40 bg-primary/5' : 'hover:border-border border-dashed'
        )}>
        {children}
      </div>
    </SortableContext>
  );
}

function CampoNoFormulario({
  item,
  campo,
  espacoLivre,
  selecionado,
  aoSelecionar,
  aoAlterar,
  aoRemover,
}: {
  item: ItemLayout;
  campo: CampoDisponivel;
  espacoLivre: number;
  selecionado: boolean;
  aoSelecionar: () => void;
  aoAlterar: (alteracao: Partial<ItemLayout>) => void;
  aoRemover: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: idCampo(item.campoId) });

  // O card ocupa exatamente a fração escolhida (`min-w-0` impede que o conteúdo alargue a coluna da grade).
  // Ferramentas (mover, largura, remover) ficam numa barra própria; o rótulo vem em seguida, com a
  // largura toda do card, quebrando linha quando é longo — como ficará no formulário de verdade.
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onClick={aoSelecionar}
      className={cn(
        'bg-background relative grid min-w-0 content-start gap-1.5 rounded-lg border px-2.5 pt-1 pb-2.5 transition-shadow',
        CLASSE_LARGURA[item.largura],
        selecionado ? 'ring-primary/50 border-primary/50 ring-2' : 'hover:border-foreground/20',
        isDragging && 'opacity-40'
      )}>
      <div className="-mx-1.5 flex min-w-0 items-center gap-0.5">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground cursor-grab touch-none rounded p-0.5 active:cursor-grabbing"
          aria-label={`Mover ${item.rotulo || campo.nome}`}
          {...attributes}
          {...listeners}>
          <GripVerticalIcon className="size-4" />
        </button>
        <span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{ROTULO_TIPO_CAMPO[campo.tipo]}</span>
        <SeletorLargura largura={item.largura} espacoLivre={espacoLivre} aoAlterar={(largura) => aoAlterar({ largura })} compacto />
        <Button type="button" variant="ghost" size="icon-xs" onClick={aoRemover} aria-label={`Tirar ${campo.nome} do formulário`}>
          <XIcon />
        </Button>
      </div>

      <div className="flex min-w-0 items-start gap-0.5">
        {/* O rótulo é editável direto na prévia: o que se vê é o que será exibido. */}
        <textarea
          rows={1}
          value={item.rotulo}
          onChange={(e) => aoAlterar({ rotulo: e.target.value.replace(/\n/g, ' ') })}
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          onFocus={aoSelecionar}
          placeholder={campo.nome}
          maxLength={150}
          aria-label={`Rótulo de ${campo.nome}`}
          className="focus-visible:bg-muted placeholder:text-muted-foreground w-full min-w-0 resize-none rounded bg-transparent px-0.5 text-sm leading-snug font-medium wrap-break-word outline-none field-sizing-content"
        />
        {(campo.obrigatorio || item.obrigatorio) && <span className="text-destructive text-sm leading-snug">*</span>}
      </div>

      <PreviaCampo
        tipo={campo.tipo}
        placeholder={item.placeholder}
        destino={campo.destino}
        formato={campo.formato}
        padrao={item.padrao}
        calculado={campo.calculado}
      />
      {item.descricao.trim() && <p className="text-muted-foreground text-xs wrap-break-word">{item.descricao}</p>}
    </div>
  );
}

function SeletorLargura({
  largura,
  espacoLivre,
  aoAlterar,
  compacto,
}: {
  largura: Largura;
  espacoLivre: number;
  aoAlterar: (largura: Largura) => void;
  compacto?: boolean;
}) {
  return (
    <Select items={lista_opcao_largura} value={largura} onValueChange={(valor) => valor && aoAlterar(valor as Largura)}>
      <SelectTrigger
        size="sm"
        className={cn(compacto && 'hidden h-6! shrink-0 gap-0.5 px-1.5 text-xs md:flex [&_svg]:size-3!')}
        aria-label="Largura do campo"
        onClick={(e) => e.stopPropagation()}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {lista_opcao_largura.map((opcao) => (
          // Só larguras que cabem no espaço livre da linha (somando a largura atual do campo).
          <SelectItem key={opcao.value} value={opcao.value} disabled={opcao.value > espacoLivre + largura}>
            {opcao.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function AreaNovaLinha({ vazia }: { vazia: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: ID_NOVA_LINHA });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        'text-muted-foreground flex items-center justify-center gap-2 rounded-lg border-2 border-dashed text-center text-sm transition-colors',
        vazia ? 'min-h-40 p-6' : 'p-3',
        isOver && 'border-primary/50 bg-primary/5 text-foreground'
      )}>
      <PlusIcon className="size-4" />
      {vazia ? 'Arraste campos para cá para montar o formulário' : 'Solte aqui para criar uma nova linha'}
    </div>
  );
}

function PainelPropriedades({
  item,
  campo,
  espacoLivre,
  aoAlterar,
  aoRemover,
}: {
  item: ItemLayout | null;
  campo: CampoDisponivel | null;
  espacoLivre: number;
  aoAlterar: (alteracao: Partial<ItemLayout>) => void;
  aoRemover: () => void;
}) {
  if (!item || !campo)
    return (
      <aside className="text-muted-foreground bg-card flex flex-col items-center gap-2 rounded-xl border p-6 text-center text-sm">
        <MousePointerClickIcon className="size-6" />
        Clique em um campo da prévia para configurá-lo.
      </aside>
    );

  return (
    <aside className="bg-card grid gap-4 rounded-xl border p-4" aria-label="Propriedades do campo">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{campo.nome}</h2>
          <p className="text-muted-foreground text-xs">
            {ROTULO_TIPO_CAMPO[campo.tipo]}
            {campo.destino && ` → ${campo.destino}`}
          </p>
        </div>
        {campo.obrigatorio && <Badge variant="secondary">Obrigatório</Badge>}
      </div>

      <div className="grid gap-2">
        <Label htmlFor="prop-rotulo">Rótulo</Label>
        <Input id="prop-rotulo" value={item.rotulo} onChange={(e) => aoAlterar({ rotulo: e.target.value })} placeholder={campo.nome} maxLength={150} />
      </div>

      {campo.calculado ? (
        <p className="bg-muted/60 text-muted-foreground flex items-start gap-2 rounded-lg p-2.5 text-xs">
          <CalculatorIcon className="mt-0.5 size-3.5 shrink-0" />O valor é calculado: neste formulário ele só aparece, ninguém o preenche.
        </p>
      ) : (
        <div className="grid gap-2">
          <Label htmlFor="prop-placeholder">Texto de exemplo (placeholder)</Label>
          <Input id="prop-placeholder" value={item.placeholder} onChange={(e) => aoAlterar({ placeholder: e.target.value })} maxLength={255} />
        </div>
      )}

      <div className="grid gap-2">
        <Label htmlFor="prop-descricao">Texto de ajuda</Label>
        <Textarea
          id="prop-descricao"
          value={item.descricao}
          onChange={(e) => aoAlterar({ descricao: e.target.value })}
          placeholder="Aparece abaixo do campo"
          maxLength={500}
          className="min-h-14"
        />
      </div>

      <div className="grid gap-2">
        <Label>Largura na linha</Label>
        <SeletorLargura largura={item.largura} espacoLivre={espacoLivre} aoAlterar={(largura) => aoAlterar({ largura })} />
      </div>

      {!campo.calculado && (
        <>
          <Label className="flex items-start gap-2 font-normal">
            <Checkbox
              checked={campo.obrigatorio || item.obrigatorio}
              onCheckedChange={(marcado) => aoAlterar({ obrigatorio: marcado })}
              disabled={campo.obrigatorio}
              className="mt-0.5"
            />
            <span>
              Obrigatório neste formulário
              {campo.obrigatorio && <span className="text-muted-foreground block text-xs">Definido como obrigatório na entidade.</span>}
            </span>
          </Label>

          <ValorPadrao campo={campo} item={item} aoAlterar={aoAlterar} />
          <RegrasCampo campo={campo} item={item} aoAlterar={aoAlterar} />
        </>
      )}

      <Button type="button" variant="destructive" size="sm" onClick={aoRemover}>
        <XIcon />
        Tirar do formulário
      </Button>
    </aside>
  );
}
