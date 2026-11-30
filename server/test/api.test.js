import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { connectDatabase } from '../database.js';
import { createApp } from '../app.js';
import { hashPassword } from '../auth.js';
import { serverConfig } from '../config.js';

test('Configuração inválida não revela o valor informado', () => {
  assert.throws(() => serverConfig({ PORT: '70000' }), /PORT inválida/);
  assert.throws(() => serverConfig({ MONGODB_URI: 'segredo-ficticio' }), /^Error: MONGODB_URI inválida/);
  assert.throws(() => serverConfig({ CLOUDFLARE_ORIGIN: 'http://example.test' }), /origem HTTPS/);
  assert.throws(() => serverConfig({ ASAAS_API_URL: 'https://api.asaas.com/v3' }), /Sandbox/);
  assert.throws(() => serverConfig({ ASAAS_API_KEY: '$aact_hmlg_teste' }), /em conjunto/);
});

// Cada execução cria seu próprio banco. O banco guren nunca é limpo pelo teste.
test('API com MongoDB: contas, permissões, persistência e concorrência da agenda', async () => {
  const name = 'guren_test_' + randomUUID().replaceAll('-', '');
  const connection = await connectDatabase('mongodb://127.0.0.1:27017/' + name);
  const { db, client } = connection;
  const origin = 'https://guren.example.test';
  const server = createApp(db, undefined, { cloudflareOrigin: origin }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/api';
  const password = 'TesteSeguro123';
  let count = 0;
  async function request(path, method = 'GET', data, cookie, expected = 200) {
    const response = await fetch(url + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'guren',
        ...(cookie ? { Cookie: cookie } : {})
      },
      ...(data ? { body: JSON.stringify(data) } : {})
    });
    const body = response.status === 204 ? null : await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    count++;
    return { body, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  // No cadastro de demonstração são exigidos 11 dígitos, mesmo para um CPF fictício.
  const details = {
    name: 'Cliente Teste',
    cpf: '00000000000',
    phone: '31999999999',
    whatsapp: '999999999',
    password,
    confirm: password
  };
  try {
    await request('/auth/me', 'GET', null, null, 401);
    await request('/auth/register', 'POST', { ...details, cpf: '0000000000' }, null, 400);
    const first = await request(
      '/auth/register',
      'POST',
      { ...details, role: 'administrador' },
      null,
      201
    );
    const cookie = first.cookie;
    assert.equal(first.body.role, 'cliente');
    assert.equal(first.body.passwordHash, undefined);
    assert.equal(
      (await db.collection('usuarios').findOne({ cpf: details.cpf })).password,
      undefined
    );
    await request('/auth/register', 'POST', details, null, 409);
    await request('/auth/login', 'POST', { username: details.cpf, password: 'errada' }, null, 401);
    await request('/auth/login', 'POST', { username: details.cpf, password });
    await request('/services', 'POST', { name: 'Teste' }, cookie, 403);
    const second = await request(
      '/auth/register',
      'POST',
      { ...details, name: 'Outro Cliente', cpf: '11144477735' },
      null,
      201
    );
    const admin = {
      _id: randomUUID(),
      name: 'Administrador Teste',
      username: 'admin.teste',
      role: 'administrador',
      deleted: false,
      blocked: false,
      passwordHash: await hashPassword(password)
    };
    const barber = { ...admin, _id: randomUUID(), username: 'barbeiro.teste', role: 'barbeiro' };
    await db.collection('usuarios').insertMany([admin, barber]);
    const adminSession = await request('/auth/login', 'POST', {
      username: admin.username,
      password
    });
    const barberSession = await request('/auth/login', 'POST', {
      username: barber.username,
      password
    });
    await request(
      '/profile',
      'PATCH',
      {
        name: 'Nome Atualizado',
        phone: '31988888888',
        whatsapp: '988888888',
        role: 'administrador'
      },
      cookie
    );
    assert.equal((await request('/auth/me', 'GET', null, cookie)).body.role, 'cliente');
    const date = new Date(Date.now() + 4 * 86400000);
    if (date.getUTCDay() === 0) date.setUTCDate(date.getUTCDate() + 1);
    const value = { date: date.toISOString().slice(0, 10), time: '09:00', serviceId: '0' };
    await request('/bookings', 'POST', { ...value, time: '12:00' }, cookie, 400);
    // O índice único é quem garante exclusividade sob concorrência.
    const race = await Promise.all(
      [cookie, second.cookie].map(session =>
        fetch(url + '/bookings', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'guren',
            Cookie: session
          },
          body: JSON.stringify(value)
        })
      )
    );
    assert.deepEqual(race.map(item => item.status).sort(), [201, 409]);
    const ownerIndex = race[0].status === 201 ? 0 : 1;
    const ownerCookie = [cookie, second.cookie][ownerIndex];
    const otherCookie = [cookie, second.cookie][1 - ownerIndex];
    const booked = await race[ownerIndex].json();
    await request('/bookings/' + booked.id, 'PATCH', { ...value, time: '10:00' }, otherCookie, 403);
    await request('/bookings/' + booked.id, 'PATCH', { ...value, time: '10:00' }, ownerCookie);
    await request('/blocks', 'POST', { ...value, time: '10:00' }, barberSession.cookie, 409);
    const block = await request(
      '/blocks',
      'POST',
      { ...value, time: '11:00' },
      barberSession.cookie,
      201
    );
    await request('/bookings', 'POST', { ...value, time: '11:00' }, ownerCookie, 409);
    await request('/blocks/' + block.body.id, 'DELETE', null, cookie, 403);
    await request('/blocks/' + block.body.id, 'DELETE', null, barberSession.cookie, 204);
    assert.equal((await request('/panel', 'GET', null, otherCookie)).body.bookings.length, 0);
    await request(
      '/bookings/' + booked.id + '/status',
      'POST',
      { status: 'Cancelado' },
      ownerCookie
    );
    await request(
      '/bookings/' + booked.id + '/status',
      'POST',
      { status: 'Cancelado' },
      ownerCookie
    );
    await request('/bookings', 'POST', { ...value, time: '10:00' }, ownerCookie, 201);
    await request(
      '/plans/basico',
      'PATCH',
      { name: 'Básico', cents: 14500, benefits: 'Benefícios atualizados' },
      adminSession.cookie,
      204
    );
    assert.equal(
      (await request('/catalog')).body.plans.find(plan => plan.id === 'basico').cents,
      14500
    );
    const owner = ownerIndex === 0 ? first.body : second.body;
    await db.collection('agendamentos').insertMany(
      Array.from({ length: 4 }, (_, i) => ({
        _id: randomUUID(),
        clientId: owner.id,
        kind: 'booking',
        date: '2020-01-0' + (i + 1),
        time: '08:00',
        status: 'Faltou',
        finalizedAt: new Date(),
        reserved: false
      }))
    );
    await request('/bookings', 'POST', { ...value, time: '14:00' }, ownerCookie, 403);
    await request(
      '/clients/' + owner.id + '/access',
      'PATCH',
      { blocked: false },
      adminSession.cookie,
      204
    );
    const simulatedBooking = await request(
      '/bookings',
      'POST',
      { ...value, time: '14:00' },
      ownerCookie,
      201
    );
    await request(
      '/bookings/' + simulatedBooking.body.id + '/status',
      'POST',
      { status: 'Faltou' },
      barberSession.cookie,
      400
    );
    const simulatedTime = new Date(value.date + 'T14:11:00-03:00').toISOString();
    const simulatedResponse = await fetch(
      url + '/bookings/' + simulatedBooking.body.id + '/status',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'guren',
          'X-Demo-Time': simulatedTime,
          Cookie: barberSession.cookie
        },
        body: JSON.stringify({ status: 'Faltou' })
      }
    );
    assert.equal(simulatedResponse.status, 200);
    assert.equal((await simulatedResponse.json()).status, 'Faltou');
    await request('/clients/' + owner.id, 'DELETE', null, barberSession.cookie, 403);
    await request('/clients/' + owner.id, 'DELETE', null, adminSession.cookie, 204);
    await request('/auth/me', 'GET', null, ownerCookie, 401);
    await request('/auth/logout', 'POST', null, otherCookie, 204);
    await request('/auth/me', 'GET', null, otherCookie, 401);
    const forbidden = await fetch(url + '/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(forbidden.status, 403);
    const config = await fetch(url.replace('/api', '') + '/server/.env', { redirect: 'manual' });
    assert.equal(config.status, 404);
    const page = await fetch(url.replace('/api', '') + '/Administrador/index.html', {
      headers: { Cookie: barberSession.cookie }
    });
    assert.equal(page.status, 403);
    const root = url.replace('/api', '');
    for (const file of ['/.env', '/server/.env', '/server/config.js', '/assets/%2eenv', '/Landpage/.hallmark/before.json', '/login/login/.env']) {
      assert.equal((await fetch(root + file)).status, 404, file);
    }
    const login = await fetch(root + '/login/login/login.html');
    assert.ok(login.headers.has('content-security-policy'));
    assert.ok(!login.headers.has('x-powered-by'));
    assert.doesNotMatch(await login.text(), /(?:Barbeiro|Admin)@123/);
    const scoped = await fetch(url + '/panel', { headers: { Cookie: cookie } });
    assert.equal(scoped.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await scoped.text(), /passwordHash/);

    const baseHeaders = { 'Content-Type': 'application/json', 'X-Requested-With': 'guren' };
    const badJson = await fetch(url + '/auth/login', {
      method: 'POST', headers: baseHeaders, body: '{"segredo-ficticio":'
    });
    assert.equal(badJson.status, 400);
    assert.doesNotMatch(await badJson.text(), /segredo-ficticio/);
    for (const body of ['{"username":{"$ne":null}}', '{"data":[{"__proto__":{}}]}']) {
      const rejected = await fetch(url + '/auth/login', { method: 'POST', headers: baseHeaders, body });
      assert.equal(rejected.status, 400);
    }

    const proxyHeaders = {
      ...baseHeaders, Host: new URL(origin).host, Origin: origin,
      'CF-Connecting-IP': '192.0.2.10', 'X-Forwarded-Proto': 'https'
    };
    // O cliente HTTP de baixo nível mantém o Host público ao conectar ao loopback.
    const tunnelRequest = (path, headers, data) => new Promise((resolve, reject) => {
      const req = httpRequest(url + path, { method: data ? 'POST' : 'GET', headers }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({
          status: res.statusCode, headers: new Headers(res.headers),
          body: Buffer.concat(chunks).toString()
        }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end(data ? JSON.stringify(data) : undefined);
    });
    const viaTunnel = (headers, data) => tunnelRequest('/auth/login', headers, data);
    const adminLogin = { username: admin.username, password };
    const proxied = await viaTunnel(proxyHeaders, adminLogin);
    assert.equal(proxied.status, 200, proxied.body);
    assert.match(proxied.headers.get('set-cookie'), /; Secure/);
    assert.match(proxied.headers.get('set-cookie'), /; HttpOnly/);
    assert.match(proxied.headers.get('set-cookie'), /; SameSite=Strict/);
    assert.ok(proxied.headers.has('strict-transport-security'));
    assert.equal((await viaTunnel({ ...proxyHeaders, Origin: 'https://outro.example.test' }, adminLogin)).status, 403);
    assert.equal((await viaTunnel({ ...proxyHeaders, 'X-Forwarded-Proto': 'http' }, adminLogin)).status, 403);

    const demo = { ...barber, _id: randomUUID(), username: 'demo.teste', demo: true };
    await db.collection('usuarios').insertOne(demo);
    const localDemo = await request('/auth/login', 'POST', { username: demo.username, password });
    assert.equal((await viaTunnel(proxyHeaders, { username: demo.username, password })).status, 401);
    assert.equal((await tunnelRequest('/auth/me', {
      ...proxyHeaders, Cookie: localDemo.cookie
    })).status, 401);

    for (let attempt = 0; attempt < 15; attempt++) {
      assert.equal((await viaTunnel({ ...proxyHeaders, 'CF-Connecting-IP': '192.0.2.11' }, {})).status, 401);
    }
    assert.equal((await viaTunnel({ ...proxyHeaders, 'CF-Connecting-IP': '192.0.2.11' }, {})).status, 429);
    assert.equal((await viaTunnel({ ...proxyHeaders, 'CF-Connecting-IP': '192.0.2.12' }, {})).status, 401);
    console.log(count + ' operações da API e verificações extras de segurança concluídas.');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await db.dropDatabase();
    await client.close();
  }
});
