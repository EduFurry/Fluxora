import { hoje } from '@/lib/datas';
import { dataHoraValida, dataValida, lerNumero, numeroParaTela } from '@/lib/formatos';
import { ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import { type CampoComRegras, estaVazio, problemaDoValor } from '@/lib/schemas/regras';
import { z } from 'zod';

/** Regra de preenchimento de um campo, já combinando a entidade e o formulário. */
export type RegraCampo = CampoComRegras & { chave: string; obrigatorio: boolean };

/** Valor como está no formulário: texto em quase tudo; sim/não é booleano. */
export type ValorEntrada = string | boolean;

export type ValoresEntrada = Record<string, ValorEntrada>;

/**
 * Valor validado e normalizado. Número, moeda e percentual viram `number` (15% = 15);
 * data fica `AAAA-MM-DD`; data e hora, `AAAA-MM-DDTHH:MM` (hora local);
 * relacionamento é o ID do registro de destino (texto); vazio vira `null`.
 */
export type ValorRegistro = string | number | boolean | null;

const LIMITES_TEXTO: Partial<Record<TipoCampo, number>> = { texto: 255, texto_longo: 10_000 };

/** Dias aceitos como "hoje" ao conferir cada campo, pela chave (ver `problemaDoValor`). */
export type DiasDoCampo = (chave: string) => string[];

/**
 * Valor original de um registro em edição. Um valor que não mudou pode ser conferido também
 * contra os dias em que o registro foi salvo: editar a observação de um pedido antigo não
 * obriga a mexer na data de entrega que já passou.
 */
export const diasDaEdicao =
  (entradas: Record<string, unknown>, originais: Record<string, unknown> | null, diasSalvos: string[]): DiasDoCampo =>
  (chave) =>
    originais && (entradas[chave] || '') === (originais[chave] || '') ? [hoje(), ...diasSalvos] : [hoje()];

/** Problema do valor em relação ao tipo do campo (não às regras), ou `null`. */
function erroDoTipo(rotulo: string, tipo: TipoCampo, valor: string | number | null): string | null {
  if (ehNumerico(tipo)) return valor === null ? `"${rotulo}" precisa ser um número.` : null;

  const texto = String(valor);

  switch (tipo) {
    case 'data':
      return dataValida(texto) ? null : `"${rotulo}" precisa ser uma data válida.`;
    case 'data_hora':
      return dataHoraValida(texto) ? null : `"${rotulo}" precisa ser uma data e hora válidas.`;
    case 'relacionamento':
      return /^[1-9]\d{0,18}$/.test(texto) ? null : `Escolha um registro válido em "${rotulo}".`;
    default: {
      const limite = LIMITES_TEXTO[tipo] ?? 255;

      return texto.length > limite ? `"${rotulo}" passa do limite de ${limite} caracteres.` : null;
    }
  }
}

function schemaDoCampo(campo: RegraCampo, dias: string[]) {
  const { rotulo, tipo, obrigatorio } = campo;

  // Sim/não sempre tem valor: desmarcado é "não".
  if (tipo === 'booleano')
    return z
      .boolean(`Valor inválido em "${rotulo}".`)
      .default(false)
      .superRefine((valor, ctx) => {
        const problema = problemaDoValor(campo, valor, dias);

        if (problema) ctx.addIssue({ code: 'custom', message: problema });
      });

  return z
    .string(`Valor inválido em "${rotulo}".`)
    .default('')
    .transform((bruto, ctx): ValorRegistro => {
      const texto = bruto.trim();
      const erro = (message: string) => ctx.addIssue({ code: 'custom', message });

      if (!texto) {
        if (obrigatorio) erro(`Preencha "${rotulo}".`);
        return null;
      }

      const valor = ehNumerico(tipo) ? lerNumero(texto, tipo) : texto;
      const invalido = erroDoTipo(rotulo, tipo, valor);

      if (invalido) {
        erro(invalido);
        return null;
      }

      const problema = problemaDoValor(campo, valor, dias);

      if (problema) erro(problema);

      return valor;
    });
}

/**
 * Monta o schema zod de um registro a partir das regras dos campos do formulário.
 * Chaves que não estão no formulário são descartadas. As regras sobre atributos de objetos
 * precisam dos dados do registro escolhido e são conferidas à parte, no servidor.
 */
export function montarSchemaRegistro(regras: RegraCampo[], dias: DiasDoCampo = () => [hoje()]) {
  return z.object(Object.fromEntries(regras.map((regra) => [regra.chave, schemaDoCampo(regra, dias(regra.chave))])));
}

/**
 * O que um registro já salvo tem em desacordo com o formulário (obrigatoriedade e regras),
 * pela chave do campo. Vazio = nada a corrigir. `objetos` traz os valores do registro
 * escolhido em cada campo de objeto.
 */
export function pendenciasDoRegistro(
  campos: RegraCampo[],
  valores: Record<string, unknown>,
  objetos: Record<string, Record<string, unknown>>,
  dias: string[]
): Record<string, string> {
  const pendencias: Record<string, string> = {};

  for (const campo of campos) {
    const objeto = objetos[campo.chave];
    const valor = campo.tipo === 'relacionamento' ? (objeto ? 'escolhido' : null) : valores[campo.chave];
    const problema =
      campo.obrigatorio && campo.tipo !== 'booleano' && estaVazio(valor) ? `Preencha "${campo.rotulo}".` : problemaDoValor(campo, valor, dias, objeto);

    if (problema) pendencias[campo.chave] = problema;
  }

  return pendencias;
}

/** Primeira mensagem de erro de cada campo, pela chave. */
export function errosPorCampo(erro: z.ZodError): Record<string, string> {
  const erros: Record<string, string> = {};

  for (const issue of erro.issues) {
    const chave = String(issue.path[0] ?? '');

    if (chave && !erros[chave]) erros[chave] = issue.message;
  }

  return erros;
}

/** Converte o valor guardado em `registros.dados` no valor que o input do formulário usa. */
export function valorParaEntrada(tipo: TipoCampo, valor: unknown): ValorEntrada {
  if (tipo === 'booleano') return valor === true;
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') return numeroParaTela(valor);

  return String(valor);
}
