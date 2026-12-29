'use client';

import { useCallback, useLayoutEffect, useState } from 'react';

/**
 * Estado guardado no navegador, como as preferências de exibição da tabela: para sempre
 * (`localStorage`) ou só enquanto a aba estiver aberta (`sessionStorage`).
 * Começa com o padrão (igual ao do servidor) e lê o valor salvo depois de montar.
 */
export function usePreferencia<T>(
  chave: string,
  padrao: T,
  validar: (valor: unknown) => valor is T,
  armazenamento: 'localStorage' | 'sessionStorage' = 'localStorage'
) {
  const [valor, setValor] = useState<T>(padrao);

  // Antes de pintar a tela, para a tabela não aparecer com o padrão e mudar em seguida.
  useLayoutEffect(() => {
    try {
      const salvo = window[armazenamento].getItem(chave);
      const lido = salvo === null ? null : JSON.parse(salvo);

      // Ler o salvo só depois de montar evita diferença entre o HTML do servidor e o do navegador.
      if (validar(lido)) setValor(lido);
    } catch {
      // Valor corrompido: fica o padrão.
    }
    // `validar` é estável na prática; só a chave importa.
  }, [chave, armazenamento]);

  const alterar = useCallback(
    (novo: T) => {
      setValor(novo);

      try {
        window[armazenamento].setItem(chave, JSON.stringify(novo));
      } catch {
        // Armazenamento cheio ou bloqueado: vale só nesta tela.
      }
    },
    [chave, armazenamento]
  );

  return [valor, alterar] as const;
}
