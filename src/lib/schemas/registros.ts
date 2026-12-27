import { hoje } from '@/lib/datas';
import { dataHoraValida, dataValida, lerNumero, numeroParaTela } from '@/lib/formatos';
import { ehNumerico, type TipoCampo } from '@/lib/schemas/entidades';
import { type CampoComRegra, estaVazio, problemaValor } from '@/lib/schemas/regras';
import { z } from 'zod';

/** Regra de preenchimento de um campo, já combinando a entidade e o formulário. */
export type RegraCampo = CampoComRegra & { chave: string; obrigatorio: boolean };

/** Valor como está no formulário: texto em quase tudo; sim/não é booleano. */
export type ValorEntrada = string | boolean;

export type EntradaPorChave = Record<string, ValorEntrada>;

/**
 * Valor validado e normalizado. Número, moeda e percentual viram `number` (15% = 15);
 * data fica `AAAA-MM-DD`; data e hora, `AAAA-MM-DDTHH:MM` (hora local);
 * relacionamento é o ID do registro de destino (texto); vazio vira `null`.
 */
export type ValorRegistro = string | number | boolean | null;

const LIMITE_TEXTO: Partial<Record<TipoCampo, number>> = { texto: 255, texto_longo: 10_000 };

/** Dias aceitos como "hoje" ao conferir cada campo, pela chave (ver `problemaValor`). */
export type ListarDia = (chave: string) => string[];

/**
 * Valor original de um registro em edição. Um valor que não mudou pode ser conferido também
 * contra os dias em que o registro foi salvo: editar a observação de um pedido antigo não
 * obriga a mexer na data de entrega que já passou.
 */
export const listarDiaEdicao =
  (entrada: Record<string, unknown>, original: Record<string, unknown> | null, lista_dia_salvo: string[]): ListarDia =>
  (chave) =>
    original && (entrada[chave] || '') === (original[chave] || '') ? [hoje(), ...lista_dia_salvo] : [hoje()];

/** Problema do valor em relação ao tipo do campo (não às regras), ou `null`. */
function erroTipo(rotulo: string, tipo: TipoCampo, valor: string | number | null): string | null {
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
      const limite = LIMITE_TEXTO[tipo] ?? 255;

      return texto.length > limite ? `"${rotulo}" passa do limite de ${limite} caracteres.` : null;
    }
  }
}

function schemaCampo(campo: RegraCampo, lista_dia: string[]) {
  const { rotulo, tipo, obrigatorio } = campo;

  // Sim/não sempre tem valor: desmarcado é "não".
  if (tipo === 'booleano')
    return z
      .boolean(`Valor inválido em "${rotulo}".`)
      .default(false)
      .superRefine((valor, ctx) => {
        const problema = problemaValor(campo, valor, lista_dia);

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
      const invalido = erroTipo(rotulo, tipo, valor);

      if (invalido) {
        erro(invalido);
        return null;
      }

      const problema = problemaValor(campo, valor, lista_dia);

      if (problema) erro(problema);

      return valor;
    });
}

/**
 * Monta o schema zod de um registro a partir das regras dos campos do formulário.
 * Chaves que não estão no formulário são descartadas. As regras sobre atributos de objetos
 * precisam dos dados do registro escolhido e são conferidas à parte, no servidor.
 */
export function montarSchemaRegistro(lista_regra: RegraCampo[], listarDia: ListarDia = () => [hoje()]) {
  return z.object(Object.fromEntries(lista_regra.map((regra) => [regra.chave, schemaCampo(regra, listarDia(regra.chave))])));
}

/**
 * O que um registro já salvo tem em desacordo com o formulário (obrigatoriedade e regras),
 * pela chave do campo. Vazio = nada a corrigir. `objetoPorChave` traz os valores do registro
 * escolhido em cada campo de objeto.
 */
export function pendenciaRegistro(
  lista_campo: RegraCampo[],
  valorPorChave: Record<string, unknown>,
  objetoPorChave: Record<string, Record<string, unknown>>,
  lista_dia: string[]
): Record<string, string> {
  const pendenciaPorChave: Record<string, string> = {};

  for (const campo of lista_campo) {
    const objeto = objetoPorChave[campo.chave];
    const valor = campo.tipo === 'relacionamento' ? (objeto ? 'escolhido' : null) : valorPorChave[campo.chave];
    const problema =
      campo.obrigatorio && campo.tipo !== 'booleano' && estaVazio(valor) ? `Preencha "${campo.rotulo}".` : problemaValor(campo, valor, lista_dia, objeto);

    if (problema) pendenciaPorChave[campo.chave] = problema;
  }

  return pendenciaPorChave;
}

/** Primeira mensagem de erro de cada campo, pela chave. */
export function erroPorCampo(erro: z.ZodError): Record<string, string> {
  const erroPorChave: Record<string, string> = {};

  for (const issue of erro.issues) {
    const chave = String(issue.path[0] ?? '');

    if (chave && !erroPorChave[chave]) erroPorChave[chave] = issue.message;
  }

  return erroPorChave;
}

/** Converte o valor guardado em `registro.dados` no valor que o input do formulário usa. */
export function valorParaEntrada(tipo: TipoCampo, valor: unknown): ValorEntrada {
  if (tipo === 'booleano') return valor === true;
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'number') return numeroParaTela(valor);

  return String(valor);
}
