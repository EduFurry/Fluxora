'use server';

import type { Prisma } from '@/../prisma/prisma/client';
import type { EstadoAcao } from '@/app/actions/areas';
import { acessoEntidade, papelArea } from '@/lib/acesso';
import { normalizarCondicao } from '@/lib/calculos';
import { verificarSessao } from '@/lib/dal';
import { aoRenomearOpcao, bloqueioEntidade, conferirEstrutura, recalcular } from '@/lib/fluxos';
import { apagarIndice, type CampoIndexavel, refazerIndice } from '@/lib/indices';
import {
  conflitoConcorrencia,
  descreverReferencia,
  emTransacao,
  ErroIntegridade,
  listarCampoPreenchido,
  listarCampoReferencia,
  listarReferenciaEntidade,
  listarUsoOpcao,
  MENSAGEM_CONFLITO,
  travarEntidade,
  violouChaveEstrangeira,
} from '@/lib/integridade';
import { prisma } from '@/lib/prisma';
import { type Calculo, lerCalculo } from '@/lib/schemas/calculos';
import { parseId } from '@/lib/schemas/comum';
import {
  aceitaIndice,
  type CampoInformado,
  edicaoEntidadeSchema,
  ehNumerico,
  ehOpcao,
  lerFormato,
  novaEntidadeSchema,
  type TipoCampo,
  tipoCompativel,
} from '@/lib/schemas/entidades';
import { conferirSoma, listarEntidadeSomada } from '@/lib/somas';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { randomUUID } from 'node:crypto';

const SEM_PERMISSAO = 'Você não tem permissão para alterar esta entidade.';
/** Refazer os índices ou os cálculos de uma entidade grande pode levar mais que os 5 s padrão de uma transação. */
const TEMPO_LIMITE = { tempoLimite: 120_000 };
const TELA_DESATUALIZADA = 'A entidade foi alterada em outra tela. Recarregue a página e tente de novo.';

/**
 * Como cada campo fica gravado, na ordem de `lista_campo`. Campos e opções novos ganham a chave aqui; os
 * que já existem mantêm a sua. As condições dos campos calculados, que na tela citam campos e opções
 * pelo `uid`, passam a citar as chaves.
 *
 * Um campo calculado nunca é obrigatório nem único: ninguém o preenche.
 *
 * @param atualPorId Os campos como estão salvos, na edição.
 * @throws ErroIntegridade se alguma condição estiver incompleta ou não servir para a coluna.
 */
function montarDefinicao(lista_campo: CampoInformado[], atualPorId = new Map<string, { chave: string; configuracao: string | null }>()) {
  const chavePorUid = new Map<string, string>();
  const lembrar = (uid: string | null | undefined, chave: string) => {
    if (uid) chavePorUid.set(uid, chave);

    return chave;
  };
  const lista_coluna = lista_campo.map(({ id, uid, nome, tipo, formato, lista_opcao, calculo }) => {
    const atual = id ? atualPorId.get(id) : undefined;
    const rotuloAtual = lerFormato(atual?.configuracao ?? null).rotuloPorOpcao;
    const lista_opcao_salva = lista_opcao.map((opcao) => ({
      ...opcao,
      chave: lembrar(opcao.uid, opcao.chave && Object.hasOwn(rotuloAtual, opcao.chave) ? opcao.chave : randomUUID()),
    }));
    const servePara = calculo?.tipo === 'soma' ? ehNumerico(tipo) : tipo === 'opcao';

    return {
      nome,
      tipo,
      chave: lembrar(uid, atual?.chave ?? randomUUID()),
      formato: {
        casas: formato.casas,
        moeda: formato.moeda,
        rotuloPorOpcao: Object.fromEntries(lista_opcao_salva.map(({ chave, rotulo }) => [chave, rotulo])),
        corPorOpcao: Object.fromEntries(lista_opcao_salva.flatMap(({ chave, cor }) => (cor ? [[chave, cor]] : []))),
      },
      calculo: calculo && servePara ? calculo : null,
    };
  });

  function montarCalculo({ nome, formato, calculo }: (typeof lista_coluna)[number]): Calculo | null {
    if (calculo?.tipo !== 'condicao') return calculo;

    const recusar = (problema: string): never => {
      throw new ErroIntegridade(`No cálculo de "${nome}": ${problema}`);
    };
    const buscarOpcao = (uid: string) => {
      const opcao = chavePorUid.get(uid);

      return ehOpcao(formato, opcao) ? opcao : recusar('escolha a opção que aparece em cada caso.');
    };

    if (!calculo.lista_caso.length) recusar('adicione pelo menos um caso.');

    return {
      tipo: 'condicao',
      lista_caso: calculo.lista_caso.map((caso) => {
        const opcao = buscarOpcao(caso.opcao);

        if (!caso.lista_condicao.length) recusar(`diga quando a opção "${formato.rotuloPorOpcao[opcao]}" aparece.`);

        return {
          opcao,
          lista_condicao: caso.lista_condicao.map((condicao) => {
            const chave = chavePorUid.get(condicao.chave) ?? '';
            const ehLista = lista_coluna.find((coluna) => coluna.chave === chave)?.tipo === 'opcao';
            const resultado = normalizarCondicao(
              {
                ...condicao,
                chave,
                valor: ehLista ? chavePorUid.get(condicao.valor ?? '') : condicao.valor,
                // Uma coluna que não existe mais continua citada, para ser recusada em vez de virar um valor vazio.
                coluna: condicao.coluna && (chavePorUid.get(condicao.coluna) ?? condicao.coluna),
              },
              lista_coluna
            );

            return 'erro' in resultado ? recusar(resultado.erro) : resultado.condicao;
          }),
        };
      }),
      senao: calculo.senao && buscarOpcao(calculo.senao),
    };
  }

  return lista_coluna.map((coluna, ordem) => {
    const { nome, tipo, chave, formato } = coluna;
    const { casas, moeda, rotuloPorOpcao, corPorOpcao } = formato;
    const calculo = montarCalculo(coluna);
    const configuracao = ehNumerico(tipo) ? { casas, moeda } : tipo === 'opcao' ? { rotuloPorOpcao, corPorOpcao } : null;

    return {
      nome,
      chave,
      tipo,
      obrigatorio: lista_campo[ordem].obrigatorio && !calculo,
      unico: lista_campo[ordem].unico && aceitaIndice(tipo) && !calculo,
      indexado: lista_campo[ordem].indexado && aceitaIndice(tipo),
      configuracao: configuracao && JSON.stringify(calculo ? { ...configuracao, calculo } : configuracao),
      ordem,
    };
  });
}

const textoCalculo = (configuracao: string | null) => JSON.stringify(lerCalculo(configuracao));

/** O texto de alguma opção que continua na lista mudou? */
function renomeouOpcao(antes: string | null, depois: string | null) {
  const rotuloNovo = lerFormato(depois).rotuloPorOpcao;

  return Object.entries(lerFormato(antes).rotuloPorOpcao).some(([chave, rotulo]) => Object.hasOwn(rotuloNovo, chave) && rotuloNovo[chave] !== rotulo);
}

/**
 * Destinos dos campos de relacionamento: só entidades de áreas do mesmo dono.
 *
 * @returns Os destinos convertidos (na ordem dos campos; `null` nos campos simples), ou `null` se algum for inválido.
 */
async function validarDestino(
  lista_campo: Pick<CampoInformado, 'tipo' | 'Entidade_destino_id'>[],
  donoId: bigint,
  db: Prisma.TransactionClient | typeof prisma = prisma
) {
  const lista_destino = lista_campo.map((campo) => (campo.tipo === 'relacionamento' ? parseId(campo.Entidade_destino_id) : null));

  if (lista_destino.some((destino, i) => lista_campo[i].tipo === 'relacionamento' && !destino)) return null;

  const lista_id_unico = [...new Set(lista_destino.filter((destino) => destino !== null))];

  if (
    lista_id_unico.length &&
    (await db.entidade.count({ where: { id: { in: lista_id_unico }, espaco_trabalho: { Usuario_criador_id: donoId } } })) !== lista_id_unico.length
  )
    return null;

  return lista_destino;
}

/**
 * Cria uma entidade com seus campos, em uma única gravação.
 *
 * Regras:
 * - só o dono da área cria entidades nela;
 * - o nome da entidade não se repete na mesma área;
 * - cada campo recebe um UUID como chave (identidade imutável, independente do nome);
 * - campos de relacionamento só podem apontar para entidades de áreas do mesmo dono;
 * - um campo ainda não pode somar registros de outra entidade: nenhum objeto aponta para esta.
 */
export async function criarEntidade(dados: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const resultado = novaEntidadeSchema.safeParse(dados);

  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Dados inválidos.' };

  const { nome, descricao, lista_campo } = resultado.data;
  const areaId = parseId(resultado.data.Espaco_trabalho_id);

  if (!areaId || (await papelArea(areaId, usuario.id)) !== 'dono') return { erro: 'Você não tem permissão para criar entidades nesta área.' };

  const lista_destino = await validarDestino(lista_campo, usuario.id);

  if (!lista_destino) return { erro: 'Uma das entidades relacionadas não existe ou não pertence a você.' };

  const existente = await prisma.entidade.findFirst({ where: { Espaco_trabalho_id: areaId, nome }, select: { id: true } });

  if (existente) return { erro: `Já existe uma entidade chamada "${nome}" nesta área.` };

  if (lista_campo.some((campo) => campo.calculo?.tipo === 'soma'))
    return { erro: 'Uma entidade nova ainda não tem o que somar. Crie-a, aponte os registros da outra para ela e depois edite este campo.' };

  try {
    await prisma.entidade.create({
      data: {
        Espaco_trabalho_id: areaId,
        nome,
        descricao,
        Usuario_criador_id: usuario.id,
        lista_campo: { create: montarDefinicao(lista_campo).map((definicao, i) => ({ ...definicao, Entidade_destino_id: lista_destino[i] })) },
      },
    });
  } catch (erro) {
    if (erro instanceof ErroIntegridade) return { erro: erro.message };

    return { erro: violouChaveEstrangeira(erro) ? 'Uma das entidades relacionadas não existe mais.' : 'Não foi possível criar a entidade. Tente novamente.' };
  }

  revalidatePath(`/dashboard/areas/${areaId}`);
  redirect(`/dashboard/areas/${areaId}`);
}

/** Acrescenta campos que passaram a ser obrigatórios ao fim dos formulários que ainda não os têm (uma linha inteira cada). */
async function incluirCampoFormulario(tx: Prisma.TransactionClient, entidadeId: bigint, lista_id_campo: bigint[]) {
  const lista_formulario = await tx.formulario.findMany({
    where: { Entidade_id: entidadeId },
    select: { id: true, lista_campo: { select: { Campo_entidade_id: true, linha: true } } },
  });

  for (const formulario of lista_formulario) {
    const lista_id_presente = new Set(formulario.lista_campo.map((item) => item.Campo_entidade_id));
    const lista_id_faltante = lista_id_campo.filter((id) => !lista_id_presente.has(id));
    let linha = Math.max(-1, ...formulario.lista_campo.map((item) => item.linha)) + 1;

    if (lista_id_faltante.length)
      await tx.campo_formulario.createMany({
        data: lista_id_faltante.map((campoId) => ({ Formulario_id: formulario.id, Campo_entidade_id: campoId, linha: linha++, ordem: 0, largura: 12 })),
      });
  }
}

/**
 * Salva a estrutura de uma entidade. Só o dono altera.
 *
 * - Renomear campos é livre: a chave (UUID) não muda, os valores continuam ligados.
 * - Campos novos ganham um UUID novo, mesmo que tenham o nome de um campo excluído.
 * - Excluir um campo = ocultá-lo: definição, chave e valores ficam guardados; ele sai dos formulários.
 * - O tipo de um campo com valores, e o destino de um relacionamento com vínculos, não mudam.
 *   Exceção: número, moeda e percentual trocam entre si (o valor guardado é o mesmo número).
 * - Renomear ou reordenar opções é livre: os registros guardam a chave da opção. Uma opção em uso não é removida.
 * - Mudar a conta de um campo calculado a refaz em todos os registros. Um campo com valores preenchidos não vira
 *   calculado; o caminho contrário é livre, e os últimos valores ficam.
 * - Mudar "único" ou "indexado" refaz os índices do campo. Um campo com valores repetidos não vira único.
 * - Campo que passa a ser obrigatório entra nos formulários que ainda não o têm.
 * - Um campo usado por um fluxo, ou por uma soma de outra entidade, não pode ser excluído nem mudar de tipo.
 *
 * Tudo numa transação com a entidade travada em modo exclusivo: nenhuma gravação de
 * registro acontece no meio da mudança.
 */
export async function editarEntidade(entidadeIdTexto: unknown, dados: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const entidadeId = parseId(entidadeIdTexto);
  const resultado = edicaoEntidadeSchema.safeParse(dados);
  const acesso = entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || acesso?.papel !== 'dono') return { erro: SEM_PERMISSAO };
  if (!resultado.success) return { erro: resultado.error.issues[0]?.message ?? 'Dados inválidos.' };

  const { nome, descricao, lista_campo, lista_excluir } = resultado.data;

  try {
    const lista_id_somada = await listarEntidadeSomada(
      prisma,
      usuario.id,
      lista_campo.map((campo) => campo.calculo)
    );

    await emTransacao(async (tx) => {
      // Antes desta, como nas gravações: quem soma vem depois de quem é somado.
      for (const id of lista_id_somada) await travarEntidade(tx, id, 'exclusiva');
      if (!(await travarEntidade(tx, entidadeId, 'exclusiva'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const lista_campo_atual = await tx.campo_entidade.findMany({
        where: { Entidade_id: entidadeId, excluido_em: null },
        select: {
          id: true,
          chave: true,
          nome: true,
          tipo: true,
          obrigatorio: true,
          unico: true,
          indexado: true,
          configuracao: true,
          Entidade_destino_id: true,
        },
      });
      const visivelPorId = new Map(lista_campo_atual.map((campo) => [campo.id.toString(), campo]));
      const lista_id_informado = [...lista_campo.flatMap((campo) => (campo.id ? [campo.id] : [])), ...lista_excluir];

      // Cada campo visível aparece exatamente uma vez: mantido ou excluído.
      if (
        new Set(lista_id_informado).size !== lista_id_informado.length ||
        lista_id_informado.length !== visivelPorId.size ||
        lista_id_informado.some((id) => !visivelPorId.has(id))
      )
        throw new ErroIntegridade(TELA_DESATUALIZADA);

      const lista_destino = await validarDestino(lista_campo, usuario.id, tx);

      if (!lista_destino) throw new ErroIntegridade('Uma das entidades relacionadas não existe ou não pertence a você.');

      /** Montada uma vez só: os campos e as opções novos ganham a chave aqui. */
      const lista_definicao = montarDefinicao(lista_campo, visivelPorId).map((definicao, i) => ({ ...definicao, Entidade_destino_id: lista_destino[i] }));
      const lista_calculo = lista_definicao.map(({ configuracao }) => lerCalculo(configuracao));
      const definicaoPorId = new Map(lista_campo.flatMap((campo, i) => (campo.id ? [[campo.id, lista_definicao[i]] as const] : [])));

      await conferirEstrutura(
        tx,
        entidadeId,
        new Map(lista_campo_atual.map((atual) => [atual.chave, { atual, novo: definicaoPorId.get(atual.id.toString()) ?? null }]))
      );
      await conferirSoma(
        tx,
        entidadeId,
        usuario.id,
        lista_campo.map((campo, i) => ({ nome: campo.nome, calculo: lista_calculo[i] }))
      );

      // Mudanças que exigem campo sem valores.
      const mudaTipo = (i: number) => !tipoCompativel(visivelPorId.get(lista_campo[i].id!)!.tipo as TipoCampo, lista_campo[i].tipo);
      const mudaDestino = (i: number) =>
        lista_campo[i].tipo === 'relacionamento' && visivelPorId.get(lista_campo[i].id!)!.Entidade_destino_id !== lista_destino[i];
      const viraCalculo = (i: number) => !!lista_calculo[i] && !lerCalculo(visivelPorId.get(lista_campo[i].id!)!.configuracao);
      const lista_sensivel = lista_campo.flatMap((campo, i) => (campo.id && (mudaTipo(i) || mudaDestino(i) || viraCalculo(i)) ? [i] : []));
      const lista_id_preenchido = await listarCampoPreenchido(
        tx,
        entidadeId,
        lista_sensivel.map((i) => visivelPorId.get(lista_campo[i].id!)!)
      );

      for (const i of lista_sensivel) {
        const atual = visivelPorId.get(lista_campo[i].id!)!;

        if (!lista_id_preenchido.has(atual.id)) continue;
        if (mudaTipo(i)) throw new ErroIntegridade(`O tipo do campo "${atual.nome}" não pode mudar: já há registros com valor nele.`);
        if (mudaDestino(i)) throw new ErroIntegridade(`A entidade relacionada do campo "${atual.nome}" não pode mudar: já há vínculos nele.`);
        if (viraCalculo(i))
          throw new ErroIntegridade(
            `O campo "${atual.nome}" não pode ser calculado: os valores já preenchidos nele se perderiam. Crie um campo novo para o cálculo.`
          );
      }

      // Opções que saem da lista: só as que nenhum registro usa. Num campo calculado, a conta é refeita sem elas logo abaixo.
      for (const [i, campo] of lista_campo.entries()) {
        const atual = campo.id ? visivelPorId.get(campo.id)! : null;

        if (atual?.tipo !== 'opcao' || campo.tipo !== 'opcao') continue;

        const { rotuloPorOpcao } = lerFormato(atual.configuracao);
        const lista_mantida = new Set(campo.lista_opcao.map((opcao) => opcao.chave));
        const lista_removida = Object.keys(rotuloPorOpcao).filter((chave) => !lista_mantida.has(chave));
        const [emUso] = lista_calculo[i] ? [] : await listarUsoOpcao(tx, entidadeId, atual.chave, lista_removida);

        if (emUso)
          throw new ErroIntegridade(
            `A opção "${rotuloPorOpcao[emUso.opcao]}" do campo "${atual.nome}" está em ${emUso.total} ${emUso.total === 1 ? 'registro' : 'registros'}. Troque o valor neles ou renomeie a opção.`
          );
        if (lista_removida.length) await tx.regra_formatacao.deleteMany({ where: { Campo_entidade_id: atual.id, valor: { in: lista_removida } } });
      }

      if (await tx.entidade.findFirst({ where: { Espaco_trabalho_id: acesso.areaId, nome, id: { not: entidadeId } }, select: { id: true } }))
        throw new ErroIntegridade(`Já existe uma entidade chamada "${nome}" nesta área.`);

      // Excluir = ocultar. Os valores nos registros e os vínculos ficam intactos.
      const lista_id_excluir = lista_excluir.map((id) => visivelPorId.get(id)!.id);

      if (lista_id_excluir.length) {
        await tx.campo_entidade.updateMany({ where: { id: { in: lista_id_excluir } }, data: { excluido_em: new Date() } });
        await tx.campo_formulario.deleteMany({ where: { Campo_entidade_id: { in: lista_id_excluir } } });
        await apagarIndice(tx, lista_id_excluir);
      }

      // Apresentação que deixa de fazer sentido: formatação de campos ocultos ou que mudaram de tipo.
      const lista_id_tipo_trocado = lista_sensivel.filter(mudaTipo).map((i) => visivelPorId.get(lista_campo[i].id!)!.id);
      const lista_id_sem_formatacao = [...lista_id_excluir, ...lista_id_tipo_trocado];

      if (lista_id_sem_formatacao.length) await tx.regra_formatacao.deleteMany({ where: { Campo_entidade_id: { in: lista_id_sem_formatacao } } });
      // Regras e valor padrão dos formulários também eram do tipo antigo.
      if (lista_id_tipo_trocado.length)
        await tx.campo_formulario.updateMany({ where: { Campo_entidade_id: { in: lista_id_tipo_trocado } }, data: { configuracao: null } });

      const lista_id_obrigatorio: bigint[] = [];
      const lista_campo_reindexar: CampoIndexavel[] = [];
      const lista_chave_renomeada: string[] = [];

      for (const [ordem, campo] of lista_campo.entries()) {
        // A chave de um campo que já existe nunca é alterada.
        const { chave, ...definicao } = lista_definicao[ordem];

        if (campo.id) {
          const atual = visivelPorId.get(campo.id)!;

          await tx.campo_entidade.update({ where: { id: atual.id }, data: definicao });
          if (definicao.obrigatorio && !atual.obrigatorio) lista_id_obrigatorio.push(atual.id);
          if (definicao.unico !== atual.unico || definicao.indexado !== atual.indexado) lista_campo_reindexar.push({ ...definicao, id: atual.id, chave });
          if (campo.tipo === 'opcao' && renomeouOpcao(atual.configuracao, definicao.configuracao)) lista_chave_renomeada.push(chave);
        } else {
          const criado = await tx.campo_entidade.create({ data: { ...definicao, Entidade_id: entidadeId, chave }, select: { id: true } });

          if (definicao.obrigatorio) lista_id_obrigatorio.push(criado.id);
        }
      }

      await refazerIndice(tx, entidadeId, lista_campo_reindexar);

      if (lista_id_obrigatorio.length) await incluirCampoFormulario(tx, entidadeId, lista_id_obrigatorio);

      // Muda sempre a linha da entidade (`atualizado_em`): uma gravação que começou com a estrutura antiga é repetida pelo banco.
      await tx.entidade.update({ where: { id: entidadeId }, data: { nome, descricao } });
      await aoRenomearOpcao(tx, entidadeId, lista_chave_renomeada);

      const mudouCalculo = lista_calculo.some(
        (calculo, i) => calculo && JSON.stringify(calculo) !== textoCalculo(visivelPorId.get(lista_campo[i].id ?? '')?.configuracao ?? null)
      );

      if (mudouCalculo) await recalcular(tx, entidadeId);
    }, TEMPO_LIMITE);
  } catch (erro) {
    if (erro instanceof ErroIntegridade) return { erro: erro.message };
    if (conflitoConcorrencia(erro)) return { erro: MENSAGEM_CONFLITO };
    if (violouChaveEstrangeira(erro)) return { erro: 'Uma das entidades relacionadas não existe mais. Recarregue a página.' };

    return { erro: 'Não foi possível salvar a entidade. Tente novamente.' };
  }

  revalidatePath('/dashboard', 'layout');
  redirect(`/dashboard/areas/${acesso.areaId}/entidades/${entidadeId}`);
}

/**
 * Exclui uma entidade de fato, com seus campos, formulários e registros.
 *
 * - Recusada enquanto registros de OUTRAS entidades apontarem para registros dela
 *   (todos os vínculos contam, inclusive de campos ocultos).
 * - Recusada enquanto um fluxo passar por ela, ou usar um campo de outra entidade que aponta para ela, e
 *   enquanto uma coluna de outra entidade somar os registros dela.
 * - Sem vínculos, os campos de outras entidades que apontam para ela ficam ocultos e sem
 *   destino: ninguém fica apontando para uma entidade que não existe.
 * - As chaves estrangeiras RESTRICT garantem a regra mesmo com gravações simultâneas.
 */
export async function excluirEntidade(entidadeIdTexto: unknown): Promise<EstadoAcao> {
  const usuario = await verificarSessao();

  if (!usuario) return { erro: 'Sua sessão expirou. Entre novamente.' };

  const entidadeId = parseId(entidadeIdTexto);
  const acesso = entidadeId ? await acessoEntidade(entidadeId, usuario.id) : null;

  if (!entidadeId || acesso?.papel !== 'dono') return { erro: SEM_PERMISSAO };

  const bloqueio = (descricao: string) => `Não é possível excluir: ${descricao} para registros desta entidade.`;

  try {
    await emTransacao(async (tx) => {
      if (!(await travarEntidade(tx, entidadeId, 'exclusiva'))) throw new ErroIntegridade(SEM_PERMISSAO);

      const lista_referencia = await listarReferenciaEntidade(tx, entidadeId);

      if (lista_referencia.length) throw new ErroIntegridade(bloqueio(descreverReferencia(lista_referencia)));

      const motivo = await bloqueioEntidade(tx, entidadeId);

      if (motivo) throw new ErroIntegridade(motivo);

      const lista_campo_referencia = await listarCampoReferencia(tx, entidadeId);
      const lista_id_referencia = lista_campo_referencia.map((campo) => campo.id);

      for (const [id, lista_campo] of Map.groupBy(lista_campo_referencia, (campo) => campo.Entidade_id))
        await conferirEstrutura(tx, id, new Map(lista_campo.map((atual) => [atual.chave, { atual, novo: null }])), entidadeId);

      if (lista_id_referencia.length) {
        await tx.campo_entidade.updateMany({ where: { id: { in: lista_id_referencia }, excluido_em: null }, data: { excluido_em: new Date() } });
        await tx.campo_formulario.deleteMany({ where: { Campo_entidade_id: { in: lista_id_referencia } } });
        await tx.regra_formatacao.deleteMany({ where: { Campo_entidade_id: { in: lista_id_referencia } } });
      }

      // Nenhum campo (de outra entidade ou desta, num auto-relacionamento) continua apontando para ela.
      await tx.campo_entidade.updateMany({ where: { Entidade_destino_id: entidadeId }, data: { Entidade_destino_id: null } });
      // Vínculos que saem dos registros desta entidade vão junto com eles.
      await tx.registro_relacionamento.deleteMany({ where: { campo_entidade: { Entidade_id: entidadeId } } });
      await tx.entidade.delete({ where: { id: entidadeId } });
    });
  } catch (erro) {
    if (erro instanceof ErroIntegridade) return { erro: erro.message };
    if (conflitoConcorrencia(erro)) return { erro: MENSAGEM_CONFLITO };
    // Um vínculo surgiu entre a verificação e a exclusão: o banco recusou.
    if (violouChaveEstrangeira(erro)) return { erro: bloqueio('registros de outras entidades apontam') };

    return { erro: 'Não foi possível excluir a entidade. Tente novamente.' };
  }

  revalidatePath('/dashboard', 'layout');
  redirect(`/dashboard/areas/${acesso.areaId}`);
}
