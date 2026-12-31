'use client';

import { salvarFormatacao } from '@/app/actions/formatacao';
import { Escolha } from '@/components/registros/escolha';
import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { CLASSE_COR, LISTA_COR, ROTULO_COR } from '@/lib/schemas/cores';
import { ehData, ehNumerico, listarOpcao } from '@/lib/schemas/entidades';
import {
  MAXIMO_REGRA,
  normalizarRegra,
  OPERADOR_FORMATACAO_POR_TIPO,
  type RegraFormatacao,
  ROTULO_OPERADOR_FORMATACAO,
  totalValorOperador,
} from '@/lib/schemas/formatacao';
import { cn } from '@/lib/utils_shadcn';
import { ArrowDownIcon, ArrowUpIcon, LoaderCircle, PaintbrushIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

type Props = { entidadeId: string; lista_coluna: ColunaTabela[]; lista_regra: RegraFormatacao[] };

type Linha = RegraFormatacao & { uid: number };

let proximoUid = 0;

/** Números ficam guardados com ponto; na tela, com vírgula. */
const paraTela = (regra: RegraFormatacao, tipo: ColunaTabela['tipo'] | undefined): Linha => ({
  ...regra,
  valor: tipo && ehNumerico(tipo) ? (regra.valor?.replace('.', ',') ?? null) : (regra.valor ?? null),
  valor2: tipo && ehNumerico(tipo) ? (regra.valor2?.replace('.', ',') ?? null) : (regra.valor2 ?? null),
  uid: proximoUid++,
});

/** Formatação condicional das colunas (só o dono altera; vale para todos). */
export function FormatacaoColunas({ entidadeId, lista_coluna, lista_regra }: Props) {
  const [aberto, setAberto] = useState(false);

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setAberto(true)} title="Destacar células com cores, conforme regras">
        <PaintbrushIcon />
        Formatação{lista_regra.length > 0 && ` (${lista_regra.length})`}
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_1fr_auto] sm:max-w-4xl">
          {aberto && <Editor entidadeId={entidadeId} lista_coluna={lista_coluna} lista_regra={lista_regra} aoFechar={() => setAberto(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Editor({ entidadeId, lista_coluna, lista_regra, aoFechar }: Props & { aoFechar: () => void }) {
  const tipoPorChave = new Map(lista_coluna.map((coluna) => [coluna.chave, coluna.tipo]));
  const [lista_linha, setListaLinha] = useState(() => lista_regra.map((regra) => paraTela(regra, tipoPorChave.get(regra.chave))));
  const [salvando, startTransition] = useTransition();

  const alterar = (uid: number, mudanca: Partial<RegraFormatacao>) =>
    setListaLinha((lista_atual) => lista_atual.map((linha) => (linha.uid === uid ? { ...linha, ...mudanca } : linha)));

  function mover(indice: number, passo: -1 | 1) {
    setListaLinha((lista_atual) => {
      const lista_nova = [...lista_atual];

      [lista_nova[indice], lista_nova[indice + passo]] = [lista_nova[indice + passo], lista_nova[indice]];

      return lista_nova;
    });
  }

  function adicionar() {
    const coluna = lista_coluna.find((item) => ehNumerico(item.tipo)) ?? lista_coluna[0];

    if (coluna)
      setListaLinha((lista_atual) => [
        ...lista_atual,
        {
          uid: proximoUid++,
          chave: coluna.chave,
          operador: OPERADOR_FORMATACAO_POR_TIPO[coluna.tipo][0],
          valor: '',
          valor2: '',
          cor: 'vermelho',
          negrito: false,
        },
      ]);
  }

  function salvar() {
    const lista_nova: RegraFormatacao[] = [];

    for (const { uid: _uid, ...regra } of lista_linha) {
      const coluna = lista_coluna.find((item) => item.chave === regra.chave);
      const resultado = coluna ? normalizarRegra(regra, coluna) : { erro: 'Uma das colunas não existe mais.' };

      if ('erro' in resultado) return void toast.error(resultado.erro);
      // Vai como foi digitada: quem normaliza é o servidor (normalizar duas vezes mudaria "1,234" em moeda).
      lista_nova.push(regra);
    }

    startTransition(async () => {
      const resultado = await salvarFormatacao(entidadeId, lista_nova);

      if ('erro' in resultado) return void toast.error(resultado.erro);

      toast.success('Formatação salva.');
      aoFechar();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Formatação condicional</DialogTitle>
        <DialogDescription>
          Destaque células conforme o valor, como no Excel. Vale para todos que veem estes registros. Na mesma coluna, vale a primeira regra satisfeita, de cima
          para baixo.
        </DialogDescription>
      </DialogHeader>

      <div className="min-h-0 overflow-auto">
        {lista_linha.length ? (
          <ol className="grid gap-2">
            {lista_linha.map((linha, indice) => {
              const tipo = tipoPorChave.get(linha.chave) ?? 'texto';
              const formato = lista_coluna.find((coluna) => coluna.chave === linha.chave)?.formato;
              const lista_operador = OPERADOR_FORMATACAO_POR_TIPO[tipo];
              const quantos = totalValorOperador(linha.operador);
              const entrada = (campo: 'valor' | 'valor2', rotulo: string) =>
                tipo === 'opcao' && formato ? (
                  <Escolha
                    lista_item={listarOpcao(formato)}
                    valor={linha[campo] || null}
                    aoEscolher={(valor) => alterar(linha.uid, { [campo]: valor })}
                    rotulo="Opção"
                    placeholder="Escolha a opção"
                    className="max-w-44"
                  />
                ) : (
                  <Input
                    type={ehData(tipo) ? 'date' : 'text'}
                    inputMode={ehNumerico(tipo) ? 'decimal' : undefined}
                    value={linha[campo] ?? ''}
                    onChange={(e) => alterar(linha.uid, { [campo]: e.target.value })}
                    placeholder={rotulo}
                    aria-label={rotulo}
                    maxLength={255}
                    className={cn('h-7', ehData(tipo) ? 'w-36' : 'w-28')}
                  />
                );

              return (
                <li key={linha.uid} className="flex flex-wrap items-center gap-2 rounded-lg border p-2">
                  <Escolha
                    lista_item={lista_coluna.map((coluna) => ({ valor: coluna.chave, rotulo: coluna.nome }))}
                    valor={linha.chave}
                    aoEscolher={(chave) => {
                      const novoTipo = tipoPorChave.get(chave) ?? 'texto';

                      // Trocou de coluna: a condição precisa servir para o novo tipo.
                      alterar(linha.uid, { chave, operador: OPERADOR_FORMATACAO_POR_TIPO[novoTipo][0], valor: '', valor2: '' });
                    }}
                    rotulo="Coluna"
                    className="max-w-44"
                  />
                  <Escolha
                    lista_item={lista_operador.map((operador) => ({ valor: operador, rotulo: ROTULO_OPERADOR_FORMATACAO[operador] }))}
                    valor={linha.operador}
                    aoEscolher={(operador) => alterar(linha.uid, { operador })}
                    rotulo="Condição"
                  />
                  {quantos >= 1 && entrada('valor', quantos === 2 ? 'De' : 'Valor')}
                  {quantos === 2 && (
                    <>
                      <span className="text-muted-foreground">e</span>
                      {entrada('valor2', 'Até')}
                    </>
                  )}
                  <span className="text-muted-foreground">→</span>
                  <Escolha
                    lista_item={LISTA_COR.map((cor) => ({ valor: cor, rotulo: ROTULO_COR[cor] }))}
                    valor={linha.cor}
                    aoEscolher={(cor) => alterar(linha.uid, { cor })}
                    rotulo="Cor"
                  />
                  <label className="flex items-center gap-1.5 text-sm">
                    <Checkbox checked={linha.negrito} onCheckedChange={(negrito) => alterar(linha.uid, { negrito })} />
                    Negrito
                  </label>
                  <span className={cn('rounded px-2 py-0.5 text-xs', CLASSE_COR[linha.cor], linha.negrito && 'font-semibold')}>Exemplo</span>

                  <div className="ml-auto flex">
                    <Button variant="ghost" size="icon-sm" onClick={() => mover(indice, -1)} disabled={indice === 0} aria-label="Subir regra">
                      <ArrowUpIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => mover(indice, 1)}
                      disabled={indice === lista_linha.length - 1}
                      aria-label="Descer regra">
                      <ArrowDownIcon />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-destructive"
                      onClick={() => setListaLinha((lista_atual) => lista_atual.filter((item) => item.uid !== linha.uid))}
                      aria-label="Remover regra">
                      <Trash2Icon />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center">
            Nenhuma regra ainda. Exemplo: <em>Preço maior que 1000 → vermelho</em>.
          </p>
        )}
      </div>

      <DialogFooter className="sm:justify-between">
        <Button variant="outline" onClick={adicionar} disabled={!lista_coluna.length || lista_linha.length >= MAXIMO_REGRA}>
          <PlusIcon />
          Nova regra
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={salvando}>
            {salvando && <LoaderCircle className="animate-spin" />}
            Salvar formatação
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
