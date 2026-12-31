/**
 * Aplica no banco as migrações da pasta `migration/`. Roda no fim do `npm run build`: se falhar, o build
 * falha, e a versão nova não é publicada com um banco que não serve para ela.
 *
 * - Só lê arquivos `NNN-nome.sql`, em ordem. Os outros da pasta (cópias do banco, contas) são ignorados.
 * - Cada arquivo se registra na tabela `migracao`, na última linha. Vale também para quem o aplica pelo
 *   phpMyAdmin: o build seguinte não o repete.
 * - O banco não desfaz um CREATE ou ALTER: cada arquivo precisa poder rodar de novo (IF NOT EXISTS).
 *
 * `MIGRACAO=manual` pula esta etapa, para quando o build não alcança o banco.
 */
import mariadb from 'mariadb';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const PASTA = new URL('../migration/', import.meta.url);
const TRAVA = 'fluxora_migracao';

const listarArquivo = () =>
  readdirSync(PASTA)
    .filter((nome) => /^\d{3}-[\w-]+\.sql$/.test(nome))
    .sort();

/** Mesma regra de `src/lib/prisma.ts`: sem `DB_USER`, vale o root do ambiente local. */
const conectar = () =>
  mariadb.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_USER ? process.env.DB_PASSWORD : process.env.DB_ROOT_PASSWORD,
    database: process.env.DB_NAME,
    connectTimeout: 10_000,
    multipleStatements: true,
  });

async function listarAplicada(conexao) {
  const [existe] = await conexao.query("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'migracao'");

  if (!existe) return new Set();

  return new Set((await conexao.query('SELECT nome FROM migracao')).map(({ nome }) => nome));
}

async function migrar(conexao) {
  // Dois builds ao mesmo tempo: o segundo espera e encontra tudo aplicado.
  const [{ obtida }] = await conexao.query('SELECT CAST(GET_LOCK(?, 60) AS INT) AS obtida', [TRAVA]);

  if (Number(obtida) !== 1) throw new Error('Outra migração está em andamento. Tente de novo em instantes.');

  const lista_aplicada = await listarAplicada(conexao);
  const lista_pendente = listarArquivo().filter((nome) => !lista_aplicada.has(nome));

  for (const nome of lista_pendente) {
    try {
      await conexao.query(readFileSync(new URL(nome, PASTA), 'utf8'));
    } catch (erro) {
      throw new Error(`${nome}: ${explicar(erro)}`);
    }

    if (!(await listarAplicada(conexao)).has(nome)) throw new Error(`${nome}: falta registrar a migração na última linha do arquivo.`);

    console.log(`Migração aplicada: ${nome}`);
  }

  if (!lista_pendente.length) console.log('Banco em dia: nenhuma migração pendente.');
}

/** `sqlMessage` não traz o comando nem os valores, ao contrário de `message`. */
function explicar(erro) {
  const motivo = erro.sqlMessage ?? erro.message;

  // 1044, 1142 e 1370: o usuário entra, mas não pode alterar a estrutura.
  if ([1044, 1142, 1370].includes(erro.errno))
    return `${motivo}\nO usuário do banco precisa de acesso total (Full access, no hPanel) enquanto a migração é aplicada.`;

  return motivo;
}

if (existsSync('.env')) process.loadEnvFile('.env');

if (process.env.MIGRACAO === 'manual') console.warn('MIGRACAO=manual: aplique pelo phpMyAdmin os arquivos novos de migration/ antes de publicar.');
else {
  let conexao;

  try {
    conexao = await conectar().catch((erro) => {
      throw new Error(
        `não foi possível conectar ao banco (${erro.code ?? erro.errno}: ${explicar(erro)}).\n` +
          'Confira as variáveis DB_*. Se o build não alcança o banco, importe pelo phpMyAdmin os arquivos novos de migration/ e defina MIGRACAO=manual.'
      );
    });
    await migrar(conexao);
  } catch (erro) {
    console.error(`Migração não concluída: ${erro.message}`);
    process.exitCode = 1;
  } finally {
    await conexao?.end();
  }
}
