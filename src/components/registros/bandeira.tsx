import { CLASSE_BANDEIRA, type Cor } from '@/lib/schemas/cores';
import { cn } from '@/lib/utils_shadcn';
import { FlagIcon } from 'lucide-react';

/** Bandeira de uma opção. Vai sempre ao lado do texto dela: sozinha, não diria nada a quem não distingue as cores. */
export const Bandeira = ({ cor, className }: { cor: Cor; className?: string }) => (
  <FlagIcon aria-hidden className={cn('inline-block size-3.5 shrink-0 fill-current align-[-0.15em]', CLASSE_BANDEIRA[cor], className)} />
);

/** A opção como aparece numa lista de escolha: a bandeira, se ela tiver uma, e o texto. */
export const nomearOpcao = ({ rotulo, cor }: { rotulo: string; cor?: Cor }): React.ReactNode =>
  cor ? (
    <>
      <Bandeira cor={cor} />
      {rotulo}
    </>
  ) : (
    rotulo
  );
