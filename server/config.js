import { asaasConfig } from './asaas.js';

export const localHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function serverConfig(env = process.env) {
  const mode = env.NODE_ENV || 'development';
  const host = env.HOST || '127.0.0.1';
  const port = Number(env.PORT || 3000);
  const mongoUri = env.MONGODB_URI || 'mongodb://127.0.0.1:27017/guren';
  if (!['development', 'test', 'production'].includes(mode)) throw new Error('NODE_ENV inválido.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
  if (!/^[a-zA-Z0-9.:-]+$/.test(host)) throw new Error('HOST inválido.');
  if (!/^mongodb(?:\+srv)?:\/\/[^/\s]+/.test(mongoUri))
    throw new Error('MONGODB_URI inválida.');
  if (mode === 'production' && !env.MONGODB_URI) throw new Error('Configure MONGODB_URI.');
  let cloudflareOrigin;
  if (env.CLOUDFLARE_ORIGIN) {
    try {
      const url = new URL(env.CLOUDFLARE_ORIGIN);
      if (url.protocol !== 'https:' || url.username || url.password ||
          url.pathname !== '/' || url.search || url.hash || !localHosts.has(host))
        throw new Error();
      cloudflareOrigin = url.origin;
    } catch {
      throw new Error('CLOUDFLARE_ORIGIN exige uma origem HTTPS e HOST local.');
    }
  }
  for (const name of ['DEMO_BARBER_PASSWORD', 'DEMO_ADMIN_PASSWORD']) {
    const value = env[name];
    if (value && (value.length < 8 || value.length > 128)) throw new Error(name + ' inválida.');
  }
  return { host, port, mongoUri, cloudflareOrigin, payment: asaasConfig(env) };
}
