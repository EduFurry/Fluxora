'use client';

import { salvarRegraNotificacao } from '@/app/actions/notificacoes';
import { editarRegra, EditorRegra, lerRegraEditada, novaRegra } from '@/components/notificacoes/editor-regra';
import type { ColunaTabela, FluxoEntidade } from '@/components/registros/tipos';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { MAXIMO_REGRA_NOTIFICACAO, type RegraNotificacao } from '@/lib/schemas/notificacoes';
import { BellIcon, LoaderCircle, PlusIcon } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useState, useTransition } from 'react';
import { toast } from 'sonner';

type Props = {
  areaId: string;
  entidadeId: string;
  lista_coluna: ColunaTabela[];
  lista_regra: RegraNotificacao[];
  /** Nomes dos registros escolhidos nas condições, por ID. */
  nomePorId: Record<string, string>;
  /** Fluxos que chegam aqui: o que vem deles é avisado pelas regras deles. */
  lista_entrada: FluxoEntidade['lista_entrada'];
};

/** O que avisa quem vê a entidade (só o dono altera; vale para todos). */
export function RegrasEntidade(props: Props) {
  const [aberto, setAberto] = useState(false);
  const { length: total } = props.lista_regra;

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setAberto(true)} title="Avisar quem vê estes registros quando algo acontecer">
        <BellIcon />
        Notificações{total > 0 && ` (${total})`}
      </Button>
      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_1fr_auto] sm:max-w-3xl">
          {aberto && <Editor {...props} aoFechar={() => setAberto(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Editor({
  areaId,
  entidadeId,
  lista_coluna,
  lista_regra: lista_salva,
  nomePorId: nomeSalvo,
  lista_entrada,
  aoFechar,
}: Props & { aoFechar: () => void }) {
  const [lista_regra, setListaRegra] = useState(() => lista_salva.map((regra, i) => editarRegra(regra, `inicial-${i}`)));
  const [nomePorId, setNomePorId] = useState(nomeSalvo);
  const [salvando, startTransition] = useTransition();

  function salvar() {
    const lista_nova = lerRegraEditada(lista_regra, lista_coluna);

    if ('erro' in lista_nova) return void toast.error(lista_nova.erro);

    startTransition(async () => {
      const resultado = await salvarRegraNotificacao(entidadeId, lista_nova);

      if ('erro' in resultado) return void toast.error(resultado.erro);

      toast.success('Notificações salvas.');
      aoFechar();
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Notificações</DialogTitle>
        <DialogDescription>
          Avise quem vê esta entidade quando algo acontecer nela. Cada pessoa só é avisada das colunas que pode ver. Mudanças aqui valem para o que acontecer
          daqui em diante.
        </DialogDescription>
      </DialogHeader>

      <div className="grid min-h-0 content-start gap-3 overflow-auto">
        {lista_entrada.length > 0 && (
          <p className="bg-muted/60 rounded-lg p-3 text-sm">
            O que vem de{' '}
            {lista_entrada.map(({ id, nome }, i) => (
              <Fragment key={id}>
                {i > 0 && (i === lista_entrada.length - 1 ? ' e ' : ', ')}
                <Link href={`/dashboard/areas/${areaId}/fluxos/${id}/editar`} className="font-medium underline underline-offset-3">
                  {nome}
                </Link>
              </Fragment>
            ))}{' '}
            é avisado pelas notificações do próprio fluxo.
          </p>
        )}
        {lista_regra.length ? (
          <EditorRegra
            lista_regra={lista_regra}
            aoAlterar={setListaRegra}
            lista_coluna={lista_coluna}
            nomePorId={nomePorId}
            aoNomear={(novo) => setNomePorId((atual) => ({ ...atual, ...novo }))}
            rotularAusente={() => 'Coluna excluída'}
            desabilitado={salvando}
          />
        ) : (
          <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center">
            Nenhuma notificação ainda. Exemplo: <em>alguém alterar Valor → advertência, guardada por 15 dias</em>.
          </p>
        )}
      </div>

      <DialogFooter className="sm:justify-between">
        <Button
          variant="outline"
          onClick={() => setListaRegra((atual) => [...atual, novaRegra()])}
          disabled={salvando || lista_regra.length >= MAXIMO_REGRA_NOTIFICACAO}>
          <PlusIcon />
          Nova notificação
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={aoFechar} disabled={salvando}>
            Cancelar
          </Button>
          <Button onClick={salvar} disabled={salvando}>
            {salvando && <LoaderCircle className="animate-spin" />}
            Salvar notificações
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
