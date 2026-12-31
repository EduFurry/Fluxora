'use client';

import type { CampoDisponivel, ItemLayout } from '@/components/formularios/construtor-formulario';
import { EntradaFixa, OperandoData } from '@/components/formularios/entrada-fixa';
import { EntradaNumero } from '@/components/registros/entrada-numero';
import { Escolha } from '@/components/registros/escolha';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ehData, ehNumerico, listarOpcao, type TipoCampo } from '@/lib/schemas/entidades';
import { ehTamanho, MAXIMO_REGRA_CAMPO, OPERADOR_REGRA_POR_TIPO, type RegraValor, rotuloOperador, totalValorRegra } from '@/lib/schemas/regras';
import { PlusIcon, XIcon } from 'lucide-react';

type Props = { campo: CampoDisponivel; item: ItemLayout; aoAlterar: (alteracao: Partial<ItemLayout>) => void };

/** Valor inicial de uma regra nova: nas datas, "hoje" é o caso mais comum. */
const novaRegra = (tipo: TipoCampo, atributo: string | null): RegraValor => ({
  atributo,
  operador: ehData(tipo) ? 'menor_igual' : OPERADOR_REGRA_POR_TIPO[tipo][0],
  valor: ehData(tipo) ? 'hoje' : '',
  valor2: ehData(tipo) ? 'hoje' : '',
});

/** Valor padrão do campo ao abrir o formulário para um novo registro. */
export function ValorPadrao({ campo, item, aoAlterar }: Props) {
  // Um objeto fixo poderia ser excluído ou deixar de cumprir as regras: não há valor padrão.
  if (campo.tipo === 'relacionamento') return null;

  return (
    <div className="grid gap-2">
      <Label htmlFor="prop-padrao">Valor padrão</Label>
      <EntradaFixa
        id="prop-padrao"
        coluna={campo}
        valor={item.padrao}
        aoAlterar={(padrao) => aoAlterar({ padrao })}
        rotulo="Valor padrão"
        vazio="Sem valor padrão"
        agora="Momento do preenchimento"
      />
    </div>
  );
}

/** Regras que o valor precisa cumprir; num objeto, regras sobre os atributos do registro escolhido. */
export function RegrasCampo({ campo, item, aoAlterar }: Props) {
  const ehObjeto = campo.tipo === 'relacionamento';
  const alterar = (indice: number, mudanca: Partial<RegraValor>) =>
    aoAlterar({ lista_regra: item.lista_regra.map((regra, i) => (i === indice ? { ...regra, ...mudanca } : regra)) });

  function adicionar() {
    const atributo = campo.lista_atributo[0];
    const tipo = ehObjeto ? atributo.tipo : campo.tipo;

    aoAlterar({ lista_regra: [...item.lista_regra, novaRegra(tipo, ehObjeto ? atributo.chave : null)] });
  }

  return (
    <div className="grid gap-2">
      <div>
        <p className="text-sm font-medium">Regras</p>
        <p className="text-muted-foreground text-xs">
          {ehObjeto
            ? `Só será possível escolher um registro de ${campo.destino ?? 'destino'} que cumpra todas.`
            : 'O valor precisa cumprir todas. Campo vazio só é recusado se for obrigatório.'}
        </p>
      </div>

      {item.lista_regra.map((regra, indice) => {
        const atributo = campo.lista_atributo.find((opcao) => opcao.chave === regra.atributo);
        const alvo = ehObjeto ? atributo : campo;

        if (!alvo) return null;

        const quantos = totalValorRegra(regra.operador);

        function entrada(chave: 'valor' | 'valor2', rotulo: string) {
          const comum = {
            value: regra[chave] ?? '',
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => alterar(indice, { [chave]: e.target.value }),
            placeholder: rotulo,
            'aria-label': rotulo,
            className: 'h-7',
          };

          if (ehTamanho(regra.operador)) return <Input {...comum} inputMode="numeric" placeholder="Quantidade de caracteres" />;
          if (ehNumerico(alvo!.tipo)) return <EntradaNumero {...comum} tipo={alvo!.tipo} formato={alvo!.formato} />;
          if (ehData(alvo!.tipo)) return <OperandoData valor={regra[chave] ?? ''} aoAlterar={(valor) => alterar(indice, { [chave]: valor })} rotulo={rotulo} />;
          if (alvo!.tipo === 'opcao')
            return (
              <Escolha
                lista_item={listarOpcao(alvo!.formato)}
                valor={regra[chave] || null}
                aoEscolher={(valor) => alterar(indice, { [chave]: valor })}
                rotulo="Opção"
                placeholder="Escolha a opção"
                className="w-full"
              />
            );

          return <Input {...comum} maxLength={255} />;
        }

        return (
          <div key={indice} className="bg-muted/40 grid gap-1.5 rounded-lg border p-2" role="group" aria-label={`Regra ${indice + 1}`}>
            {ehObjeto && (
              <Escolha
                lista_item={campo.lista_atributo.map((opcao) => ({ valor: opcao.chave, rotulo: opcao.nome }))}
                valor={regra.atributo ?? null}
                aoEscolher={(chave) => {
                  const novo = campo.lista_atributo.find((opcao) => opcao.chave === chave)!;

                  alterar(indice, novaRegra(novo.tipo, chave));
                }}
                rotulo="Atributo do objeto"
                className="w-full"
              />
            )}
            <div className="flex items-center gap-1">
              <Escolha
                lista_item={OPERADOR_REGRA_POR_TIPO[alvo.tipo].map((operador) => ({ valor: operador, rotulo: rotuloOperador(operador, alvo.tipo) }))}
                valor={regra.operador}
                aoEscolher={(operador) => alterar(indice, { operador })}
                rotulo="Condição"
                className="min-w-0 flex-1"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => aoAlterar({ lista_regra: item.lista_regra.filter((_, i) => i !== indice) })}
                aria-label={`Remover regra ${indice + 1}`}>
                <XIcon />
              </Button>
            </div>
            {quantos >= 1 && entrada('valor', quantos === 2 ? 'De' : 'Valor')}
            {quantos === 2 && (
              <>
                <span className="text-muted-foreground text-center text-xs">e</span>
                {entrada('valor2', 'Até')}
              </>
            )}
          </div>
        );
      })}

      {ehObjeto && !campo.lista_atributo.length ? (
        <p className="text-muted-foreground text-xs">Esta entidade não tem atributos que possam ser usados em regras.</p>
      ) : (
        <Button type="button" variant="outline" size="sm" onClick={adicionar} disabled={item.lista_regra.length >= MAXIMO_REGRA_CAMPO}>
          <PlusIcon />
          Adicionar regra
        </Button>
      )}
    </div>
  );
}
