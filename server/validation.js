// Validações usadas pela API. O navegador também valida para orientar o usuário.
import { defaultRules, withTimes } from "./operation.js";
export class RequestError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function fail(message, status = 400) {
  throw new RequestError(message, status);
}

export function text(value, max = 100) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function digits(value) {
  return text(value).replace(/\D/g, '');
}

export function validCpf(value) {
  if (!/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false;
  function check(length) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += Number(value[i]) * (length + 1 - i);
    return ((sum * 10) % 11) % 10 === Number(value[length]);
  }
  return check(9) && check(10);
}

export function profile(data, { whatsappSemDdd = false } = {}) {
  const name = text(data.name);
  const phone = digits(data.phone);
  // Para quem reutiliza o telefone, retire o DDD só no preenchimento automático.
  const fallback = whatsappSemDdd && phone.length > 9 ? phone.slice(2) : phone;
  const whatsapp = data.whatsapp ? digits(data.whatsapp) : fallback;
  if (name.split(/\s+/).length < 2) fail('Informe nome e sobrenome.');
  const whatsappValido = whatsappSemDdd ? /^\d{8,9}$/.test(whatsapp) : /^\d{8,11}$/.test(whatsapp);
  if (!/^\d{8,11}$/.test(phone) || !whatsappValido) {
    fail(
      whatsappSemDdd
        ? 'Informe telefone com 8 a 11 números e WhatsApp sem DDD, com 8 ou 9 números.'
        : 'Informe telefone e WhatsApp com 8 a 11 números.'
    );
  }
  return { name, phone, whatsapp };
}

// Os horários seguem o fuso da barbearia, independentemente do computador do cliente.
export function startsAt(item) {
  return new Date(item.date + 'T' + item.time + ':00-03:00').getTime();
}

export function slot(data, rules = withTimes(defaultRules)) {
  const date = text(data.date, 10);
  const time = text(data.time, 5);
  const day = new Date(date + 'T12:00:00-03:00');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== date ||
    !rules.days.includes(day.getUTCDay()) ||
    (rules.closedAtChristmas && date.endsWith('-12-25')) ||
    !rules.times.includes(time)
  ) {
    fail(
      'Escolha um dia e horário dentro do expediente da barbearia.'
    );
  }
  if (startsAt({ date, time }) <= Date.now()) fail('Escolha um horário futuro.');
  return { date, time };
}
