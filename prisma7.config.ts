import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const host = process.env.DB_HOST!;
const port = process.env.DB_PORT!;
const database = process.env.DB_NAME!;
// Mesma regra de src/lib/prisma.ts: sem DB_USER vale o root do ambiente local.
const user = process.env.DB_USER || 'root';
const password = (process.env.DB_USER ? process.env.DB_PASSWORD : process.env.DB_ROOT_PASSWORD) ?? '';

export default defineConfig({
  schema: 'prisma/schema.prisma',

  migrations: { path: 'prisma/migrations' },

  datasource: { url: `mysql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${database}` },
});
