// Monta a aplicação Express. A ordem dos middlewares define quando cada proteção entra em ação.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountAuth, sessionMiddleware, requireRole } from './auth.js';
import { mountRoutes } from './routes.js';
import { mountPayments } from './payments.js';
import { installSecurity, validateJson } from './security/index.js';
import { RequestError } from './validation.js';

const root = fileURLToPath(new URL('../', import.meta.url));

const staticOptions = { dotfiles: 'ignore' };
const publicExtensions = new Set(['.html', '.css', '.js', '.jpg', '.png', '.svg', '.txt', '.webp']);

function serveFiles(folder) {
  const serve = express.static(path.join(root, folder), staticOptions);
  return (req, res, next) => {
    const extension = path.extname(req.path).toLowerCase();
    if (extension && !publicExtensions.has(extension)) return next();
    serve(req, res, next);
  };
}

export function createApp(db, paymentOptions, securityOptions) {
  const app = express();
  app.disable('x-powered-by');
  installSecurity(app, securityOptions);
  app.use(express.json({ limit: '32kb' }));
  app.use(validateJson);
  app.use((req, res, next) => {
    if (
      ['POST', 'PATCH'].includes(req.method) &&
      req.path !== '/api/auth/logout' &&
      (!req.body || Array.isArray(req.body) || typeof req.body !== 'object')
    ) {
      return res.status(400).json({ message: 'Envie os campos da operação em JSON.' });
    }
    next();
  });
  app.use(sessionMiddleware(db));
  app.use('/api', (req, res, next) => {
    const role = req.get('X-Panel-Role');
    const userId = req.get('X-Panel-User');
    // Uma aba aberta pode ficar com os dados da conta anterior após outro login.
    if (req.user && ((role && role !== req.user.role) || (userId && userId !== req.user._id))) {
      return res.status(409).json({
        code: 'PANEL_SESSION_CHANGED',
        message: 'A conta ativa mudou. Entre novamente para continuar.'
      });
    }
    next();
  });
  app.get('/api/health', async (req, res) => {
    await db.command({ ping: 1 });
    res.json({ status: 'ok', database: 'MongoDB' });
  });
  mountAuth(app, db);
  mountPayments(app, db, paymentOptions);
  mountRoutes(app, db);
  app.use('/api', (req, res) => res.status(404).json({ message: 'Rota não encontrada.' }));
  app.get('/', (req, res) => res.redirect('/Landpage/index.html'));
  app.use('/User/assets', serveFiles('User/assets'));
  for (const [folder, role] of [
    ['User', 'cliente'],
    ['Barbeiro', 'barbeiro'],
    ['Administrador', 'administrador']
  ]) {
    app.use(
      '/' + folder,
      requireRole(role),
      (req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
      },
      serveFiles(folder)
    );
  }
  // Apenas as pastas públicas são servidas. Configurações e código do servidor ficam privados.
  for (const folder of ['Landpage', 'login', 'assets'])
    app.use('/' + folder, serveFiles(folder));
  app.use((req, res) => res.status(404).send('Página não encontrada.'));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(new Error('Resposta interrompida.'));
    if (error instanceof RequestError) {
      return res.status(error.status).json({ message: error.message });
    }
    if (error.code === 11000) {
      return res.status(409).json({
        message: 'CPF, usuário, nome de catálogo ou horário já cadastrado. Atualize os dados e tente novamente.'
      });
    }
    const messages = {
      400: 'Requisição inválida. Confira o conteúdo enviado.',
      403: 'Acesso negado.',
      404: 'Recurso não encontrado.',
      413: 'O conteúdo enviado excede o tamanho permitido.',
      415: 'Formato de requisição não aceito.'
    };
    const status = Object.hasOwn(messages, error.status) ? Number(error.status) : 500;
    // Nunca registre o erro bruto, que pode conter corpo, credenciais ou dados do banco.
    if (status === 500) console.error('Falha interna ao processar uma requisição.');
    res.status(status).json({ message: messages[status] || 'Não foi possível concluir a operação.' });
  });
  return app;
}
