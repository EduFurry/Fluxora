import { AppSidebar } from '@/components/app-sidebar';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { listarArea } from '@/lib/acesso';
import { exigirSessao } from '@/lib/dal';
import { cookies } from 'next/headers';

export default async function DashboardLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const usuario = await exigirSessao();
  const lista_area = await listarArea(usuario.id);
  // Mantém a sidebar aberta/recolhida entre recarregamentos (cookie gravado pelo SidebarProvider).
  const sidebarAberta = (await cookies()).get('sidebar_state')?.value !== 'false';

  return (
    <SidebarProvider defaultOpen={sidebarAberta}>
      <AppSidebar usuario={{ name: usuario.nome, email: usuario.email }} lista_area={lista_area} />
      <SidebarInset>{children}</SidebarInset>
    </SidebarProvider>
  );
}
