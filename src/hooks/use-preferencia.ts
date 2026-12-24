'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Estado guardado no navegador (localStorage), como as preferências de exibição da tabela.
 * Começa com o padrão (igual ao do servidor) e lê o valor salvo depois de montar.
 */
export function usePreferencia<T>(chave: string, padrao: T, validar: (valor: unknown) => valor is T) {
  const [valor, setValor] = useState<T>(padrao);

  useEffect(() => {
    try {
      const salvo = window.localStorage.getItem(chave);
      const lido = salvo === null ? null : JSON.parse(salvo);

      // Ler o salvo só depois de montar evita diferença entre o HTML do servidor e o do navegador.
      if (validar(lido)) setValor(lido);
    } catch {
      // Valor corrompido: fica o padrão.
    }
    // `validar` é estável na prática; só a chave importa.
  }, [chave]);

  const alterar = useCallback(
    (novo: T) => {
      setValor(novo);

      try {
        window.localStorage.setItem(chave, JSON.stringify(novo));
      } catch {
        // Armazenamento cheio ou bloqueado: vale só nesta tela.
      }
    },
    [chave]
  );

  return [valor, alterar] as const;
}
