'use client';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

type Props<T extends string> = {
  lista_item: { valor: T; rotulo: string }[];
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
      items={lista_item.map((item) => ({ value: item.valor, label: item.rotulo }))}
      value={valor}
      onValueChange={(novo) => novo !== null && aoEscolher(novo as T)}
      disabled={desabilitado}>
      <SelectTrigger size={tamanho} aria-label={rotulo} className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {lista_item.map((item) => (
          <SelectItem key={item.valor} value={item.valor}>
            {item.rotulo}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
