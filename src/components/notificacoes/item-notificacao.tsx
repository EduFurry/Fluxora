import { IconeCategoria } from '@/components/notificacoes/icone-categoria';
import type { MudancaColuna, NotificacaoTela } from '@/components/notificacoes/tipos';
import { filtroRegistro, PARAMETRO_FILTRO } from '@/lib/schemas/filtros';
import { CLASSE_CATEGORIA } from '@/lib/schemas/notificacoes';
import { cn } from '@/lib/utils_shadcn';

/** Tela da entidade, só com os registros da notificação. Se eles foram excluídos, com os de sempre. */
export function linkNotificacao({ areaId, entidadeId, lista_registro }: Pick<NotificacaoTela, 'areaId' | 'entidadeId' | 'lista_registro'>) {
  const caminho = `/dashboard/areas/${areaId}/entidades/${entidadeId}`;

  return lista_registro.length ? `${caminho}?${new URLSearchParams({ [PARAMETRO_FILTRO]: JSON.stringify(filtroRegistro(lista_registro)) })}` : caminho;
}

/** "Valor: R$ 100,00 → R$ 150,00", uma por linha. */
export function ListaMudanca({ lista_mudanca, maximo = Infinity }: { lista_mudanca: MudancaColuna[]; maximo?: number }) {
  if (!lista_mudanca.length) return null;

  const total = lista_mudanca.length;
  // Uma linha dizendo "e mais 1" ocuparia o lugar da própria mudança.
  const lista_visivel = total > maximo + 1 ? lista_mudanca.slice(0, maximo) : lista_mudanca;

  return (
    <ul className="grid gap-0.5 text-sm">
      {lista_visivel.map(({ chave, coluna, de, para }) => (
        <li key={chave} className="wrap-break-word">
          {coluna}: <span className="line-through opacity-70">{de || 'vazio'}</span> → <strong className="font-semibold">{para || 'vazio'}</strong>
        </li>
      ))}
      {lista_visivel.length < total && <li className="opacity-70">e mais {total - lista_visivel.length} colunas</li>}
    </ul>
  );
}

/** Uma notificação: o que aconteceu, quem fez, quando e o que mudou. */
export function ItemNotificacao({ notificacao, children }: { notificacao: NotificacaoTela; children?: React.ReactNode }) {
  const { categoria, titulo, descricao, lista_mudanca, quando } = notificacao;

  return (
    <div className="flex min-w-0 gap-3">
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-full', CLASSE_CATEGORIA[categoria].fundo)}>
        <IconeCategoria categoria={categoria} className="text-current dark:text-current" />
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <div>
          <p className="font-medium wrap-break-word">{titulo}</p>
          <p className="text-muted-foreground text-sm wrap-break-word">
            {descricao} · <span className="whitespace-nowrap tabular-nums">{quando}</span>
          </p>
        </div>
        <ListaMudanca lista_mudanca={lista_mudanca} />
        {children}
      </div>
    </div>
  );
}
