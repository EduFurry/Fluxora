import 'server-only';

import { PrismaClient } from '@/../prisma/prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';

const globalPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

// Em produção, `DB_USER` é um usuário que só acessa o banco do Fluxora. Sem ele vale o `root` do ambiente local.
const usuario = process.env.DB_USER || 'root';
const senha = process.env.DB_USER ? process.env.DB_PASSWORD : process.env.DB_ROOT_PASSWORD;

if (!senha) throw new Error('Configure DB_USER e DB_PASSWORD (no ambiente local, basta DB_ROOT_PASSWORD).');

const adapter = new PrismaMariaDb({
  host: process.env.DB_HOST!,
  port: Number(process.env.DB_PORT),
  user: usuario,
  password: senha,
  database: process.env.DB_NAME!,
  connectionLimit: 5,
});

export const prisma = globalPrisma.prisma ?? new PrismaClient({ adapter });

if (process.env.NODE_ENV !== 'production') globalPrisma.prisma = prisma;
