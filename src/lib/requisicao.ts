import 'server-only';

import { BlockList, isIP } from 'node:net';

/**
 * Lê um corpo JSON de até `limite` bytes. Ao passar do limite, para de ler: `request.json()`
 * guardaria o corpo inteiro na memória, de qualquer tamanho.
 *
 * @returns O valor, ou `undefined` se o corpo for grande demais ou não for JSON.
 */
export async function lerJson(request: Request, limite: number): Promise<unknown> {
  const lista_pedaco: Uint8Array[] = [];
  let tamanho = 0;

  try {
    for await (const pedaco of request.body ?? []) {
      tamanho += pedaco.length;

      if (tamanho > limite) return undefined;

      lista_pedaco.push(pedaco);
    }

    return JSON.parse(Buffer.concat(lista_pedaco).toString('utf8'));
  } catch {
    return undefined;
  }
}

/** Endereços internos: quando aparecem, são de um intermediário da hospedagem, igual para todas as pessoas. */
const REDE_INTERNA = new BlockList();

REDE_INTERNA.addSubnet('127.0.0.0', 8);
REDE_INTERNA.addSubnet('10.0.0.0', 8);
REDE_INTERNA.addSubnet('172.16.0.0', 12);
REDE_INTERNA.addSubnet('192.168.0.0', 16);
REDE_INTERNA.addSubnet('fc00::', 7, 'ipv6');
REDE_INTERNA.addAddress('::1', 'ipv6');

const ehPublico = (ip: string) => isIP(ip) !== 0 && !REDE_INTERNA.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

/**
 * IP de quem fez a requisição, como a Cloudflare ou a hospedagem informam. Quem acessa o servidor
 * sem passar pela Cloudflare consegue forjar estes cabeçalhos: use para registro e como reforço,
 * nunca como única proteção.
 *
 * @returns O IP, ou `null` se nenhum cabeçalho trouxer um endereço público.
 */
export function lerIp(cabecalho: Headers) {
  // No `x-forwarded-for`, só o último endereço foi escrito pela hospedagem; os anteriores vêm do cliente.
  const lista_candidato = [cabecalho.get('cf-connecting-ip'), cabecalho.get('x-real-ip'), cabecalho.get('x-forwarded-for')?.split(',').at(-1)];

  return lista_candidato.map((ip) => ip?.trim() ?? '').find(ehPublico) ?? null;
}
