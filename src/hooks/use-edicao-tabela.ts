'use client';

import { editarCelula } from '@/app/actions/registros';
import { useNotificacao } from '@/components/notificacoes/provedor';
import type { ColunaTabela, RegistroTabela } from '@/components/registros/tipos';
import type { CampoTabela } from '@/lib/edicao-tabela';
import { montarSchemaRegistro, valorParaEntrada, type EntradaPorChave, type ValorRegistro } from '@/lib/schemas/registros';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

/** Alteração de uma célula que ainda não está no banco: sendo salva ou recusada. */
export type Rascunho = {
  /** Valor como está no input. */
  entrada: string;
  valor: ValorRegistro;
  /** Nome do registro escolhido, nos relacionamentos. */
  rotulo?: string;
  /** Por que não foi salva; `null` = está sendo salva. */
  erro: string | null;
};

export const chaveCelula = (registroId: string, chave: string) => `${registroId}|${chave}`;

/** Valores do registro como os inputs os mostram. */
export const valorRegistro = (lista_coluna: Pick<ColunaTabela, 'chave' | 'tipo'>[], registro: RegistroTabela): EntradaPorChave =>
  Object.fromEntries(
    lista_coluna.map(({ chave, tipo }) => [
      chave,
      tipo === 'relacionamento' ? (registro.relacionamentoPorChave[chave]?.id ?? '') : valorParaEntrada(registro.valorPorChave[chave]),
    ])
  );

/** Uma função que nunca muda, mas sempre executa a versão mais nova: as células que a recebem não se redesenham à toa. */
function useEstavel<A extends unknown[], R>(funcao: (...args: A) => R) {
  const atual = useRef(funcao);

  useLayoutEffect(() => {
    atual.current = funcao;
  });

  return useCallback((...args: A) => atual.current(...args), []);
}

const NENHUM_ALTERADO: ReadonlyMap<string, RegistroTabela> = new Map();
const SEM_CONEXAO = 'Não foi possível salvar. Confira a conexão e tente de novo.';

/**
 * Edição direto na tabela: cada célula é salva sozinha, sem recarregar a tela. O valor novo aparece
 * na hora; se o servidor recusar, a célula fica marcada com o que a pessoa digitou, para corrigir.
 *
 * Os registros alterados ficam por cima dos que vieram do banco, até a próxima busca. Assim a
 * linha não some nem muda de lugar quando deixa de atender ao filtro ou à ordem, como no Excel.
 *
 * @param formulario ID do formulário em uso (`null` = layout padrão).
 */
export function useEdicaoTabela(lista_coluna: ColunaTabela[], lista_registro: RegistroTabela[], formulario: string | null) {
  const router = useRouter();
  const { verificar } = useNotificacao();
  const [alteradoPorId, setAlteradoPorId] = useState(NENHUM_ALTERADO);
  const [rascunhoPorCelula, setRascunhoPorCelula] = useState<ReadonlyMap<string, Rascunho>>(new Map());
  /** Há telas guardadas no navegador (botão Voltar) com os valores de antes das alterações. */
  const desatualizado = useRef(false);

  // Nova busca no banco: ela já traz as alterações.
  const [lista_anterior, setListaAnterior] = useState(lista_registro);

  if (lista_registro !== lista_anterior) {
    const lista_id = new Set(lista_registro.map((registro) => registro.id));

    setListaAnterior(lista_registro);
    setAlteradoPorId(NENHUM_ALTERADO);
    // Um erro numa linha que saiu da tela não teria mais como ser corrigido nem desfeito.
    setRascunhoPorCelula((atual) => new Map([...atual].filter(([celula, { erro }]) => !erro || lista_id.has(celula.split('|')[0]))));
  }

  const atualizar = useCallback(() => {
    desatualizado.current = false;
    router.refresh();
  }, [router]);

  // Ao sair da tela ou trocar os registros dela, descarta o que o navegador guardou.
  useEffect(() => () => void (desatualizado.current && atualizar()), [lista_registro, atualizar]);

  const temRascunho = rascunhoPorCelula.size > 0;

  useEffect(() => {
    if (!temRascunho) return;

    const avisar = (evento: BeforeUnloadEvent) => evento.preventDefault();

    window.addEventListener('beforeunload', avisar);

    return () => window.removeEventListener('beforeunload', avisar);
  }, [temRascunho]);

  /** Guarda (ou tira, com `null`) o rascunho da célula. Com `esperado`, só se ele ainda for o mesmo: a pessoa pode ter mudado a célula de novo. */
  function definirRascunho(celula: string, novo: Rascunho | null, esperado?: Rascunho) {
    setRascunhoPorCelula((atual) => {
      if (esperado && atual.get(celula) !== esperado) return atual;

      const proximo = new Map(atual);

      if (novo) proximo.set(celula, novo);
      else proximo.delete(celula);

      return proximo;
    });
  }

  async function enviar(registro: RegistroTabela, campo: CampoTabela, rascunho: Rascunho, vistoPorChave: EntradaPorChave) {
    const celula = chaveCelula(registro.id, campo.chave);
    const resultado = await editarCelula({
      Registro_id: registro.id,
      Formulario_id: formulario,
      chave: campo.chave,
      valor: rascunho.entrada,
      vistoPorChave,
    }).catch(() => ({ erro: SEM_CONEXAO, registro: null }));
    const { registro: atual } = resultado;

    if (atual) {
      desatualizado.current = true;
      setAlteradoPorId((alterado) => new Map(alterado).set(atual.id, atual));
      // A tela não é recarregada: sem isto, o que a alteração avisou só apareceria na próxima consulta.
      verificar();
    }
    if (!('erro' in resultado)) return definirRascunho(celula, null, rascunho);

    toast.error(resultado.erro);
    definirRascunho(celula, { ...rascunho, erro: resultado.erro }, rascunho);
  }

  /**
   * Confere e salva uma célula, sem esperar pelo servidor.
   *
   * @param registro O registro como está na tela, sem os rascunhos.
   * @returns O problema do valor, que não chega a ser enviado; ou `null`.
   */
  function salvar(registro: RegistroTabela, campo: CampoTabela, entrada: string, rotulo?: string): string | null {
    const { chave } = campo;
    const celula = chaveCelula(registro.id, chave);
    const lista_rascunho = lista_coluna.flatMap((coluna) => {
      const rascunho = rascunhoPorCelula.get(chaveCelula(registro.id, coluna.chave));

      return rascunho && !rascunho.erro ? [[coluna.chave, rascunho.entrada] as const] : [];
    });
    // O que a pessoa vê agora: os valores do banco e as alterações dela que ainda estão indo.
    const visto = { ...valorRegistro(lista_coluna, registro), ...Object.fromEntries(lista_rascunho) };
    const texto = entrada.trim();
    /** Voltou ao que já valia: não há o que salvar, só uma recusa anterior a esquecer. */
    const manter = () => {
      if (rascunhoPorCelula.get(celula)?.erro) definirRascunho(celula, null);

      return null;
    };

    if (texto === visto[chave]) return manter();

    const validacao = montarSchemaRegistro([campo]).safeParse({ [chave]: texto });

    if (!validacao.success) {
      const erro = validacao.error.issues[0]?.message ?? 'Valor inválido.';

      definirRascunho(celula, { entrada: texto, valor: texto, rotulo, erro });

      return erro;
    }

    const valor = validacao.data[chave];
    const rascunho: Rascunho = { entrada: valorParaEntrada(valor), valor, rotulo, erro: null };

    // "10,0" no lugar de "10".
    if (rascunho.entrada === visto[chave]) return manter();

    definirRascunho(celula, rascunho);
    void enviar(registro, campo, rascunho, registro.fluxo ? visto : {});

    return null;
  }

  /** Esquece uma alteração recusada. A que está sendo salva continua. */
  function descartar(registroId: string, chave: string) {
    const celula = chaveCelula(registroId, chave);

    if (rascunhoPorCelula.get(celula)?.erro) definirRascunho(celula, null);
  }

  return {
    alteradoPorId,
    rascunhoPorCelula,
    salvar: useEstavel(salvar),
    descartar: useEstavel(descartar),
    /** Busca os registros de novo, reaplicando os filtros e a ordem. */
    atualizar,
  };
}

export type EdicaoTabela = ReturnType<typeof useEdicaoTabela>;
