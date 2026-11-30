import { randomUUID } from 'node:crypto';
import { requireRole } from '../auth.js';
import { comId } from '../database.js';
import { fail, text, slot, startsAt } from '../validation.js';
import { dadosDoCliente } from './clientes.js';
import { bookingPricing, pricingDate } from '../booking-pricing.js';
import { operationRules } from '../operation.js';
import { localDevelopment } from '../security/index.js';

const equipe = requireRole('barbeiro', 'administrador');
const HORA_EM_MS = 60 * 60 * 1000;
const MINUTO_EM_MS = 60 * 1000;

// O horário simulado só vale em desenvolvimento e apenas para as regras temporais.
function currentTime(req) {
  const value = req.get('X-Demo-Time');
  if (
    localDevelopment(req) &&
    value &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    const date = Date.parse(value);
    if (Number.isFinite(date)) return date;
  }
  return Date.now();
}

async function booking(db, req) {
  const item = await db.collection('agendamentos').findOne({ _id: req.params.id, kind: 'booking' });
  if (!item) fail('Agendamento não encontrado.', 404);
  if (req.user.role === 'cliente' && item.clientId !== req.user._id) fail('Acesso negado.', 403);
  return item;
}

async function selectedServices(services, body) {
  // O formato unitário continua aceito nos formulários da equipe.
  const input = body.serviceIds === undefined ? [text(body.serviceId)] : body.serviceIds;
  if (!Array.isArray(input) || !input.length ||
      input.some(id => typeof id !== 'string' || !id || id.length > 100)) {
    fail('Selecione pelo menos um serviço disponível.');
  }
  if (new Set(input).size !== input.length) fail('Selecione cada serviço apenas uma vez.');
  const found = await services.find({ _id: { $in: input }, active: true }).toArray();
  if (found.length !== input.length) fail('Um dos serviços selecionados está indisponível.');
  const byId = new Map(found.map(service => [service._id, service]));
  return input.map(id => {
    const { name, cents } = byId.get(id);
    return { id, name, cents: Number.isSafeInteger(cents) && cents > 0 ? cents : null };
  });
}

export function registrarAgenda(app, db) {
  const users = db.collection('usuarios');
  const agenda = db.collection('agendamentos');
  const services = db.collection('servicos');
  async function ensureServiceTerms(clientId, ids) {
    const servicesWithTerms = await services
      .find({ _id: { $in: ids }, requiresTerm: true })
      .toArray();
    for (const service of servicesWithTerms) {
      const term = await db
        .collection('termos')
        .findOne({ serviceId: service._id, active: true });
      const accepted =
        term &&
        (await db
          .collection('aceites_termos')
          .findOne({ clientId, termId: term._id, version: term.version }));
      if (!accepted) fail('O cliente precisa aceitar a versão vigente do termo de pigmentação.');
    }
  }

  // A disponibilidade expõe apenas horários ocupados, sem dados de outros clientes.
  app.get('/api/availability', async (req, res) => {
    const occupied = await agenda
      .find({ reserved: true }, { projection: { date: 1, time: 1 } })
      .toArray();
    res.json(occupied.map(comId));
  });

  app.post('/api/bookings/quote', requireRole('cliente'), async (req, res) => {
    const date = pricingDate(req.body.date);
    if (!date) fail('Informe uma data válida.');
    const selected = await selectedServices(services, req.body);
    const { services: priced, totalCents, weeklyLimitReached } =
      await bookingPricing(db, req.user, selected, date);
    res.json({ services: priced, totalCents, weeklyLimitReached });
  });

  app.post('/api/bookings', async (req, res) => {
    const ownerId = req.user.role === 'cliente' ? req.user._id : text(req.body.clientId);
    const owner = await users.findOne({ _id: ownerId, role: 'cliente', deleted: false });
    if (!owner) fail('Selecione um cliente cadastrado.');
    const rules = await operationRules(db);
    if ((await dadosDoCliente(db, owner, rules.absenceLimit)).blocked)
      fail('Este cliente está impedido de fazer novos agendamentos.', 403);
    const selected = await selectedServices(services, req.body);
    const dateAndTime = slot(req.body, rules);
    const price = await bookingPricing(db, owner, selected, dateAndTime.date);
    if (Object.hasOwn(req.body, 'expectedTotalCents') &&
        req.body.expectedTotalCents !== price.totalCents) {
      fail('O valor ou a cobertura mudou. Confira o total e confirme novamente.', 409);
    }
    if (req.user.role === 'cliente') {
      await ensureServiceTerms(owner._id, selected.map(service => service.id));
    }
    const item = {
      _id: randomUUID(),
      ...dateAndTime,
      kind: 'booking',
      reserved: true,
      clientId: owner._id,
      client: owner.name,
      ...(selected.length === 1 ? { serviceId: selected[0].id } : {}),
      services: price.services,
      totalCents: price.totalCents,
      ...(price.planWeek ? { planWeek: price.planWeek } : {}),
      service: selected.map(service => service.name).join(' + '),
      status: 'Agendado',
      createdAt: new Date(),
      updatedAt: new Date()
    };
    try {
      await agenda.insertOne(item);
    } catch (error) {
      if (error.code === 11000 && error.keyPattern?.planWeek) {
        fail('O benefício desta semana já foi usado. Confira o novo total.', 409);
      }
      throw error;
    }
    res.status(201).json(comId(item));
  });

  app.patch('/api/bookings/:id', async (req, res) => {
    const item = await booking(db, req);
    if (!item.reserved) fail('Este agendamento já foi encerrado.', 409);
    const rules = await operationRules(db);
    if (req.user.role === 'cliente' && startsAt(item) - currentTime(req) < rules.rescheduleHours * HORA_EM_MS) {
      fail('A remarcação exige antecedência de ' + rules.rescheduleHours + ' h.');
    }
    const updated = { ...slot(req.body, rules), status: 'Remarcado', updatedAt: new Date() };
    if (updated.date === item.date && updated.time === item.time) fail('Escolha outro horário.');
    if (updated.date !== item.date && item.services?.some(service => service.covered)) {
      const owner = await users.findOne({ _id: item.clientId });
      const price = owner && await bookingPricing(db, owner, item.services, updated.date, item._id);
      if (!price || item.services.some((service, index) => service.covered !== price.services[index].covered)) {
        fail('A cobertura muda nessa data. Escolha outra data ou faça um novo agendamento.', 409);
      }
      if (item.planWeek || price.planWeek) updated.planWeek = price.planWeek;
    }
    const change = {
      previousDate: item.date,
      previousTime: item.time,
      date: updated.date,
      time: updated.time,
      changedAt: updated.updatedAt,
      byStaff: req.user.role !== 'cliente'
    };
    const result = await agenda.updateOne(
      { _id: item._id, reserved: true, updatedAt: item.updatedAt },
      { $set: updated, $push: { rescheduling: change } }
    );
    if (!result.matchedCount) fail('O agendamento foi alterado. Atualize a página.', 409);
    res.json(comId({ ...item, ...updated }));
  });

  app.post('/api/bookings/:id/status', async (req, res) => {
    const item = await booking(db, req);
    const status = req.body.status;
    if (!['Cancelado', 'Concluído', 'Faltou'].includes(status)) fail('Situação inválida.');
    if (item.status === status) return res.json(comId(item));
    if (!item.reserved) fail('Este agendamento já foi encerrado.', 409);
    const rules = await operationRules(db);
    if (req.user.role === 'cliente') {
      if (status !== 'Cancelado') fail('Apenas a equipe registra atendimentos e faltas.', 403);
      if (startsAt(item) - currentTime(req) < rules.cancelHours * HORA_EM_MS)
        fail('O cancelamento exige antecedência de ' + rules.cancelHours + ' h.');
    }
    if (status !== 'Cancelado' && startsAt(item) > currentTime(req))
      fail('O horário do atendimento ainda não começou.');
    if (status === 'Faltou' && startsAt(item) + rules.lateMinutes * MINUTO_EM_MS > currentTime(req))
      fail('A tolerância de atraso é de ' + rules.lateMinutes + ' min.');
    if (status === 'Concluído') {
      const ids = item.services?.map(service => service.id) ?? [item.serviceId];
      await ensureServiceTerms(item.clientId, ids);
    }
    const result = await agenda.updateOne(
      { _id: item._id, reserved: true, updatedAt: item.updatedAt },
      {
        $set: { status, reserved: false, finalizedAt: new Date(), updatedAt: new Date() },
        ...(status === 'Cancelado' ? { $unset: { planWeek: '' } } : {})
      }
    );
    if (!result.matchedCount) fail('O agendamento foi alterado. Atualize a página.', 409);
    res.json({ ...comId(item), status, reserved: false });
  });

  app.post('/api/blocks', equipe, async (req, res) => {
    const item = {
      _id: randomUUID(),
      ...slot(req.body, await operationRules(db)),
      kind: 'block',
      reserved: true,
      reason: text(req.body.reason, 300)
    };
    await agenda.insertOne(item);
    res.status(201).json(comId(item));
  });
  app.delete('/api/blocks/:id', equipe, async (req, res) => {
    const result = await agenda.deleteOne({ _id: req.params.id, kind: 'block' });
    if (!result.deletedCount) fail('Bloqueio não encontrado.', 404);
    res.sendStatus(204);
  });
}
