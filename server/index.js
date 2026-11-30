// Abre a conexão com o banco antes de começar a receber requisições.
import { createApp } from './app.js';
import { serverConfig } from './config.js';
import { connectDatabase } from './database.js';

let settings;
try {
  settings = serverConfig();
} catch (error) {
  // As mensagens do validador identificam o campo sem incluir seu valor.
  console.error('Configuração inválida:', error.message);
  process.exit(1);
}
try {
  const { host, port, mongoUri, cloudflareOrigin, payment } = settings;
  const { client, db } = await connectDatabase(mongoUri);
  const app = createApp(db, { config: payment }, { cloudflareOrigin });
  const server = app.listen(port, host, () =>
    console.log('GUREN disponível em http://' + host + ':' + port)
  );
  server.on('error', async error => {
    console.error('Não foi possível escutar no endereço configurado. Confira HOST e PORT.');
    await client.close();
    process.exitCode = 1;
  });
  function stop() {
    server.close(async () => {
      await client.close();
      process.exit(0);
    });
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} catch (error) {
  console.error(
    error.name === 'MongoServerSelectionError'
      ? 'Não foi possível conectar ao MongoDB. Confira MONGODB_URI e o serviço local.'
      : 'Falha na inicialização. Confira a configuração do servidor e do MongoDB.'
  );
  process.exitCode = 1;
}
