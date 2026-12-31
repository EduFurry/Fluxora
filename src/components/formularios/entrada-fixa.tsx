'use client';

import { EntradaNumero } from '@/components/registros/entrada-numero';
import { Escolha } from '@/components/registros/escolha';
import { Input } from '@/components/ui/input';
import { agora, hoje } from '@/lib/datas';
import { ehNumerico, type FormatoCampo, listarOpcao, type TipoCampo } from '@/lib/schemas/entidades';

type Props = {
  coluna: { tipo: TipoCampo; formato: FormatoCampo };
  /** Como se digita ('' = nenhum); datas aceitam `hoje+N` e data e hora, `agora`. */
  valor: string;
  aoAlterar: (valor: string) => void;
  /** Nome acessível do campo. */
  rotulo: string;
  /** Como se chama a falta de valor: "Sem valor padrão", "Deixar vazia". */
  vazio: string;
  /** Como se chama o momento em que o valor é aplicado, nas colunas de data e hora. */
  agora: string;
  id?: string;
};

/** Valor definido por quem configura e aplicado sozinho depois: padrão de um formulário, valor fixo de um fluxo. */
export function EntradaFixa({ coluna: { tipo, formato }, valor, aoAlterar, rotulo, vazio, agora: rotuloAgora, id }: Props) {
  const comum = { id, 'aria-label': rotulo, value: valor, onChange: (e: React.ChangeEvent<HTMLInputElement>) => aoAlterar(e.target.value) };

  if (ehNumerico(tipo)) return <EntradaNumero {...comum} tipo={tipo} formato={formato} placeholder={vazio} />;

  switch (tipo) {
    case 'data':
      return <OperandoData valor={valor} aoAlterar={aoAlterar} rotulo={rotulo} vazio={vazio} />;
    case 'data_hora':
      return (
        <div className="grid gap-1.5">
          <Escolha
            lista_item={[
              { valor: 'nenhum', rotulo: vazio },
              { valor: 'agora', rotulo: rotuloAgora },
              { valor: 'fixa', rotulo: 'Data e hora fixas' },
            ]}
            valor={!valor ? 'nenhum' : valor === 'agora' ? 'agora' : 'fixa'}
            aoEscolher={(modo) => aoAlterar(modo === 'nenhum' ? '' : modo === 'agora' ? 'agora' : agora())}
            rotulo={rotulo}
            className="w-full"
          />
          {valor && valor !== 'agora' && <Input {...comum} type="datetime-local" />}
        </div>
      );
    case 'opcao':
      return (
        <Escolha
          lista_item={[{ valor: 'nenhum', rotulo: vazio }, ...listarOpcao(formato)]}
          valor={valor || 'nenhum'}
          aoEscolher={(opcao) => aoAlterar(opcao === 'nenhum' ? '' : opcao)}
          rotulo={rotulo}
          className="w-full"
        />
      );
    default:
      return <Input {...comum} placeholder={vazio} maxLength={tipo === 'texto' ? 255 : 500} />;
  }
}

/** Data fixa ou contada a partir de hoje (`hoje`, `hoje+2`, `hoje-30`). `vazio` = nome da escolha "nenhuma data"; sem ele, a data é obrigatória. */
export function OperandoData({ valor, aoAlterar, rotulo, vazio }: { valor: string; aoAlterar: (valor: string) => void; rotulo: string; vazio?: string }) {
  const modo =
    vazio && !valor ? 'nenhum' : valor === 'hoje' ? 'hoje' : valor.startsWith('hoje+') ? 'depois' : valor.startsWith('hoje-') ? 'antes' : ('fixa' as const);
  const dias = valor.slice('hoje+'.length);

  return (
    <div className="grid gap-1.5">
      <Escolha
        lista_item={[
          ...(vazio ? [{ valor: 'nenhum' as const, rotulo: vazio }] : []),
          { valor: 'hoje', rotulo: 'Hoje' },
          { valor: 'depois', rotulo: 'Dias depois de hoje' },
          { valor: 'antes', rotulo: 'Dias antes de hoje' },
          { valor: 'fixa', rotulo: 'Data fixa' },
        ]}
        valor={modo}
        aoEscolher={(novo) => aoAlterar({ nenhum: '', hoje: 'hoje', depois: 'hoje+1', antes: 'hoje-1', fixa: hoje() }[novo])}
        rotulo={rotulo}
        className="w-full"
      />
      {(modo === 'depois' || modo === 'antes') && (
        <label className="text-muted-foreground flex items-center gap-2 text-xs">
          <Input
            inputMode="numeric"
            value={dias}
            onChange={(e) => aoAlterar(`hoje${modo === 'depois' ? '+' : '-'}${e.target.value.replace(/\D/g, '').slice(0, 4)}`)}
            aria-label="Quantidade de dias"
            className="h-7 w-20"
          />
          {dias === '1' ? 'dia' : 'dias'} {modo === 'depois' ? 'depois' : 'antes'} de hoje
        </label>
      )}
      {modo === 'fixa' && <Input type="date" value={valor} onChange={(e) => aoAlterar(e.target.value)} aria-label={rotulo} className="h-7" />}
    </div>
  );
}
