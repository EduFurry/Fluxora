'use client';

import { ValorAnterior, type AvisoCelula } from '@/components/notificacoes/aviso-tabela';
import { formatarCelula, valorCelula } from '@/components/registros/celulas';
import { ehEscolha, EntradaCampo } from '@/components/registros/entrada-campo';
import { IconeProblemas } from '@/components/registros/icone-problemas';
import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import { TableCell } from '@/components/ui/table';
import { valorRegistro, type EdicaoTabela, type Rascunho } from '@/hooks/use-edicao-tabela';
import type { CampoTabela } from '@/lib/edicao-tabela';
import { ehData, ehNumerico } from '@/lib/schemas/entidades';
import { estiloCelula, type RegraFormatacao } from '@/lib/schemas/formatacao';
import { CLASSE_CATEGORIA } from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';
import { memo, useRef, useState } from 'react';
import { toast } from 'sonner';

/** Para onde ir a partir de uma célula, como numa planilha. */
export type Direcao = 'acima' | 'abaixo' | 'anterior' | 'proxima';

const DIRECAO_POR_SETA: Record<string, Direcao> = { ArrowUp: 'acima', ArrowDown: 'abaixo', ArrowLeft: 'anterior', ArrowRight: 'proxima' };

/** Célula editável vizinha, na ordem da tela. As que só podem ser lidas são puladas. */
function vizinha(celula: HTMLElement, direcao: Direcao) {
  const mesmaColuna = direcao === 'acima' || direcao === 'abaixo';
  const seletor = mesmaColuna ? `[data-celula="${celula.dataset.celula}"]` : '[data-celula]';
  const lista_celula = [...celula.closest('tbody')!.querySelectorAll<HTMLElement>(seletor)];

  return lista_celula[lista_celula.indexOf(celula) + (direcao === 'abaixo' || direcao === 'proxima' ? 1 : -1)];
}

type Props = {
  campo: CampoTabela;
  coluna: ColunaTabela;
  registro: RegistroTabela;
  rascunho?: Rascunho;
  /** O que o formulário em uso diz que precisa ser corrigido no valor salvo. */
  pendencia?: string;
  /** Mudança que a pessoa ainda não viu. */
  aviso?: AvisoCelula;
  /** Recebe o foco com Tab, vindo de fora da tabela. */
  primeira: boolean;
  /** Formatação condicional da coluna, e o dia de hoje para ela. */
  lista_regra?: RegraFormatacao[];
  hoje: string;
  salvar: EdicaoTabela['salvar'];
  descartar: EdicaoTabela['descartar'];
};

/**
 * Célula que se edita no lugar: clicar abre, Enter salva e desce, Tab salva e vai para a próxima, Esc
 * desfaz. O editor fica por cima da célula, sem mudar o tamanho dela: se as colunas se mexessem ao
 * fechar, o clique em outra célula cairia no lugar errado.
 *
 * Com `memo`, mudar uma célula ou digitar na linha nova não redesenha as milhares de outras.
 */
export const CelulaEditavel = memo(function CelulaEditavel({
  campo,
  coluna,
  registro,
  rascunho,
  pendencia,
  aviso,
  primeira,
  lista_regra,
  hoje,
  salvar,
  descartar,
}: Props) {
  const [abertura, setAbertura] = useState<'mouse' | 'teclado' | null>(null);
  const celula = useRef<HTMLTableCellElement>(null);
  const problema = rascunho?.erro ?? pendencia;
  const objeto = campo.tipo === 'relacionamento';
  const valor = rascunho ? (objeto ? rascunho.rotulo : rascunho.valor) : valorCelula(coluna, registro);

  /** Vai para outra célula. As de digitar já abrem; listas e pesquisas esperam o Enter, para não abrir janelas no caminho. */
  function ir(direcao: Direcao, abrir: boolean) {
    const destino = vizinha(celula.current!, direcao) ?? celula.current!;

    destino.focus();
    if (abrir && destino !== celula.current && !('escolha' in destino.dataset)) destino.click();
  }

  return (
    <TableCell
      ref={celula}
      data-celula={campo.chave}
      data-escolha={ehEscolha(campo.tipo) || undefined}
      tabIndex={primeira ? 0 : -1}
      title={aviso?.detalhe}
      aria-invalid={!!rascunho?.erro || undefined}
      // Sem `detail`, o clique não veio do mouse: foi `ir`, pelo teclado.
      onClick={(e) => !abertura && setAbertura(e.detail ? 'mouse' : 'teclado')}
      onKeyDown={(e) => {
        // Teclas do editor e das janelas que ele abre não são da célula.
        if (e.target !== e.currentTarget) return;

        const direcao = e.key === 'Tab' ? (e.shiftKey ? 'anterior' : 'proxima') : DIRECAO_POR_SETA[e.key];

        if (e.key === 'Enter' || e.key === 'F2') setAbertura('teclado');
        // Nas pontas da tabela, o Tab segue para o resto da página.
        else if (!direcao || !vizinha(e.currentTarget, direcao)) return;
        else ir(direcao, e.key === 'Tab');

        e.preventDefault();
      }}
      className={cn(
        'hover:ring-ring/40 focus-visible:ring-ring relative cursor-text outline-none hover:ring-1 hover:ring-inset focus-visible:ring-2 focus-visible:ring-inset',
        ehEscolha(campo.tipo) && 'cursor-pointer',
        ehNumerico(campo.tipo) && 'text-right tabular-nums',
        estiloCelula(lista_regra, campo.tipo, valor, hoje),
        aviso && CLASSE_CATEGORIA[aviso.categoria].fundo,
        rascunho && !rascunho.erro && 'opacity-60',
        problema && 'ring-1 ring-amber-500/60 ring-inset',
        rascunho?.erro && 'ring-destructive bg-destructive/5 ring-1'
      )}>
      <div className={cn('flex min-h-5 items-center gap-1.5', ehNumerico(campo.tipo) && 'justify-end')}>
        <span className="max-w-60 min-w-0 truncate">{formatarCelula(objeto ? 'texto' : campo.tipo, valor, campo.formato)}</span>
        {problema && (
          <IconeProblemas
            titulo={rascunho?.erro ? 'Não foi salvo' : 'Precisa de alteração'}
            lista_problema={[problema]}
            className={cn(rascunho?.erro && 'text-destructive dark:text-destructive')}
          />
        )}
      </div>
      {aviso && <ValorAnterior aviso={aviso} />}
      {abertura && (
        <Editor
          campo={campo}
          inicial={rascunho?.entrada ?? valorRegistro([coluna], registro)[coluna.chave]}
          rotuloInicial={rascunho ? rascunho.rotulo : registro.relacionamentoPorChave[coluna.chave]?.rotulo}
          erroInicial={rascunho?.erro ?? null}
          selecionar={abertura === 'teclado'}
          aoSalvar={(entrada, rotulo) => salvar(registro, campo, entrada, rotulo)}
          aoSair={(direcao) => {
            setAbertura(null);
            if (direcao) ir(direcao, true);
          }}
          aoVoltar={() => {
            setAbertura(null);
            // Depois que a lista ou a janela terminar de fechar e devolver o foco.
            requestAnimationFrame(() => celula.current?.focus());
          }}
          aoDescartar={() => descartar(registro.id, campo.chave)}
        />
      )}
    </TableCell>
  );
});

type PropsEditor = {
  campo: CampoTabela;
  inicial: string;
  rotuloInicial?: string;
  erroInicial: string | null;
  /** Seleciona o texto ao abrir: chegando pelo teclado, digitar substitui o valor. */
  selecionar: boolean;
  /** @returns O problema do valor, ou `null` se foi aceito. */
  aoSalvar: (entrada: string, rotulo?: string) => string | null;
  /** Fecha e vai para outra célula, ou deixa o foco onde a pessoa clicou. */
  aoSair: (direcao?: Direcao) => void;
  /** Fecha e devolve o foco à célula. */
  aoVoltar: () => void;
  aoDescartar: () => void;
};

function Editor({ campo, inicial, rotuloInicial, erroInicial, selecionar, aoSalvar, aoSair, aoVoltar, aoDescartar }: PropsEditor) {
  const [valor, setValor] = useState(inicial);
  const [erro, setErro] = useState(erroInicial);
  const raiz = useRef<HTMLDivElement>(null);
  /** Já fechou: o navegador ainda pode avisar que o campo perdeu o foco. */
  const concluido = useRef(false);
  const escolha = ehEscolha(campo.tipo);

  function concluir(direcao?: Direcao) {
    if (concluido.current) return;

    // Uma data pela metade chega vazia: sem isto, apagaria a que estava salva.
    const incompleta = ehData(campo.tipo) && raiz.current?.querySelector('input')?.validity.badInput;
    const problema = incompleta ? `Complete a data de "${campo.rotulo}".` : aoSalvar(valor);

    // Pelo teclado, a pessoa continua na célula para corrigir. Clicando fora, a célula fica marcada.
    if (problema && direcao) return setErro(problema);
    if (problema) toast.error(problema);

    concluido.current = true;
    aoSair(direcao);
  }

  function voltar() {
    if (concluido.current) return;

    concluido.current = true;
    aoVoltar();
  }

  return (
    <div
      ref={raiz}
      className={cn(
        'absolute top-0 left-0 z-20 grid min-h-full cursor-auto gap-1',
        campo.tipo === 'texto_longo' ? 'w-[max(100%,20rem)]' : 'w-[max(100%,10rem)]'
      )}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => !escolha && !e.currentTarget.contains(e.relatedTarget) && concluir()}
      onFocus={({ target }) => {
        if (escolha || ehData(campo.tipo) || !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
        if (selecionar || ehNumerico(campo.tipo)) target.select();
        else target.setSelectionRange(target.value.length, target.value.length);
      }}
      onKeyDown={(e) => {
        // A lista e a janela de pesquisa ficam fora desta célula na página, mas os eventos delas passam por aqui.
        if (!e.currentTarget.contains(e.target as Node) || e.nativeEvent.isComposing) return;

        if (e.key === 'Escape') {
          aoDescartar();
          voltar();
        } else if (e.key === 'Tab') concluir(e.shiftKey ? 'anterior' : 'proxima');
        // Shift+Enter quebra a linha nos textos longos.
        else if (e.key === 'Enter' && !e.shiftKey && !escolha) concluir('abaixo');
        else return;

        e.preventDefault();
      }}>
      <EntradaCampo
        campo={campo}
        formulario={campo.formulario}
        valor={valor}
        rotulo={rotuloInicial}
        aoAlterar={(novo, rotulo) => {
          if (!escolha) {
            setValor(novo);
            setErro(null);
            return;
          }

          aoSalvar(novo, rotulo);
          voltar();
        }}
        naTabela
        aberto={escolha}
        aoFechar={voltar}
        autoFocus={!escolha}
        aria-label={campo.rotulo}
        aria-invalid={!!erro || undefined}
        className={cn('bg-background dark:bg-background h-full min-h-9 rounded-none shadow-md', campo.tipo === 'texto_longo' && 'min-h-24')}
      />
      {erro && <p className="bg-popover text-destructive max-w-72 rounded-md border px-2 py-1 text-xs whitespace-normal shadow-md">{erro}</p>}
    </div>
  );
}
