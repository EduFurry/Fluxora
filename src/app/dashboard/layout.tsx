import { AppSidebar } from '@/components/app-sidebar';
import { ProvedorNotificacao } from '@/components/notificacoes/provedor';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { listarArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { resumirNotificacao } from '@/lib/notificacoes';
import { cookies } from 'next/headers';

export default async function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const usuario = await exigirSessao();
  const [lista_area, resumo] = await Promise.all([listarArea(usuario.id), resumirNotificacao(usuario.id)]);
  // Mantém a sidebar aberta/recolhida entre recarregamentos (cookie gravado pelo SidebarProvider).
  const sidebarAberta = (await cookies()).get('sidebar_state')?.value !== 'false';

  return (
    <ProvedorNotificacao inicial={resumo}>
      <SidebarProvider defaultOpen={sidebarAberta}>
        <AppSidebar usuario={{ name: usuario.nome, email: usuario.email }} lista_area={lista_area} />
        <SidebarInset>{children}</SidebarInset>
      </SidebarProvider>
    </ProvedorNotificacao>
  );
}
