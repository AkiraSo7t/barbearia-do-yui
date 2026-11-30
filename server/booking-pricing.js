const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

function weekOf(date) {
  const day = new Date(date + 'T12:00:00Z');
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

export function pricingDate(value) {
  if (value === undefined || value === '') return localDay.format(new Date());
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(value + 'T12:00:00Z')
    : null;
  return date && Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
    ? value
    : null;
}

export async function bookingPricing(db, owner, services, date, excludeId) {
  const today = localDay.format(new Date());
  const eligible = owner.plan &&
    (!owner.planEndsOn || owner.planEndsOn >= today && owner.planEndsOn >= date) &&
    (!owner.planStartsOn || owner.planStartsOn <= date);
  const plan = eligible && await db.collection('planos').findOne(
    owner.planId ? { _id: owner.planId } : { name: owner.plan }
  );
  const allowed = new Set(plan?.services ?? []);
  const limited = plan?.weeklyLimit === 1;
  const week = limited ? weekOf(date) : null;
  const claimed = limited && await db.collection('agendamentos').findOne({
    clientId: owner._id, planWeek: week, ...(excludeId ? { _id: { $ne: excludeId } } : {})
  });
  const covered = new Set(claimed ? [] : services.filter(service => allowed.has(service.id)).map(service => service.id));

  // No Intermediário, quando os dois são pedidos juntos, o plano cobre o adicional mais caro.
  if (plan?._id === 'intermediario' && covered.has('2') && covered.has('3')) {
    const eyebrow = services.find(service => service.id === '2');
    const pigment = services.find(service => service.id === '3');
    covered.delete((eyebrow.cents ?? 0) > (pigment.cents ?? 0) ? '3' : '2');
  }

  const priced = services.map(service => ({ ...service, covered: covered.has(service.id) }));
  const extras = priced.filter(service => !service.covered);
  const totalCents = extras.some(service => service.cents === null)
    ? null
    : extras.reduce((total, service) => total + service.cents, 0);
  return {
    services: priced,
    totalCents,
    planWeek: covered.size ? week : null,
    weeklyLimitReached: Boolean(claimed)
  };
}
