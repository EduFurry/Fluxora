'use client';

import { type LinhaPesquisa, pesquisarRegistros, type ResultadoPesquisa } from '@/app/actions/pesquisa';
import { formatarCelula } from '@/components/registros/celulas';
import type { RelacionamentoTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MAXIMO_IDS_FILTRO } from '@/lib/schemas/filtros';
import { cn } from '@/lib/utils_shadcn';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, LoaderCircle, SearchIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

type Props = {
  aberto: boolean;
  aoFechar: () => void;
  /** Chave do campo de relacionamento: define a entidade pesquisada e quem pode pesquisar. */
  chave: string;
  titulo: string;
  /** Vários registros (filtro "é um de"); sem isso, escolher um fecha a janela. */
  multiplo?: boolean;
  /** Já escolhidos, no modo múltiplo. */
  selecionados?: RelacionamentoTabela[];
  aoEscolher: (escolhidos: RelacionamentoTabela[]) => void;
};

type Sucesso = Exclude<ResultadoPesquisa, { erro: string }>;

/** Janela de pesquisa de registros de outra entidade, com paginação no banco. */
export function PesquisaRegistros({ aberto, aoFechar, chave, titulo, multiplo, selecionados = [], aoEscolher }: Props) {
  return (
    <Dialog open={aberto} onOpenChange={(abrir) => !abrir && aoFechar()}>
      <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_auto_1fr_auto] sm:max-w-3xl">
        {/* Remonta a cada abertura: pesquisa limpa e escolhas iniciais atuais. */}
        {aberto && <Conteudo chave={chave} titulo={titulo} multiplo={multiplo} selecionados={selecionados} aoEscolher={aoEscolher} aoFechar={aoFechar} />}
      </DialogContent>
    </Dialog>
  );
}

function Conteudo({ chave, titulo, multiplo, selecionados, aoEscolher, aoFechar }: Omit<Props, 'aberto'> & { selecionados: RelacionamentoTabela[] }) {
  const [termo, setTermo] = useState('');
  const [pagina, setPagina] = useState(1);
  const [resultado, setResultado] = useState<Sucesso | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [escolhidos, setEscolhidos] = useState(selecionados);
  const pedido = useRef(0);

  useEffect(() => {
    const numero = ++pedido.current;

    setCarregando(true);

    // Espera a pessoa parar de digitar; respostas atrasadas de pesquisas antigas são ignoradas.
    const espera = setTimeout(
      async () => {
        const resposta = await pesquisarRegistros({ chave, termo, pagina });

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
  }, [chave, termo, pagina]);

  const escolhido = (id: string) => escolhidos.some((item) => item.id === id);

  function escolher(linha: LinhaPesquisa) {
    const item = { id: linha.id, rotulo: linha.rotulo };

    if (!multiplo) {
      aoEscolher([item]);
      aoFechar();
      return;
    }

    setEscolhidos((atuais) => (atuais.some((atual) => atual.id === item.id) ? atuais.filter((atual) => atual.id !== item.id) : [...atuais, item]));
  }

  const colunas = resultado?.colunas ?? [];
  const inicio = resultado ? (resultado.pagina - 1) * resultado.porPagina + 1 : 0;
  const demais = multiplo && escolhidos.length > MAXIMO_IDS_FILTRO;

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
        ) : !resultado.linhas.length ? (
          <p className="text-muted-foreground p-6 text-center">
            {termo ? `Nada encontrado para "${termo}".` : `Nenhum registro em ${resultado.destino} ainda.`}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10" />
                {colunas.length ? colunas.map((coluna) => <TableHead key={coluna.chave}>{coluna.nome}</TableHead>) : <TableHead>Registro</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {resultado.linhas.map((linha) => {
                const marcado = escolhido(linha.id);

                return (
                  <TableRow
                    key={linha.id}
                    tabIndex={0}
                    aria-selected={marcado}
                    data-state={marcado ? 'selected' : undefined}
                    onClick={() => escolher(linha)}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== ' ') return;

                      e.preventDefault();
                      escolher(linha);
                    }}
                    className="focus-visible:bg-muted/50 cursor-pointer outline-none">
                    <TableCell className="text-muted-foreground text-xs tabular-nums">
                      {marcado ? <CheckIcon className="text-primary size-4" aria-label="Marcado" /> : `#${linha.id}`}
                    </TableCell>
                    {colunas.length ? (
                      colunas.map((coluna) => (
                        <TableCell key={coluna.chave} className={cn('max-w-56 truncate', coluna.tipo === 'numero' && 'text-right tabular-nums')}>
                          {formatarCelula(coluna.tipo, linha.valores[coluna.chave])}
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
                {inicio}–{inicio + resultado.linhas.length - 1} de {resultado.total.toLocaleString('pt-BR')}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                onClick={() => setPagina(resultado.pagina + 1)}
                disabled={resultado.pagina >= resultado.totalPaginas}
                aria-label="Próxima página">
                <ChevronRightIcon />
              </Button>
            </>
          )}
        </nav>
        {multiplo && (
          <div className="flex gap-2">
            <Button variant="outline" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button
              disabled={demais}
              title={demais ? `Escolha no máximo ${MAXIMO_IDS_FILTRO} registros.` : undefined}
              onClick={() => {
                aoEscolher(escolhidos);
                aoFechar();
              }}>
              Usar {escolhidos.length} {escolhidos.length === 1 ? 'registro' : 'registros'}
            </Button>
          </div>
        )}
      </DialogFooter>
    </>
  );
}
