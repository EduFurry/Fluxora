/**
 * Usuários: não há tela de cadastro, a equipe de TI usa este script.
 *
 *   npm run usuario -- criar "Nome Completo" email@empresa.com
 *   npm run usuario -- senha email@empresa.com       # troca a senha e encerra as sessões
 *   npm run usuario -- desativar email@empresa.com   # retira o acesso e encerra as sessões; os dados ficam
 *   npm run usuario -- reativar email@empresa.com
 *   npm run usuario -- listar
 *
 * Opções:
 *   --env <arquivo>  lê as variáveis de outro arquivo (padrão: .env)
 *   --sql            não acessa o banco: escreve os comandos, para colar no phpMyAdmin
 *
 * O `ARGON_SECRET` precisa ser o mesmo do ambiente em que a pessoa vai entrar. A senha nunca vai
 * nos argumentos: eles ficam no histórico do terminal.
 */
import mariadb from 'mariadb';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { emailSchema, nomeSchema, senhaNovaSchema } from '../src/lib/schemas/auth.ts';

const USO = 'Uso: npm run usuario -- criar "Nome" <email> | senha <email> | desativar <email> | reativar <email> | listar  [--env <arquivo>] [--sql]';

function validar(schema, valor) {
  const resultado = schema.safeParse(valor);

  if (!resultado.success) throw new Error(resultado.error.issues[0].message);

  return resultado.data;
}

/** Pede a senha sem mostrá-la. Sem resposta (ou sem terminal), gera uma. */
async function pedirSenha() {
  const gerada = { senha: randomBytes(12).toString('base64url'), gerada: true };

  if (!process.stdin.isTTY) return gerada;

  const mudo = new Writable({ write: (_pedaco, _codificacao, pronto) => pronto() });
  const leitor = createInterface({ input: process.stdin, output: mudo, terminal: true });

  async function perguntar(texto) {
    process.stderr.write(texto);

    const resposta = await leitor.question('');

    process.stderr.write('\n');

    return resposta;
  }

  try {
    const senha = await perguntar('Senha (Enter gera uma): ');

    if (!senha) return gerada;

    validar(senhaNovaSchema, senha);

    if (senha !== (await perguntar('Repita a senha: '))) throw new Error('As senhas não são iguais.');

    return { senha, gerada: false };
  } finally {
    leitor.close();
  }
}

/** Importado só quando há senha: o módulo exige o `ARGON_SECRET`, já carregado do arquivo de variáveis. */
const gerarHash = async (senha) => (await import('../src/lib/argon.ts')).gerarHash(senha);

/** Comandos SQL de cada operação, com os valores separados. O primeiro precisa encontrar a pessoa. */
async function montar(operacao, lista_argumento) {
  const email = validar(emailSchema, lista_argumento.at(-1));
  const encerrarSessao = ['DELETE FROM sessao WHERE Usuario_id = (SELECT id FROM usuario WHERE email = ?)', [email]];

  switch (operacao) {
    case 'criar': {
      const nome = validar(nomeSchema, lista_argumento.length === 2 ? lista_argumento[0] : undefined);
      const { senha, gerada } = await pedirSenha();

      return {
        lista_comando: [['INSERT INTO usuario (nome, email, senha_hash) VALUES (?, ?, ?)', [nome, email, await gerarHash(senha)]]],
        aviso: `Usuário criado: ${nome} <${email}>.`,
        senha: gerada && senha,
      };
    }
    case 'senha': {
      const { senha, gerada } = await pedirSenha();

      return {
        lista_comando: [
          ['UPDATE usuario SET senha_hash = ? WHERE email = ?', [await gerarHash(senha), email]],
          encerrarSessao,
          // Libera na hora quem passou do limite de tentativas (o login guarda o SHA-256 do e-mail).
          ['DELETE FROM tentativa_login WHERE email_hash = SHA2(?, 256)', [email]],
        ],
        aviso: `Senha trocada e sessões encerradas: ${email}.`,
        senha: gerada && senha,
      };
    }
    case 'desativar':
      return {
        lista_comando: [['UPDATE usuario SET desativado_em = COALESCE(desativado_em, UTC_TIMESTAMP(3)) WHERE email = ?', [email]], encerrarSessao],
        aviso: `Acesso retirado e sessões encerradas: ${email}. Os dados da pessoa continuam.`,
      };
    case 'reativar':
      return { lista_comando: [['UPDATE usuario SET desativado_em = NULL WHERE email = ?', [email]]], aviso: `Acesso devolvido: ${email}.` };
    default:
      throw new Error(USO);
  }
}

const literal = (texto) => `'${texto.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;

function escreverSql(lista_comando) {
  const lista_linha = lista_comando.map(([sql, lista_valor]) => {
    let i = 0;

    return `${sql.replace(/\?/g, () => literal(lista_valor[i++]))};`;
  });

  console.log(['START TRANSACTION;', ...lista_linha, 'COMMIT;'].join('\n'));
}

/** Mesma regra de `src/lib/prisma.ts`: sem `DB_USER`, vale o root do ambiente local. */
const conectar = () =>
  mariadb.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_USER ? process.env.DB_PASSWORD : process.env.DB_ROOT_PASSWORD,
    database: process.env.DB_NAME,
    bigIntAsNumber: true,
  });

async function executar(lista_comando) {
  const conexao = await conectar();

  try {
    await conexao.beginTransaction();

    for (const [i, [sql, lista_valor]] of lista_comando.entries()) {
      const { affectedRows } = await conexao.query(sql, lista_valor);

      if (i === 0 && !affectedRows) throw new Error('Nenhum usuário tem este e-mail.');
    }

    await conexao.commit();
  } catch (erro) {
    await conexao.rollback();
    throw erro.errno === 1062 ? new Error('Já existe um usuário com este e-mail.') : erro;
  } finally {
    await conexao.end();
  }
}

async function listar() {
  const conexao = await conectar();
  const lista_usuario = await conexao
    .query(
      `SELECT nome, email, IF(desativado_em IS NULL, 'ativo', 'desativado') AS situacao,
              (SELECT COUNT(*) FROM sessao WHERE Usuario_id = usuario.id AND expira_em > UTC_TIMESTAMP(3)) AS sessoes
       FROM usuario ORDER BY nome`
    )
    .finally(() => conexao.end());

  console.table(lista_usuario.map((usuario) => ({ ...usuario })));
}

try {
  const { values: opcao, positionals } = parseArgs({
    allowPositionals: true,
    options: { env: { type: 'string', default: '.env' }, sql: { type: 'boolean', default: false } },
  });
  const [operacao, ...lista_argumento] = positionals;

  process.loadEnvFile(opcao.env);

  if (operacao === 'listar') await listar();
  else if (!operacao || !lista_argumento.length) throw new Error(USO);
  else {
    const { lista_comando, aviso, senha } = await montar(operacao, lista_argumento);

    if (opcao.sql) escreverSql(lista_comando);
    else {
      await executar(lista_comando);
      console.error(aviso);
    }

    // Fora da saída padrão: não vai parar num arquivo junto com o SQL.
    if (senha) console.error(`Senha gerada (anote agora, ela não aparece de novo): ${senha}`);
  }
} catch (erro) {
  console.error(`Erro: ${erro.message}`);
  process.exitCode = 1;
}
