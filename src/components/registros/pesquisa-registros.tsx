'use client';

import { type LinhaPesquisa, pesquisarRegistro, type ResultadoPesquisa } from '@/app/actions/pesquisa';
import { formatarCelula } from '@/components/registros/celulas';
import { IconeProblemas } from '@/components/registros/icone-problemas';
import type { RelacionamentoTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ehNumerico } from '@/lib/schemas/entidades';
import { MAXIMO_ID_FILTRO } from '@/lib/schemas/filtros';
import { cn } from '@/lib/utils_shadcn';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, LoaderCircle, SearchIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type Props = {
  aberto: boolean;
  aoFechar: () => void;
  /** Chave do campo de relacionamento: define a entidade pesquisada e quem pode pesquisar. */
  chave: string;
  /** Formulário em preenchimento, para aplicar as regras do objeto (`null` = layout padrão). Ausente nos filtros. */
  formulario?: string | null;
  titulo: string;
  /** Vários registros (filtro "é um de"); sem isso, escolher um fecha a janela. */
  multiplo?: boolean;
  /** Já escolhidos, no modo múltiplo. */
  lista_selecionado?: RelacionamentoTabela[];
  aoEscolher: (lista_escolhido: RelacionamentoTabela[]) => void;
  /** Mostra "Deixar vazio" na janela, no modo de um registro só. */
  aoLimpar?: () => void;
};

type Sucesso = Exclude<ResultadoPesquisa, { erro: string }>;

/** Janela de pesquisa de registros de outra entidade, com paginação no banco. */
export function PesquisaRegistros({ aberto, aoFechar, chave, formulario, titulo, multiplo, lista_selecionado = [], aoEscolher, aoLimpar }: Props) {
  return (
    <Dialog open={aberto} onOpenChange={(abrir) => !abrir && aoFechar()}>
      <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_auto_1fr_auto] sm:max-w-3xl">
        {/* Remonta a cada abertura: pesquisa limpa e escolhas iniciais atuais. */}
        {aberto && (
          <Conteudo
            chave={chave}
            formulario={formulario}
            titulo={titulo}
            multiplo={multiplo}
            lista_selecionado={lista_selecionado}
            aoEscolher={aoEscolher}
            aoLimpar={aoLimpar}
            aoFechar={aoFechar}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Conteudo({
  chave,
  formulario,
  titulo,
  multiplo,
  lista_selecionado,
  aoEscolher,
  aoLimpar,
  aoFechar,
}: Omit<Props, 'aberto'> & { lista_selecionado: RelacionamentoTabela[] }) {
  const [termo, setTermo] = useState('');
  const [pagina, setPagina] = useState(1);
  const [resultado, setResultado] = useState<Sucesso | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [lista_escolhido, setListaEscolhido] = useState(lista_selecionado);
  const pedido = useRef(0);

  useEffect(() => {
    const numero = ++pedido.current;

    setCarregando(true);

    // Espera a pessoa parar de digitar; respostas atrasadas de pesquisas antigas são ignoradas.
    const espera = setTimeout(
      async () => {
        const resposta = await pesquisarRegistro({ chave, formulario, termo, pagina });

        if (numero !== pedido.current) return;

        setCarregando(false);
        if ('erro' in resposta) setErro(resposta.erro);
        else {
          setErro(null);
          setResultado(resposta);
        }
      },
      termo ? 300 : 0
    );

    return () => clearTimeout(espera);
  }, [chave, formulario, termo, pagina]);

  const escolhido = (id: string) => lista_escolhido.some((item) => item.id === id);

  function escolher(linha: LinhaPesquisa) {
    // As regras do formulário não deixam usar este registro (o ícone da linha explica o motivo).
    if (linha.impedimento) return;

    const item = { id: linha.id, rotulo: linha.rotulo };

    if (!multiplo) {
      aoEscolher([item]);
      aoFechar();
      return;
    }

    setListaEscolhido((lista_atual) =>
      lista_atual.some((atual) => atual.id === item.id) ? lista_atual.filter((atual) => atual.id !== item.id) : [...lista_atual, item]
    );
  }

  const lista_coluna = resultado?.lista_coluna ?? [];
  const inicio = resultado ? (resultado.pagina - 1) * resultado.porPagina + 1 : 0;
  const demais = multiplo && lista_escolhido.length > MAXIMO_ID_FILTRO;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{titulo}</DialogTitle>
        <DialogDescription>
          {multiplo ? 'Clique nos registros para marcar ou desmarcar.' : 'Clique em um registro para escolhê-lo.'} Pesquise por qualquer valor ou pelo número
          (#123).
        </DialogDescription>
      </DialogHeader>

      <div className="relative">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          autoFocus
          value={termo}
          onChange={(e) => {
            setTermo(e.target.value);
            setPagina(1);
          }}
          placeholder={`Pesquisar em ${resultado?.destino ?? 'registros'}...`}
          className="pl-8"
          aria-label="Pesquisar"
        />
        {carregando && <LoaderCircle className="text-muted-foreground absolute top-1/2 right-2.5 size-4 -translate-y-1/2 animate-spin" />}
      </div>

      <div className={cn('min-h-0 overflow-auto rounded-lg border transition-opacity', carregando && resultado && 'opacity-60')}>
        {erro ? (
          <p className="text-destructive p-6 text-center">{erro}</p>
        ) : !resultado ? (
          <p className="text-muted-foreground p-6 text-center">Carregando...</p>
        ) : !resultado.lista_linha.length ? (
          <p className="text-muted-foreground p-6 text-center">
            {termo ? `Nada encontrado para "${termo}".` : `Nenhum registro em ${resultado.destino} ainda.`}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" />
                {lista_coluna.length ? lista_coluna.map((coluna) => <TableHead key={coluna.chave}>{coluna.nome}</TableHead>) : <TableHead>Registro</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {resultado.lista_linha.map((linha) => {
                const marcado = escolhido(linha.id);

                return (
                  <TableRow
                    key={linha.id}
                    tabIndex={0}
                    aria-selected={marcado}
                    aria-disabled={!!linha.impedimento}
                    data-state={marcado ? 'selected' : undefined}
                    onClick={() => escolher(linha)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;

                      e.preventDefault();
                      escolher(linha);
                    }}
                    className={cn('focus-visible:bg-muted/50 outline-none', linha.impedimento ? 'text-muted-foreground cursor-not-allowed' : 'cursor-pointer')}>
                    <TableCell className="text-muted-foreground text-xs tabular-nums">
                      <span className="flex items-center gap-1.5">
                        {marcado ? <CheckIcon className="text-primary size-4" aria-label="Marcado" /> : `#${linha.id}`}
                        {linha.impedimento && <IconeProblemas titulo="Não pode ser escolhido" lista_problema={[linha.impedimento]} />}
                      </span>
                    </TableCell>
                    {lista_coluna.length ? (
                      lista_coluna.map((coluna) => (
                        <TableCell key={coluna.chave} className={cn('max-w-56 truncate', ehNumerico(coluna.tipo) && 'text-right tabular-nums')}>
                          {formatarCelula(coluna.tipo, linha.valorPorChave[coluna.chave], coluna.formato)}
                        </TableCell>
                      ))
                    ) : (
                      <TableCell>{linha.rotulo}</TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      <DialogFooter className="items-center sm:justify-between">
        <nav className="text-muted-foreground flex items-center gap-2 text-sm" aria-label="Paginação da pesquisa">
          {resultado && resultado.total > 0 && (
            <>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => setPagina(resultado.pagina - 1)}
                disabled={resultado.pagina <= 1}
                aria-label="Página anterior">
                <ChevronLeftIcon />
              </Button>
              <span className="tabular-nums">
                {inicio}–{inicio + resultado.lista_linha.length - 1} de {resultado.total.toLocaleString('pt-BR')}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => setPagina(resultado.pagina + 1)}
                disabled={resultado.pagina >= resultado.totalPagina}
                aria-label="Próxima página">
                <ChevronRightIcon />
              </Button>
            </>
          )}
        </nav>
        {aoLimpar && (
          <Button
            variant="outline"
            onClick={() => {
              aoLimpar();
              aoFechar();
            }}>
            Deixar vazio
          </Button>
        )}
        {multiplo && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button
              disabled={demais}
              title={demais ? `Escolha no máximo ${MAXIMO_ID_FILTRO} registros.` : undefined}
              onClick={() => {
                aoEscolher(lista_escolhido);
                aoFechar();
              }}>
              Usar {lista_escolhido.length} {lista_escolhido.length === 1 ? 'registro' : 'registros'}
            </Button>
          </div>
        )}
      </DialogFooter>
    </>
  );
}
