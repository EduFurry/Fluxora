import { EntradaNumero } from '@/components/registros/entrada-numero';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ehNumerico, type FormatoCampo, type TipoCampo } from '@/lib/schemas/entidades';
import { descreverPadrao } from '@/lib/schemas/regras';
import { cn } from '@/lib/utils_shadcn';
import { ChevronDownIcon } from 'lucide-react';

type Props = {
  tipo: TipoCampo;
  placeholder?: string;
  destino?: string | null;
  formato: FormatoCampo;
  /** Valor padrão, como editado no construtor. */ padrao?: string;
};

/**
 * Prévia (não interativa) do input de um campo, como ele aparecerá no formulário.
 */
export function PreviaCampo({ tipo, placeholder, destino, formato, padrao = '' }: Props) {
  const comum = {
    value: descreverPadrao(tipo, padrao, formato),
    readOnly: true,
    tabIndex: -1,
    'aria-hidden': true,
    placeholder,
    className: 'pointer-events-none',
  } as const;

  if (ehNumerico(tipo)) return <EntradaNumero {...comum} tipo={tipo} formato={formato} />;

  switch (tipo) {
    case 'texto_longo':
      return <Textarea {...comum} className="pointer-events-none min-h-16 resize-none" />;
    case 'data':
      return <Input {...comum} type="text" placeholder={placeholder || 'dd/mm/aaaa'} />;
    case 'data_hora':
      return <Input {...comum} type="text" placeholder={placeholder || 'dd/mm/aaaa hh:mm'} />;
    case 'opcao':
    case 'relacionamento':
      return (
        <div
          className="border-input text-muted-foreground pointer-events-none flex h-8 min-w-0 items-center justify-between gap-1 rounded-lg border px-2.5 text-sm dark:bg-input/30"
          aria-hidden>
          <span className={cn('truncate', comum.value && 'text-foreground')}>
            {comum.value || placeholder || (tipo === 'opcao' ? 'Selecione...' : `Selecione ${destino ?? 'um registro'}...`)}
          </span>
          <ChevronDownIcon className="size-4 shrink-0" />
        </div>
      );
    default:
      return <Input {...comum} type="text" />;
  }
}
