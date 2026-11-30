import { cp, mkdir, writeFile } from 'node:fs/promises';

const output = '.vercel/output';
const backend = output + '/functions/guren.func';
await mkdir(backend, { recursive: true });

const publicDirs = ['Landpage', 'login', 'assets', 'User/assets'];
const protectedDirs = ['User', 'Barbeiro', 'Administrador'];
function publicFile(path) {
  return !path.split(/[\\/]/).some(part => part.startsWith('.')) && !/\.(pem|key|p12|pfx|jks)$/i.test(path);
}
for (const dir of publicDirs)
  await cp(dir, output + '/static/' + dir, { recursive: true, filter: publicFile });
for (const dir of [...protectedDirs, 'server', 'node_modules'])
  await cp(dir, backend + '/' + dir, { recursive: true, filter: publicFile });

await writeFile(backend + '/package.json', JSON.stringify({ type: 'module' }));
await writeFile(backend + '/.vc-config.json', JSON.stringify({
  runtime: 'nodejs22.x', handler: 'request.js', launcherType: 'Nodejs',
  shouldAddHelpers: false, maxDuration: 30
}));
await writeFile(backend + '/request.js', `import { createApp } from './server/app.js';
import { connectDatabase } from './server/database.js';

let appPromise;
export default async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname === '/guren'\n    ? url.searchParams.getAll('__guren_path').at(-1)\n    : url.pathname;
  if (!route || !/^\\/(api|webhooks|User|Barbeiro|Administrador)(\\/|$)/.test(route)) {
    res.statusCode = 404;
    return res.end();
  }
  url.searchParams.delete('__guren_path');
  req.url = route + url.search;
  req.gurenVercel = process.env.VERCEL === '1';
  try {
    process.env.NODE_ENV = 'production';
    const uri = process.env.MONGODB_URI;
    if (!uri || !(uri.startsWith('mongodb+srv://') || uri.startsWith('mongodb://'))) throw new Error();
    appPromise ??= connectDatabase(uri).then(({ db }) => createApp(db));
    const app = await appPromise;
    app(req, res);
  } catch {
    appPromise = undefined;
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ message: 'Serviço indisponível.' }));
  }
}
`);
await writeFile(output + '/config.json', JSON.stringify({
  version: 3,
  routes: [
    { src: '^/$', status: 302, headers: { Location: '/Landpage/index.html' } },
    { handle: 'filesystem' },
    { src: '^(/(?:api|webhooks|User|Barbeiro|Administrador)(?:/.*)?)$', dest: '/guren?__guren_path=$1' }
  ]
}, null, 2));
