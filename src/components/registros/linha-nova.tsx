'use client';

import { ehEscolha, EntradaCampo } from '@/components/registros/entrada-campo';
import type { ColunaTabela } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { TableCell, TableRow } from '@/components/ui/table';
import type { CampoTabela } from '@/lib/edicao-tabela';
import { ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import type { EntradaPorChave } from '@/lib/schemas/registros';
import { cn } from '@/lib/utils_shadcn';
import { LoaderCircle, PlusIcon } from 'lucide-react';

/** O registro que está sendo preenchido: o mesmo do formulário, para nada se perder ao trocar de modo. */
export type CadastroTabela = {
  valorPorChave: EntradaPorChave;
  rotuloPorChave: Record<string, string>;
  erroPorChave: Record<string, string>;
  salvando: boolean;
  aoAlterar: (campo: CampoTabela, valor: string, rotulo?: string) => void;
  aoCadastrar: () => void;
};

type Props = {
  cadastro: CadastroTabela;
  campoPorChave: Map<string, CampoTabela>;
  lista_coluna: ColunaTabela[];
  /** Quantas colunas que não são campos vêm depois (Criado em...). */
  totalFixa: number;
};

/** Espaço para o que se digita em cada tipo caber na coluna. */
function larguraMinima(tipo: TipoCampo) {
  if (ehNumerico(tipo)) return 'min-w-28';
  if (ehEscolha(tipo)) return 'max-w-60 min-w-40';

  return tipo === 'texto_longo' || tipo === 'data_hora' ? 'min-w-56' : 'min-w-36';
}

const ID_FORMULARIO = 'cadastro-tabela';

/** Primeira linha da tabela: preencher e apertar Enter cadastra um registro. */
export function LinhaNova({
  cadastro: { valorPorChave, rotuloPorChave, erroPorChave, salvando, aoAlterar, aoCadastrar },
  campoPorChave,
  lista_coluna,
  totalFixa,
}: Props) {
  return (
    <TableRow className="bg-primary/5 hover:bg-primary/5" aria-label="Novo registro">
      <TableCell className="p-1 pl-1.5 align-top">
        {/* Uma linha de tabela não pode ficar dentro de um formulário: os campos se ligam a ele pelo `form`. */}
        <form
          id={ID_FORMULARIO}
          hidden
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            aoCadastrar();
          }}
        />
        <Button type="submit" form={ID_FORMULARIO} size="sm" className="h-8 px-2" disabled={salvando} title="Cadastrar o registro desta linha (Enter)">
          {salvando ? <LoaderCircle className="animate-spin" /> : <PlusIcon />}
          Cadastrar
        </Button>
      </TableCell>
      {lista_coluna.map(({ chave, nome, tipo, calculado }) => {
        const campo = campoPorChave.get(chave);
        const erro = erroPorChave[chave];
        const id = `novo-${chave}`;

        if (!campo)
          return (
            <TableCell
              key={chave}
              className="text-muted-foreground"
              title={calculado ? `"${nome}" é calculada ao cadastrar.` : `"${nome}" não está nos seus formulários.`}>
              —
            </TableCell>
          );

        return (
          <TableCell key={chave} className="p-1 align-top">
            <div className={cn('grid gap-1', larguraMinima(tipo))}>
              <EntradaCampo
                campo={campo}
                formulario={campo.formulario}
                valor={valorPorChave[chave] ?? ''}
                rotulo={rotuloPorChave[chave]}
                aoAlterar={(valor, rotulo) => aoAlterar(campo, valor, rotulo)}
                naTabela
                form={ID_FORMULARIO}
                data-campo
                disabled={salvando}
                aria-label={nome}
                aria-invalid={!!erro || undefined}
                aria-describedby={erro ? id : undefined}
                className={cn('bg-background', tipo === 'texto_longo' && 'min-h-8 py-1')}
              />
              {erro && (
                <p id={id} className="text-destructive max-w-56 text-xs whitespace-normal">
                  {erro}
                </p>
              )}
            </div>
          </TableCell>
        );
      })}
      {totalFixa > 0 && <TableCell colSpan={totalFixa} />}
    </TableRow>
  );
}
