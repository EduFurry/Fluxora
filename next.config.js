// @ts-check

/** Regras que o navegador aplica a todas as respostas do site. */
const LISTA_CABECALHO = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
];

// Só em produção: no ambiente local, prenderia o `localhost` ao HTTPS por um ano, em qualquer projeto.
if (process.env.NODE_ENV === 'production') LISTA_CABECALHO.push({ key: 'Strict-Transport-Security', value: 'max-age=31536000' });

/**
 * Precisa ser um objeto (não uma função): o deploy da Hostinger acrescenta `output: 'standalone'` a ele.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  agentRules: false,
  experimental: { 
    agentUpgrade: false,
    turbopackPluginRuntimeStrategy: 'workerThreads'
  },
  typescript: { ignoreBuildErrors: false, tsconfigPath: 'tsconfig.json' },
  allowedDevOrigins: ['192.168.*.*'],
  poweredByHeader: false,
  // As telas não usam `next/image`: desliga a rota pública que redimensiona imagens.
  images: { unoptimized: true },
  headers: async () => [{ source: '/:caminho*', headers: LISTA_CABECALHO }],
};

module.exports = nextConfig;
