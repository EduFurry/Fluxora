import { Input } from '@/components/ui/input';
import { type FormatoCampo, SIMBOLOS_MOEDA, type TipoCampo } from '@/lib/schemas/entidades';
import { cn } from '@/lib/utils_shadcn';

type Props = React.ComponentProps<typeof Input> & { tipo: TipoCampo; formato: FormatoCampo };

/** Input de número, moeda (símbolo à esquerda) ou percentual (% à direita). O que se digita é só o número. */
export function EntradaNumero({ tipo, formato, className, placeholder, ...props }: Props) {
  const simbolo = tipo === 'moeda' ? SIMBOLOS_MOEDA[formato.moeda] : tipo === 'percentual' ? '%' : null;
  const entrada = (
    <Input
      {...props}
      type="text"
      // Como numa planilha: digitar substitui o valor (ex.: o 0 padrão) em vez de emendar nele.
      onFocus={(e) => e.target.select()}
      inputMode="decimal"
      placeholder={placeholder || (tipo === 'moeda' ? '0,00' : '0')}
      className={cn(className, tipo === 'moeda' && (formato.moeda === 'USD' ? 'pl-11' : 'pl-9'), tipo === 'percentual' && 'pr-8')}
    />
  );

  if (!simbolo) return entrada;

  return (
    <div className="relative">
      {entrada}
      <span
        aria-hidden
        className={cn('text-muted-foreground pointer-events-none absolute inset-y-0 flex items-center text-sm', tipo === 'moeda' ? 'left-2.5' : 'right-2.5')}>
        {simbolo}
      </span>
    </div>
  );
}
