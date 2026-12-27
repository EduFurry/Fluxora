'use client';

import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { LISTA_DIVISOR, LISTA_FORMATO, ROTULO_FORMATO, type Exportacao, type FormatoExportacao, type Selecao } from '@/lib/schemas/selecao';
import { cn } from '@/lib/utils_shadcn';
import { DownloadIcon, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

type Props = {
  aberto: boolean;
  aoFechar: () => void;
  entidadeId: string;
  /** Colunas na ordem e com os rótulos da tabela. */
  lista_coluna: ColunaTabela[];
  selecao: Selecao;
  quantidade: number;
};

const DESCRICAO: Record<FormatoExportacao, string> = {
  xlsx: 'Planilha com números e datas de verdade e as cores da formatação condicional.',
  csv: 'Texto separado pelo divisor escolhido; abre em qualquer planilha.',
  json: 'Lista de objetos, para integrar com outros sistemas.',
};

/** Exporta os registros selecionados. O arquivo é gerado no servidor e baixado aqui. */
export function ExportarRegistros({ aberto, aoFechar, entidadeId, lista_coluna, selecao, quantidade }: Props) {
  const [formato, setFormato] = useState<FormatoExportacao>('xlsx');
  const [divisor, setDivisor] = useState(';');
  const [outro, setOutro] = useState('');
  const [usarOutro, setUsarOutro] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const divisorEscolhido = usarOutro ? outro : divisor;

  async function baixar() {
    if (formato === 'csv' && (divisorEscolhido.length !== 1 || /["\r\n]/.test(divisorEscolhido)))
      return void toast.error('Informe um único caractere como divisor (não pode ser aspas).');

    setBaixando(true);

    try {
      const pedido: Exportacao = { formato, divisor: divisorEscolhido || ';', lista_coluna: lista_coluna.map(({ chave, nome }) => ({ chave, nome })), selecao };
      const resposta = await fetch(`/api/entidades/${entidadeId}/exportar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pedido),
      });

      if (!resposta.ok) {
        const { erro } = await resposta.json().catch(() => ({ erro: null }));

        return void toast.error(erro ?? 'Não foi possível exportar. Tente novamente.');
      }

      const nome = /filename="([^"]+)"/.exec(resposta.headers.get('Content-Disposition') ?? '')?.[1] ?? `registros.${formato}`;
      const endereco = URL.createObjectURL(await resposta.blob());
      const link = Object.assign(document.createElement('a'), { href: endereco, download: nome });

      link.click();
      setTimeout(() => URL.revokeObjectURL(endereco), 1000);
      toast.success(`${Number(resposta.headers.get('X-Total-Registros') ?? quantidade).toLocaleString('pt-BR')} registros exportados.`);
      aoFechar();
    } catch {
      toast.error('Não foi possível exportar. Verifique a conexão e tente de novo.');
    } finally {
      setBaixando(false);
    }
  }

  return (
    <Dialog open={aberto} onOpenChange={(abrir) => !abrir && !baixando && aoFechar()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Exportar registros</DialogTitle>
          <DialogDescription>
            {quantidade.toLocaleString('pt-BR')} {quantidade === 1 ? 'registro selecionado' : 'registros selecionados'}, com as colunas e os rótulos da tabela.
          </DialogDescription>
        </DialogHeader>

        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Formato</legend>
          {LISTA_FORMATO.map((item) => (
            <label
              key={item}
              className={cn('flex cursor-pointer gap-3 rounded-lg border p-3', formato === item && 'border-primary bg-primary/5 ring-primary/20 ring-2')}>
              <input type="radio" name="formato" value={item} checked={formato === item} onChange={() => setFormato(item)} className="accent-primary mt-0.5" />
              <span className="grid gap-0.5">
                <span className="font-medium">{ROTULO_FORMATO[item]}</span>
                <span className="text-muted-foreground text-xs">{DESCRICAO[item]}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {formato === 'csv' && (
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Divisor de colunas</legend>
            {LISTA_DIVISOR.map((item) => (
              <label key={item.valor} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="divisor"
                  checked={!usarOutro && divisor === item.valor}
                  onChange={() => {
                    setDivisor(item.valor);
                    setUsarOutro(false);
                  }}
                  className="accent-primary"
                />
                {item.rotulo}
              </label>
            ))}
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="divisor" checked={usarOutro} onChange={() => setUsarOutro(true)} className="accent-primary" />
              Outro:
              <Input
                value={outro}
                onChange={(e) => {
                  setOutro(e.target.value.slice(-1));
                  setUsarOutro(true);
                }}
                maxLength={1}
                className="h-7 w-12 text-center"
                aria-label="Outro divisor"
              />
            </label>
            <p className="text-muted-foreground text-xs">
              {divisorEscolhido === ',' ? 'Números com ponto decimal (1234.5).' : 'Números com vírgula decimal (1234,5), como o Excel em português espera.'}
            </p>
          </fieldset>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={aoFechar} disabled={baixando}>
            Cancelar
          </Button>
          <Button onClick={baixar} disabled={baixando}>
            {baixando ? <LoaderCircle className="animate-spin" /> : <DownloadIcon />}
            {baixando ? 'Gerando...' : 'Baixar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
