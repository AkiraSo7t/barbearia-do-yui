(() => {
  const weekdays = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const rules = () => window.gurenApi.data.operation;

  function isOpenDate(date, schedule = rules()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const day = new Date(date + 'T12:00:00Z');
    return Number.isFinite(+day) && day.toISOString().slice(0, 10) === date &&
      schedule.days.includes(day.getUTCDay()) &&
      !(schedule.closedAtChristmas && date.endsWith('-12-25'));
  }

  function getBlocks() {
    return document.documentElement.dataset.panelRole === 'cliente'
      ? gurenApi.data.occupied
      : gurenApi.data.blocks;
  }

  function renderRules(schedule) {
    if (!schedule) return;
    const days = schedule.days.join() === '1,2,3,4,5,6'
      ? 'Segunda a sábado'
      : schedule.days.map(day => weekdays[day]).join(', ');
    const calendar = days + (schedule.closedAtChristmas ? ' · fechado no Natal' : '');
    const hours = schedule.opens + ' às ' + schedule.closes;
    const interval = schedule.breakStart
      ? 'Intervalo das ' + schedule.breakStart + ' às ' + schedule.breakEnd
      : 'Sem intervalo';
    const texts = {
      calendar, hours, interval,
      summary: days + ' · ' + hours,
      holidayInterval: interval + (schedule.closedAtChristmas ? ' · Fechado no Natal' : ''),
      reschedule: schedule.rescheduleHours + ' h de antecedência',
      cancel: schedule.cancelHours + ' h de antecedência',
      late: schedule.lateMinutes + ' min'
    };
    for (const node of document.querySelectorAll('[data-operation]')) {
      node.textContent = texts[node.dataset.operation];
    }
    for (const button of document.querySelectorAll('[data-action="new-booking"][data-date]')) {
      button.disabled = !isOpenDate(button.dataset.date, schedule);
      button.title = button.disabled ? 'Barbearia fechada nesta data' : '';
    }
  }

  window.gurenAgenda = { rules, isOpenDate, getBlocks, renderRules };
})();
