import 'server-only';

import * as argon from 'argon2';

const SEGREDO_ARGON = process.env.ARGON_SECRET;

if (!SEGREDO_ARGON) throw new Error('ARGON_SECRET não foi configurada.');

export async function gerarHash(senha: string) {
  const config: argon.HashOptions = {
    memoryCost: 131072, // 128 MiB
    timeCost: 4,
    parallelism: 2,
    hashLength: 32,
    type: 2,
    secret: Buffer.from(SEGREDO_ARGON, 'utf8'),
  };
  const senhaHash = await argon.hash(senha, config);
  return senhaHash;
}

export async function verificarSenha(senha: string, senha_hash: string): Promise<boolean> {
  return await argon.verify(senha_hash, senha, { secret: Buffer.from(SEGREDO_ARGON, 'utf8') });
}
