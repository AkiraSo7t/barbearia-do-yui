import { fail } from './validation.js';

export const defaultRules = Object.freeze({
  days: [1, 2, 3, 4, 5, 6],
  opens: '07:00',
  closes: '20:00',
  breakStart: '12:00',
  breakEnd: '13:00',
  closedAtChristmas: true,
  rescheduleHours: 5,
  cancelHours: 24,
  lateMinutes: 10,
  absenceLimit: 4
});

function minutes(time) {
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

export function withTimes(rules) {
  const times = [];
  for (let start = minutes(rules.opens); start + 60 <= minutes(rules.closes); start += 60) {
    if (rules.breakStart && start < minutes(rules.breakEnd) && start + 60 > minutes(rules.breakStart)) continue;
    times.push(String(Math.floor(start / 60)).padStart(2, '0') + ':' + String(start % 60).padStart(2, '0'));
  }
  return { ...rules, times };
}

export async function operationRules(db) {
  const saved = await db.collection('configuracoes').findOne({ _id: 'operacao' });
  return withTimes({ ...defaultRules, ...saved?.rules });
}

export function validateOperation(body) {
  if (!Array.isArray(body.days) || !body.days.length ||
      body.days.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
      typeof body.closedAtChristmas !== 'boolean') fail('Informe os dias e a regra de Natal.');
  const clock = value => typeof value === 'string' && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
  if (!clock(body.opens) || !clock(body.closes) || minutes(body.closes) - minutes(body.opens) < 60) {
    fail('O expediente precisa ter pelo menos uma hora.');
  }
  if (body.breakStart !== '' || body.breakEnd !== '') {
    if (!clock(body.breakStart) || !clock(body.breakEnd) ||
        body.breakStart < body.opens || body.breakEnd > body.closes || body.breakStart >= body.breakEnd) {
      fail('O intervalo precisa estar dentro do expediente. Deixe os dois campos vazios se não houver intervalo.');
    }
  }
  for (const [key, min, max] of [
    ['rescheduleHours', 0, 720], ['cancelHours', 0, 720],
    ['lateMinutes', 0, 60], ['absenceLimit', 1, 100]
  ]) {
    if (!Number.isInteger(body[key]) || body[key] < min || body[key] > max) {
      fail('Informe valores inteiros dentro dos limites indicados.');
    }
  }
  const rules = Object.fromEntries(Object.keys(defaultRules).map(key => [key, body[key]]));
  rules.days = [...new Set(rules.days)].sort();
  if (!withTimes(rules).times.length) fail('O expediente precisa oferecer ao menos um horário completo.');
  return rules;
}
