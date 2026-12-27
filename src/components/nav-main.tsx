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

const TOTAL_RECENTE = 5;
const LISTA_SECAO_ABERTA = ['areas', 'favoritas', 'recentes'];

const lista_pagina = [
  { titulo: 'Minhas áreas', url: '/dashboard', icone: HouseIcon },
  { titulo: 'Compartilhado comigo', url: '/dashboard/compartilhados', icone: UsersIcon },
];

const ehListaTexto = (valor: unknown): valor is string[] => Array.isArray(valor) && valor.every((item) => typeof item === 'string');

/** Sanfona "Áreas de trabalho": links das páginas de áreas e, dentro dela, as sanfonas de favoritas e acesso rápido. */
export function NavMain({ lista_area }: { lista_area: AreaNavegacao[] }) {
  const pathname = usePathname();
  const areaAtual = pathname.match(/^\/dashboard\/areas\/(\d+)(?:\/|$)/)?.[1];
  const { state, isMobile, setOpen, setOpenMobile } = useSidebar();
  const recolhida = state === 'collapsed' && !isMobile;
  const [lista_aberta, setListaAberta] = usePreferencia('fluxora:navegacao:sanfonas', LISTA_SECAO_ABERTA, ehListaTexto);

  // O layout não é refeito ao navegar; por isso favoritas e recentes são atualizadas aqui e gravadas em paralelo.
  const [lista_favorita, setListaFavorita] = useState(() => new Set(lista_area.filter((area) => area.favorita).map((area) => area.id)));
  const [lista_recente, setListaRecente] = useState(() =>
    lista_area
      .filter((area) => area.acessadoEm !== null)
      .sort((a, b) => b.acessadoEm! - a.acessadoEm!)
      .map((area) => area.id)
  );

  useEffect(() => {
    if (!areaAtual) return;

    setListaRecente((lista_atual) => [areaAtual, ...lista_atual.filter((id) => id !== areaAtual)]);
    registrarAcessoArea(areaAtual).catch(() => {});
  }, [areaAtual]);

  function marcarFavorita(id: string, favorita: boolean) {
    setListaFavorita((lista_atual) => {
      const lista_nova = new Set(lista_atual);

      if (favorita) lista_nova.add(id);
      else lista_nova.delete(id);

      return lista_nova;
    });
  }

  async function alternarFavorita(id: string) {
    const favorita = !lista_favorita.has(id);

    marcarFavorita(id, favorita);

    const resultado = await favoritarArea({ Espaco_trabalho_id: id, favorita }).catch(() => ({ erro: 'Não foi possível atualizar as favoritas.' }));

    if (!resultado) return;

    marcarFavorita(id, !favorita);
    toast.error(resultado.erro);
  }

  function alternarSecao(chave: string, abrir: boolean) {
    // Recolhida, a barra só mostra ícones: clicar em um expande a barra já com a seção aberta.
    if (recolhida) setOpen(true);

    const lista_outra = lista_aberta.filter((item) => item !== chave);

    setListaAberta(abrir || recolhida ? [...lista_outra, chave] : lista_outra);
  }

  const lista_sanfona = [
    {
      chave: 'favoritas',
      titulo: 'Favoritas',
      icone: StarIcon,
      vazio: 'Nenhuma área favorita',
      lista_item: lista_area.filter((area) => lista_favorita.has(area.id)),
    },
    {
      chave: 'recentes',
      titulo: 'Acesso rápido',
      icone: ClockIcon,
      vazio: 'Nenhum acesso recente',
      lista_item: lista_recente.flatMap((id) => lista_area.find((area) => area.id === id) ?? []).slice(0, TOTAL_RECENTE),
    },
  ];

  const seta = (chave: string) => <ChevronRightIcon className={cn('ml-auto transition-transform', lista_aberta.includes(chave) && 'rotate-90')} />;

  return (
    <SidebarGroup>
      <SidebarMenu>
        <Collapsible open={lista_aberta.includes('areas')} onOpenChange={(abrir) => alternarSecao('areas', abrir)} render={<SidebarMenuItem />}>
          <CollapsibleTrigger render={<SidebarMenuButton tooltip="Áreas de trabalho" />}>
            <FoldersIcon />
            <span>Áreas de trabalho</span>
            {seta('areas')}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <SidebarMenuSub className="mr-0 pr-0">
              {lista_pagina.map((pagina) => (
                <SidebarMenuSubItem key={pagina.url}>
                  <SidebarMenuSubButton isActive={pathname === pagina.url} render={<Link href={pagina.url} onClick={() => setOpenMobile(false)} />}>
                    <pagina.icone />
                    <span>{pagina.titulo}</span>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              ))}

              {lista_sanfona.map((sanfona) => (
                <Collapsible
                  key={sanfona.chave}
                  open={lista_aberta.includes(sanfona.chave)}
                  onOpenChange={(abrir) => alternarSecao(sanfona.chave, abrir)}
                  render={<SidebarMenuSubItem />}>
                  <CollapsibleTrigger render={<SidebarMenuSubButton className="w-full" render={<button type="button" />} />}>
                    <sanfona.icone />
                    <span className="truncate">{sanfona.titulo}</span>
                    {seta(sanfona.chave)}
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub className="mr-0 pr-0">
                      {sanfona.lista_item.length === 0 && <li className="text-muted-foreground px-2 py-1 text-xs">{sanfona.vazio}</li>}
                      {sanfona.lista_item.map((area) => {
                        const favorita = lista_favorita.has(area.id);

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
