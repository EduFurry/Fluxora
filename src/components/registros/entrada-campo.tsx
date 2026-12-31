'use client';

import { nomearOpcao } from '@/components/registros/bandeira';
import { EntradaNumero } from '@/components/registros/entrada-numero';
import { PesquisaRegistros } from '@/components/registros/pesquisa-registros';
import type { CampoPreenchimento } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ehNumerico, listarOpcao, type TipoCampo } from '@/lib/schemas/entidades';
import { cn } from '@/lib/utils_shadcn';
import { SearchIcon, XIcon } from 'lucide-react';
import { useState } from 'react';

/** O valor é escolhido numa lista ou numa janela, e não digitado. */
export const ehEscolha = (tipo: TipoCampo) => tipo === 'opcao' || tipo === 'relacionamento';

type Props = {
  campo: CampoPreenchimento;
  /** ID do formulário de onde vêm as regras do campo (`null` = nenhum). */
  formulario: string | null;
  valor: string;
  /** Nome do registro escolhido (campos de relacionamento). */
  rotulo?: string;
  aoAlterar: (valor: string, rotulo?: string) => void;
  /** Numa célula da tabela: sem botão ao lado, e "Deixar vazio" vai para dentro da lista ou da janela. */
  naTabela?: boolean;
  /** Já começa com a lista ou a janela de pesquisa aberta. */
  aberto?: boolean;
  /** A lista ou a janela de pesquisa fechou. */
  aoFechar?: () => void;
  id?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Formulário HTML que o Enter envia, quando o campo está fora dele. */
  form?: string;
  className?: string;
  'data-campo'?: boolean;
  'aria-label'?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
};

/** Controle de preenchimento de um campo, conforme o tipo. O mesmo no formulário e na tabela. */
export function EntradaCampo({ campo, formulario, valor, rotulo, aoAlterar, naTabela = false, aberto = false, aoFechar, form, className, ...comum }: Props) {
  const [pesquisando, setPesquisando] = useState(aberto);
  const podeLimpar = !!valor && !campo.obrigatorio;
  const digitado = { ...comum, form, className, value: valor, placeholder: campo.placeholder };
  const limpar = podeLimpar && !naTabela && (
    <Button type="button" variant="ghost" size="icon" onClick={() => aoAlterar('')} disabled={comum.disabled} aria-label={`Limpar ${campo.rotulo}`}>
      <XIcon />
    </Button>
  );

  if (ehNumerico(campo.tipo)) return <EntradaNumero {...digitado} tipo={campo.tipo} formato={campo.formato} onChange={(e) => aoAlterar(e.target.value)} />;

  switch (campo.tipo) {
    case 'texto_longo':
      return <Textarea {...digitado} onChange={(e) => aoAlterar(e.target.value)} className={cn('min-h-20', className)} />;
    case 'data':
      return <Input {...digitado} type="date" onChange={(e) => aoAlterar(e.target.value)} />;
    case 'data_hora':
      return <Input {...digitado} type="datetime-local" onChange={(e) => aoAlterar(e.target.value)} />;
    case 'opcao': {
      const lista_opcao = listarOpcao(campo.formato);

      return (
        <div className="flex min-w-0 gap-1">
          <Select
            items={lista_opcao.map((opcao) => ({ value: opcao.valor, label: nomearOpcao(opcao) }))}
            value={valor || null}
            onValueChange={(novo) => aoAlterar(novo ?? '')}
            defaultOpen={aberto}
            onOpenChange={(abriu) => !abriu && aoFechar?.()}
            disabled={comum.disabled}>
            <SelectTrigger {...comum} className={cn('min-w-0 flex-1', className)}>
              <SelectValue placeholder={campo.placeholder || 'Selecione...'} />
            </SelectTrigger>
            <SelectContent>
              {lista_opcao.map((opcao) => (
                <SelectItem key={opcao.valor} value={opcao.valor}>
                  {nomearOpcao(opcao)}
                </SelectItem>
              ))}
              {naTabela && podeLimpar && (
                <SelectItem value={null} className="text-muted-foreground">
                  Deixar vazio
                </SelectItem>
              )}
            </SelectContent>
          </Select>
          {limpar}
        </div>
      );
    }
    case 'relacionamento':
      // Janela de pesquisa (paginada no banco) em vez de lista: funciona com qualquer quantidade de registros.
      return (
        <div className="flex min-w-0 gap-1">
          <Button
            {...comum}
            type="button"
            variant="outline"
            onClick={() => setPesquisando(true)}
            className={cn('min-w-0 flex-1 justify-start font-normal', className)}
            aria-haspopup="dialog">
            <SearchIcon className="text-muted-foreground" />
            <span className={cn('truncate', !valor && 'text-muted-foreground')}>
              {valor ? rotulo || `Registro #${valor}` : campo.placeholder || `Escolher ${campo.destinoNome ?? 'registro'}...`}
            </span>
          </Button>
          {limpar}
          <PesquisaRegistros
            aberto={pesquisando}
            aoFechar={() => {
              setPesquisando(false);
              aoFechar?.();
            }}
            chave={campo.chave}
            formulario={formulario}
            titulo={`Escolher ${campo.destinoNome ?? 'registro'}`}
            aoEscolher={([escolhido]) => escolhido && aoAlterar(escolhido.id, escolhido.rotulo)}
            aoLimpar={naTabela && podeLimpar ? () => aoAlterar('') : undefined}
          />
        </div>
      );
    default:
      return <Input {...digitado} type="text" onChange={(e) => aoAlterar(e.target.value)} maxLength={255} />;
  }
}
