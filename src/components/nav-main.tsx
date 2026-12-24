'use client';

import { favoritarArea, registrarAcessoArea } from '@/app/actions/areas';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '@/components/ui/sidebar';
import { usePreferencia } from '@/hooks/use-preferencia';
import type { AreaNavegacao } from '@/lib/acesso';
import { cn } from '@/lib/utils_shadcn';
import { ChevronRightIcon, ClockIcon, FolderIcon, FoldersIcon, HouseIcon, StarIcon, UsersIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

const TOTAL_RECENTES = 5;
const SECOES_ABERTAS = ['areas', 'favoritas', 'recentes'];

const paginas = [
  { titulo: 'Minhas áreas', url: '/dashboard', icone: HouseIcon },
  { titulo: 'Compartilhado comigo', url: '/dashboard/compartilhados', icone: UsersIcon },
];

const listaDeTextos = (valor: unknown): valor is string[] => Array.isArray(valor) && valor.every((item) => typeof item === 'string');

/** Sanfona "Áreas de trabalho": links das páginas de áreas e, dentro dela, as sanfonas de favoritas e acesso rápido. */
export function NavMain({ areas }: { areas: AreaNavegacao[] }) {
  const pathname = usePathname();
  const areaAtual = pathname.match(/^\/dashboard\/areas\/(\d+)(?:\/|$)/)?.[1];
  const { state, isMobile, setOpen, setOpenMobile } = useSidebar();
  const recolhida = state === 'collapsed' && !isMobile;
  const [abertas, setAbertas] = usePreferencia('fluxora:navegacao:sanfonas', SECOES_ABERTAS, listaDeTextos);

  // O layout não é refeito ao navegar; por isso favoritas e recentes são atualizadas aqui e gravadas em paralelo.
  const [favoritas, setFavoritas] = useState(() => new Set(areas.filter((area) => area.favorita).map((area) => area.id)));
  const [recentes, setRecentes] = useState(() =>
    areas
      .filter((area) => area.acessadoEm !== null)
      .sort((a, b) => b.acessadoEm! - a.acessadoEm!)
      .map((area) => area.id)
  );

  useEffect(() => {
    if (!areaAtual) return;

    setRecentes((atuais) => [areaAtual, ...atuais.filter((id) => id !== areaAtual)]);
    registrarAcessoArea(areaAtual).catch(() => {});
  }, [areaAtual]);

  function marcarFavorita(id: string, favorita: boolean) {
    setFavoritas((atuais) => {
      const novas = new Set(atuais);

      if (favorita) novas.add(id);
      else novas.delete(id);

      return novas;
    });
  }

  async function alternarFavorita(id: string) {
    const favorita = !favoritas.has(id);

    marcarFavorita(id, favorita);

    const resultado = await favoritarArea({ Espaco_trabalho_id: id, favorita }).catch(() => ({ erro: 'Não foi possível atualizar as favoritas.' }));

    if (!resultado) return;

    marcarFavorita(id, !favorita);
    toast.error(resultado.erro);
  }

  function alternarSecao(chave: string, abrir: boolean) {
    // Recolhida, a barra só mostra ícones: clicar em um expande a barra já com a seção aberta.
    if (recolhida) setOpen(true);

    const outras = abertas.filter((item) => item !== chave);

    setAbertas(abrir || recolhida ? [...outras, chave] : outras);
  }

  const sanfonas = [
    { chave: 'favoritas', titulo: 'Favoritas', icone: StarIcon, vazio: 'Nenhuma área favorita', itens: areas.filter((area) => favoritas.has(area.id)) },
    {
      chave: 'recentes',
      titulo: 'Acesso rápido',
      icone: ClockIcon,
      vazio: 'Nenhum acesso recente',
      itens: recentes.flatMap((id) => areas.find((area) => area.id === id) ?? []).slice(0, TOTAL_RECENTES),
    },
  ];

  const seta = (chave: string) => <ChevronRightIcon className={cn('ml-auto transition-transform', abertas.includes(chave) && 'rotate-90')} />;

  return (
    <SidebarGroup>
      <SidebarMenu>
        <Collapsible open={abertas.includes('areas')} onOpenChange={(abrir) => alternarSecao('areas', abrir)} render={<SidebarMenuItem />}>
          <CollapsibleTrigger render={<SidebarMenuButton tooltip="Áreas de trabalho" />}>
            <FoldersIcon />
            <span>Áreas de trabalho</span>
            {seta('areas')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SidebarMenuSub className="mr-0 pr-0">
              {paginas.map((pagina) => (
                <SidebarMenuSubItem key={pagina.url}>
                  <SidebarMenuSubButton isActive={pathname === pagina.url} render={<Link href={pagina.url} onClick={() => setOpenMobile(false)} />}>
                    <pagina.icone />
                    <span>{pagina.titulo}</span>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              ))}

              {sanfonas.map((sanfona) => (
                <Collapsible
                  key={sanfona.chave}
                  open={abertas.includes(sanfona.chave)}
                  onOpenChange={(abrir) => alternarSecao(sanfona.chave, abrir)}
                  render={<SidebarMenuSubItem />}>
                  <CollapsibleTrigger render={<SidebarMenuSubButton className="w-full" render={<button type="button" />} />}>
                    <sanfona.icone />
                    <span className="truncate">{sanfona.titulo}</span>
                    {seta(sanfona.chave)}
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub className="mr-0 pr-0">
                      {sanfona.itens.length === 0 && <li className="text-muted-foreground px-2 py-1 text-xs">{sanfona.vazio}</li>}
                      {sanfona.itens.map((area) => {
                        const favorita = favoritas.has(area.id);

                        return (
                          <SidebarMenuSubItem key={area.id} className="group/area">
                            <SidebarMenuSubButton
                              className="pr-8"
                              title={area.nome}
                              isActive={area.id === areaAtual}
                              render={<Link href={`/dashboard/areas/${area.id}`} onClick={() => setOpenMobile(false)} />}>
                              <FolderIcon className="fill-amber-400 stroke-amber-500 dark:fill-amber-500 dark:stroke-amber-600" />
                              <span>{area.nome}</span>
                            </SidebarMenuSubButton>
                            <SidebarMenuAction
                              className={cn('top-1', !favorita && 'group-focus-within/area:opacity-100 group-hover/area:opacity-100 md:opacity-0')}
                              aria-pressed={favorita}
                              aria-label={`Favoritar ${area.nome}`}
                              title={favorita ? 'Remover das favoritas' : 'Adicionar às favoritas'}
                              onClick={() => alternarFavorita(area.id)}>
                              <StarIcon className={cn(favorita && 'fill-amber-400 stroke-amber-500')} />
                            </SidebarMenuAction>
                          </SidebarMenuSubItem>
                        );
                      })}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </Collapsible>
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </Collapsible>
      </SidebarMenu>
    </SidebarGroup>
  );
}
