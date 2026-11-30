import { isIP } from 'node:net';
import helmet from 'helmet';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { localHosts } from '../config.js';
import { fail } from '../validation.js';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function localDevelopment(req) {
  // cloudflared chega pelo loopback, então também verificamos o Host e os cabeçalhos.
  return process.env.NODE_ENV !== 'production' &&
    loopback.has(req.socket.remoteAddress) && localHosts.has(req.hostname) &&
    !['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto', 'CF-Connecting-IP']
      .some(header => req.get(header));
}

function hasUnsafeKeys(body) {
  const objects = [body];
  while (objects.length) {
    const value = objects.pop();
    if (!value || typeof value !== 'object') continue;
    for (const [key, child] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('.') ||
          ['__proto__', 'constructor', 'prototype'].includes(key)) return true;
      if (child && typeof child === 'object') objects.push(child);
    }
  }
  return false;
}

export function validateJson(req, res, next) {
  if (hasUnsafeKeys(req.body)) fail('O JSON contém campos não permitidos.');
  next();
}

export function installSecurity(app, { cloudflareOrigin } = {}) {
  const production = process.env.NODE_ENV === 'production';
  const tunnelHost = cloudflareOrigin && new URL(cloudflareOrigin).host;
  app.use((req, res, next) => {
    const ip = req.get('CF-Connecting-IP');
    // Confia no túnel apenas no host configurado e quando o proxy roda nesta máquina.
    const tunnel = Boolean(tunnelHost && req.get('host') === tunnelHost);
    if (tunnel && (!loopback.has(req.socket.remoteAddress) || !ip || !isIP(ip) ||
        req.get('X-Forwarded-Proto') !== 'https'))
      return res.status(403).json({ message: 'Use HTTPS para acessar o túnel.' });
    req.publicTunnel = Boolean(tunnel);
    req.clientAddress = tunnel ? ip : req.socket.remoteAddress;
    res.locals.secureRequest = req.secure || req.publicTunnel || (req.gurenVercel && req.get('X-Forwarded-Proto') === 'https');
    next();
  });

  const headers = options => helmet({
    referrerPolicy: { policy: 'same-origin' },
    xFrameOptions: { action: 'deny' },
    strictTransportSecurity: options.secure,
    contentSecurityPolicy: {
      directives: {
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: ["'self'"],
        upgradeInsecureRequests: options.secure ? [] : null
      }
    }
  });
  const httpsHeaders = headers({ secure: true });
  const httpHeaders = headers({ secure: false });
  app.use((req, res, next) => (res.locals.secureRequest ? httpsHeaders : httpHeaders)(req, res, next));

  // O frontend usa a mesma origem; a API não concede acesso CORS a outros sites.
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (['GET', 'HEAD'].includes(req.method)) return next();
    const origin = req.get('Origin');
    const expected = req.publicTunnel ? cloudflareOrigin : (res.locals.secureRequest ? 'https' : req.protocol) + '://' + req.get('host');
    if (req.get('X-Requested-With') !== 'guren' || (origin && origin !== expected) ||
        req.get('Sec-Fetch-Site') === 'cross-site') {
      return res.status(403).json({ message: 'Origem da requisição inválida.' });
    }
    next();
  });

  const skipLocalRegister = req => !production &&
    process.env.NODE_ENV === 'development' && localDevelopment(req);
  app.post('/api/auth/login', limit(15, { skipSuccessfulRequests: true }));
  app.post('/api/auth/register', limit(12, { skip: skipLocalRegister }));
  app.post('/api/pix', limit(20));
  app.get('/api/pix/:id', limit(100));
  const writes = limit(240, {
    skip: req => /^\/api\/auth\/register\/?$/i.test(req.originalUrl.split('?')[0]) && skipLocalRegister(req)
  });
  app.use('/api', (req, res, next) =>
    ['GET', 'HEAD'].includes(req.method) ? next() : writes(req, res, next)
  );
  // O webhook tem autenticação própria e não depende dos cookies ou da origem do navegador.
  app.post('/webhooks/asaas', limit(120));
}

function limit(count, options = {}) {
  return rateLimit({
    windowMs: 15 * 60_000,
    limit: count,
    keyGenerator: req => ipKeyGenerator(req.clientAddress || ''),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { message: 'Muitas tentativas. Aguarde e tente novamente.' },
    ...options
  });
}
