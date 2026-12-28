'use client';

import { editarArea } from '@/app/actions/areas';
import { PastaIcone } from '@/components/areas/pasta-icone';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { type CorArea, LISTA_COR_AREA } from '@/lib/schemas/areas';
import { LoaderCircle } from 'lucide-react';
import { useState, useTransition } from 'react';
import { toast } from 'sonner';

type Props = { areaId: string; nome: string; descricao: string; cor: CorArea };

/** Nome, descrição e cor da pasta, com a pasta mudando de cor na hora. */
export function AreaForm({ areaId, ...inicial }: Props) {
  const [valor, setValor] = useState(inicial);
  const [salvando, startTransition] = useTransition();
  const mudou = valor.nome.trim() !== inicial.nome || valor.descricao.trim() !== inicial.descricao || valor.cor !== inicial.cor;

  function salvar(evento: React.FormEvent<HTMLFormElement>) {
    evento.preventDefault();

    startTransition(async () => {
      const resultado = await editarArea(areaId, valor);

      if (resultado?.erro) toast.error(resultado.erro);
      else toast.success('Alterações salvas.');
    });
  }

  return (
    <form onSubmit={salvar} className="grid gap-5">
      <div className="flex flex-wrap items-center gap-5">
        <PastaIcone cor={valor.cor} className="size-20 stroke-1" />
        <fieldset className="grid gap-2" disabled={salvando}>
          <legend className="mb-2 text-sm font-medium">Cor da pasta</legend>
          <div className="flex flex-wrap gap-1">
            {LISTA_COR_AREA.map((cor) => (
              <label
                key={cor}
                title={cor}
                className="hover:bg-muted has-checked:border-primary has-checked:bg-muted has-focus-visible:ring-ring/50 cursor-pointer rounded-lg border border-transparent p-1.5 transition-colors has-focus-visible:ring-3">
                <input
                  type="radio"
                  name="cor"
                  value={cor}
                  checked={valor.cor === cor}
                  onChange={() => setValor({ ...valor, cor })}
                  className="sr-only"
                  aria-label={cor}
                />
                <PastaIcone cor={cor} className="size-7" />
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="grid gap-2">
        <Label htmlFor="area-nome">Nome</Label>
        <Input id="area-nome" value={valor.nome} onChange={(e) => setValor({ ...valor, nome: e.target.value })} maxLength={150} required disabled={salvando} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="area-descricao">Descrição (opcional)</Label>
        <Textarea
          id="area-descricao"
          value={valor.descricao}
          onChange={(e) => setValor({ ...valor, descricao: e.target.value })}
          placeholder="Para que serve esta área?"
          maxLength={2000}
          disabled={salvando}
        />
      </div>

      <Button type="submit" className="justify-self-start" disabled={salvando || !mudou}>
        {salvando && <LoaderCircle className="animate-spin" />}
        Salvar alterações
      </Button>
    </form>
  );
}
