'use client';

import { COOKIE_MODO, lerModo, type ModoPreenchimento } from '@/lib/edicao-tabela';
import { useCallback, useLayoutEffect, useState } from 'react';

/** Como esta pessoa prefere cadastrar e editar, em todas as entidades. `inicial` é o que o servidor leu do cookie. */
export function useModo(inicial: ModoPreenchimento) {
  const [modo, setModo] = useState(inicial);

  // Ao voltar pelo botão do navegador, a página que ele guardou traz a escolha antiga.
  useLayoutEffect(() => {
    const salvo = document.cookie.split('; ').find((item) => item.startsWith(`${COOKIE_MODO}=`));

    setModo(lerModo(salvo?.split('=')[1]));
  }, []);

  const alterar = useCallback((novo: ModoPreenchimento) => {
    setModo(novo);
    document.cookie = `${COOKIE_MODO}=${novo}; path=/; max-age=${365 * 24 * 60 * 60}; samesite=lax`;
  }, []);

  return [modo, alterar] as const;
}
