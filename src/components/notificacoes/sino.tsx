'use client';

import { useNotificacao } from '@/components/notificacoes/provedor';
import { contarNotificacao, SinalNotificacao, somarSinal } from '@/components/notificacoes/sinal';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils_shadcn';
import { BellIcon } from 'lucide-react';
import Link from 'next/link';

/** Atalho para as notificações em telas pequenas, onde o menu lateral fica escondido. */
export function SinoNotificacao({ className }: { className?: string }) {
  const sinal = somarSinal(useNotificacao().resumo);

  return (
    <Link
      href="/dashboard/notificacoes"
      aria-label={sinal ? contarNotificacao(sinal.total) : 'Notificações'}
      className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'relative', className)}>
      <BellIcon />
      <SinalNotificacao sinal={sinal} className="absolute -top-0.5 -right-1 h-4.5 min-w-4.5 px-1" />
    </Link>
  );
}
