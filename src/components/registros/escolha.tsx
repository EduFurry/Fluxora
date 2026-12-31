'use client';

import { nomearOpcao } from '@/components/registros/bandeira';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Cor } from '@/lib/schemas/cores';

type Props<T extends string> = {
  /** `cor`: a da bandeira que aparece antes do texto. */
  lista_item: { valor: T; rotulo: string; cor?: Cor }[];
  valor: T | null;
  aoEscolher: (valor: T) => void;
  /** Nome acessível do campo. */
  rotulo: string;
  placeholder?: string;
  tamanho?: 'sm' | 'default';
  desabilitado?: boolean;
  className?: string;
};

/** Lista de escolha simples (texto → valor), sobre o Select do Base UI. */
export function Escolha<T extends string>({ lista_item, valor, aoEscolher, rotulo, placeholder, tamanho = 'sm', desabilitado, className }: Props<T>) {
  return (
    <Select
      items={lista_item.map((item) => ({ value: item.valor, label: nomearOpcao(item) }))}
      value={valor}
      onValueChange={(novo) => novo !== null && aoEscolher(novo as T)}
      disabled={desabilitado}>
      <SelectTrigger size={tamanho} aria-label={rotulo} className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {lista_item.map((item) => (
          <SelectItem key={item.valor} value={item.valor}>
            {nomearOpcao(item)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
