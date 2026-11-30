// Carrega o painel do cliente e conecta os formulários à agenda, aos planos e aos avisos.
(async () => {
  const api = window.gurenApi;
  const initial = await api.load();
  api.renderTerms(initial, resumeBooking);
  const views = [...document.querySelectorAll('.view')];
  const navButtons = [...document.querySelectorAll('.nav-item, .top-tab')];
  navButtons
    .filter(button => button.classList.contains('nav-item'))
    .forEach(button => {
      button.title = button.textContent.trim();
      button.setAttribute('aria-label', button.textContent.trim());
    });
  const sidebar = document.querySelector('.sidebar');
  const menuButton = document.querySelector('.mobile-menu');
  const dialog = document.getElementById('booking-dialog');
  const bookingForm = document.getElementById('booking-form');
  const { rules, isOpenDate, getBlocks } = window.gurenAgenda;
  const catalog = window.gurenPreviewCatalog;
  const serviceOptions = document.getElementById('booking-service-options');
  const serviceSummary = document.getElementById('booking-service-summary');
  const bookingTotal = document.getElementById('booking-total');
  const bookingTotalValue = bookingTotal.querySelector('strong');
  const bookingTotalLabel = bookingTotal.querySelector('span');
  const bookingCoverageNote = document.getElementById('booking-coverage-note');
  let quoteVersion = 0;
  let bookingQuote;
  const serviceChoices = serviceOptions.closest('fieldset');
  let catalogSignature;
  const selectedServiceIds = () =>
    [...serviceOptions.querySelectorAll('input:checked')].map(input => input.value);

  function renderBookingServices(selected = selectedServiceIds()) {
    const services = catalog.getServices().filter(item => item.active);
    catalogSignature = JSON.stringify(services.map(({ id, name }) => [id, name]));
    const checked = new Set(selected);
    const options = services.map(service => {
      const label = document.createElement('label');
      label.className = 'booking-service-option';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.name = 'serviceIds';
      checkbox.value = service.id;
      checkbox.checked = checked.has(service.id);
      const copy = document.createElement('span');
      copy.textContent = window.gurenServicePrices.displayName(service);
      const coverage = document.createElement('small');
      coverage.className = 'booking-service-coverage';
      coverage.hidden = true;
      copy.append(coverage);
      label.append(checkbox, copy);
      return label;
    });
    serviceOptions.replaceChildren(...options);
    if (!options.length) {
      const message = document.createElement('p');
      message.textContent = 'Nenhum serviço disponível no momento.';
      serviceOptions.append(message);
    }
  }

  const timeSelect = bookingForm.elements.time;
  let displayedTimes;
  // Disponibilidade: desativa horários bloqueados pela equipe.
  const refreshBookingTimes = () => {
    const date = bookingForm.elements.date.value;
    const times = rules().times;
    if (times.join() !== displayedTimes) {
      const previous = timeSelect.value;
      timeSelect.options.length = 1;
      for (const time of times) timeSelect.add(new Option(time, time));
      timeSelect.value = times.includes(previous) ? previous : '';
      displayedTimes = times.join();
    }
    const blocked = new Set(
      getBlocks()
        .filter(item => item.date === date)
        .map(item => item.time)
    );
    for (const option of timeSelect.options) option.disabled = blocked.has(option.value);
    if (blocked.has(timeSelect.value)) timeSelect.value = '';
  };
  bookingForm.elements.date.addEventListener('change', () => {
    refreshBookingTimes();
    updateBookingSelection();
  });
  window.addEventListener('storage', refreshBookingTimes);
  const bookingList = document.getElementById('booking-list');
  const overviewNext = document.getElementById('overview-next');
  const toast = document.getElementById('toast');
  const feedback = document.getElementById('dialog-feedback');
  const appointments = initial.bookings;
  let editingId = null;
  let bookingDraft;
  let toastTimer;
  const priceFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const termsNote = document.getElementById('booking-terms-note');
  const planGrid = document.querySelector('#view-planos .plan-grid');
  planGrid.replaceChildren();
  for (const plan of initial.plans) {
    const card = document.createElement('article');
    card.className = 'plan-card' + (plan.id === 'intermediario' ? ' featured' : '');
    const title = document.createElement('h2');
    title.textContent = plan.name;
    const price = document.createElement('div');
    price.className = 'price';
    price.textContent = priceFormat.format(plan.cents / 100) + ' / mês';
    const benefits = document.createElement('p');
    benefits.textContent = plan.benefits;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'button button-outline';
    button.dataset.action = 'plan-info';
    button.dataset.planId = plan.id;
    button.textContent = 'Quero este plano';
    card.append(title, price, benefits, button);
    planGrid.append(card);
  }
  function pendingTerms(ids, data = api.data) {
    return data.services
      .filter(service => service.requiresTerm && ids.includes(service.id))
      .map(service => data.terms.find(term => term.serviceId === service.id))
      .filter(term => !term || !data.acceptances.some(
        item => item.termId === term.id && item.version === term.version
      ));
  }

  function showBookingTotal(item) {
    const priced = item.services?.some(service => Object.hasOwn(service, 'covered'));
    bookingTotal.toggleAttribute('data-addon-total', Boolean(priced));
    const hasIncluded = item.services?.some(service => service.covered);
    bookingTotalLabel.textContent = hasIncluded || item.weeklyLimitReached || document.body.hasAttribute('data-has-active-plan')
      ? 'Total de adicionais'
      : 'Total avulso';
    bookingTotal.hidden = !Object.hasOwn(item, 'totalCents') || (priced && item.totalCents === 0);
    bookingTotalValue.textContent = window.gurenServicePrices.format(item.totalCents);
    bookingCoverageNote.hidden = !item.weeklyLimitReached;
  }

  async function updateBookingSelection() {
    const ids = selectedServiceIds();
    termsNote.hidden = Boolean(editingId) || !pendingTerms(ids).length;
    if (editingId) return;

    const version = ++quoteVersion;
    bookingQuote = undefined;
    for (const node of serviceOptions.querySelectorAll('small')) node.hidden = true;
    bookingTotal.hidden = !ids.length;
    bookingTotal.setAttribute('data-addon-total', '');
    bookingTotalLabel.textContent = '';
    bookingTotalValue.textContent = 'Calculando valor…';
    bookingCoverageNote.hidden = true;
    if (!ids.length) return;

    try {
      const date = bookingForm.elements.date.value;
      const quote = await api.request('/bookings/quote', 'POST', { serviceIds: ids, date });
      if (version !== quoteVersion || !dialog.open || editingId) return;
      bookingQuote = quote;
      for (const input of serviceOptions.querySelectorAll('input:checked')) {
        const service = quote.services.find(item => item.id === input.value);
        const label = input.closest('label').querySelector('small');
        label.textContent = service.covered
          ? 'Incluído no plano'
          : (document.body.hasAttribute('data-has-active-plan') ? 'Adicional · ' : 'Avulso · ') +
            window.gurenServicePrices.format(service.cents);
        label.hidden = false;
      }
      showBookingTotal(quote);
    } catch (error) {
      if (version === quoteVersion) bookingTotalValue.textContent = error.message;
    }
  }

  function openBookingTerms() {
    const serviceIds = selectedServiceIds();
    const pending = pendingTerms(serviceIds);
    if (!pending.length) return;
    if (pending.some(term => !term)) {
      feedback.textContent = 'O termo de pigmentação está indisponível.';
      return;
    }
    bookingDraft = {
      serviceIds,
      date: bookingForm.elements.date.value,
      time: bookingForm.elements.time.value
    };
    dialog.close();
    showView('termos');
    notify('Aceite o termo de pigmentação para voltar ao agendamento.');
    const button = document.querySelector('[data-api-terms] button:not(:disabled)');
    button?.focus();
  }

  function resumeBooking(data) {
    if (!bookingDraft || pendingTerms(bookingDraft.serviceIds, data).length) return;
    const draft = bookingDraft;
    showView('agendamentos');
    openBooking(null, draft.date);
    renderBookingServices(draft.serviceIds);
    bookingForm.elements.time.value = draft.time;
    refreshBookingTimes();
    updateBookingSelection();
    feedback.textContent = 'Termo aceito. Confira os dados e confirme seu agendamento.';
  }
  serviceOptions.addEventListener('change', () => {
    feedback.textContent = '';
    updateBookingSelection();
  });
  for (const button of document.querySelectorAll('[data-service]')) {
    if (!catalog.getServices().some(item => item.active && item.name === button.dataset.service)) {
      button.disabled = true;
      button.title = 'Serviço indisponível no catálogo.';
    }
  }
  const notify = message => {
    toast.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 4200);
  };
  const showView = name => {
    if (name !== 'termos') bookingDraft = null;
    views.forEach(view => view.classList.toggle('is-visible', view.id === `view-${name}`));
    navButtons.forEach(button => {
      const active = button.dataset.view === name;
      button.classList.toggle('is-active', active);
      if (active) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    sidebar.classList.remove('is-open');
    menuButton.setAttribute('aria-expanded', 'false');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'agendamentos') void window.gurenServicePrices.refresh();
    if (name === 'termos') api.renderTerms(api.data, resumeBooking);
    if (name === 'pagamentos') void checkout.refreshHistory();
    history.replaceState(null, '', `#${name}`);
  };
  const checkout = window.setupGurenCheckout(api, initial, () => showView('pagamentos'));
  document.addEventListener('click', event => {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton) showView(viewButton.dataset.view);
    const actionButton = event.target.closest('[data-action]');
    const action = actionButton?.dataset.action;
    if (action === 'new-booking')
      openBooking(null, actionButton.dataset.date, actionButton.dataset.service);
    if (action === 'plan-info') {
      const plan = initial.plans.find(item => item.id === actionButton.dataset.planId);
      if (plan) void checkout.open(plan);
    }
  });
  document.getElementById('view-pigmentation-term').addEventListener('click', openBookingTerms);
  menuButton.addEventListener('click', () => {
    const open = sidebar.classList.toggle('is-open');
    menuButton.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      sidebar.classList.remove('is-open');
      menuButton.setAttribute('aria-expanded', 'false');
    }
  });
  const localDate = date =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const now = new Date();
  bookingForm.elements.date.min = localDate(now);
  const monthLabel = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(
    now
  );
  document.getElementById('dashboard-month').textContent =
    monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);
  const calendarWeek = document.getElementById('dashboard-week');
  for (let offset = 0; offset < 7; offset++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'calendar-day' + (offset === 0 ? ' is-today' : '');
    button.dataset.action = 'new-booking';
    button.dataset.date = localDate(day);
    button.setAttribute('aria-label', 'Agendar em ' + day.toLocaleDateString('pt-BR'));
    if (!isOpenDate(button.dataset.date)) {
      button.disabled = true;
      button.title = 'Barbearia fechada nesta data';
    }
    const weekday = document.createElement('span');
    weekday.textContent = day.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
    const number = document.createElement('strong');
    number.textContent = String(day.getDate());
    button.append(weekday, number);
    calendarWeek.append(button);
  }
  const openBooking = (appointment, date, service) => {
    editingId = appointment?.id ?? null;
    quoteVersion++;
    bookingQuote = undefined;
    feedback.textContent = '';
    bookingForm.reset();
    serviceChoices.hidden = Boolean(appointment);
    serviceSummary.hidden = !appointment;
    serviceSummary.textContent = appointment ? 'Serviços: ' + appointment.service : '';
    if (!appointment) {
      const preferred = catalog.getServices().find(item => item.active && item.name === service);
      renderBookingServices(preferred ? [preferred.id] : []);
    }
    checkout.showPlan(api.data.me);
    bookingForm.elements.date.min = localDate(new Date());
    if (date) bookingForm.elements.date.value = date;
    document.getElementById('dialog-title').innerHTML = appointment
      ? 'REMARCAR<br>HORÁRIO<span class="accent">.</span>'
      : 'AGENDAR<br>HORÁRIO<span class="accent">.</span>';
    if (appointment) {
      showBookingTotal(appointment);
      bookingForm.elements.date.value = appointment.date;
    }
    refreshBookingTimes();
    if (appointment && [...timeSelect.options].some(option => option.value === appointment.time && !option.disabled)) {
      timeSelect.value = appointment.time;
    }
    dialog.showModal();
    updateBookingSelection();
    void refresh().catch(() => {});
  };
  document.getElementById('close-dialog').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  const appointmentDate = item => new Date(`${item.date}T${item.time}:00`);
  const formatDate = value =>
    new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  const formatSlot = (date, time) => formatDate(date) + ' às ' + time;
  const { renderReschedulingNotices, reschedulingFor } = iniciarAvisosDeRemarcacao(
    initial.me.id,
    appointments,
    showView,
    formatSlot
  );

  // Atualiza a agenda e os cartões a partir dos dados da conta.
  const render = () => {
    renderReschedulingNotices();
    bookingList.replaceChildren();
    const sorted = [...appointments].sort((a, b) => appointmentDate(a) - appointmentDate(b));
    const active = sorted.filter(item => item.reserved && appointmentDate(item) > gurenClock.now());
    document.getElementById('dashboard-booking-count').textContent = String(active.length);
    overviewNext.textContent = active.length
      ? `${formatDate(active[0].date)} · ${active[0].time}`
      : 'Nenhum agendamento';
    if (!sorted.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const title = document.createElement('h2');
      title.textContent = 'SUA AGENDA ESTÁ LIVRE.';
      const copy = document.createElement('p');
      copy.textContent = 'Escolha um serviço e agende seu horário.';
      empty.append(title, copy);
      bookingList.append(empty);
      return;
    }
    sorted.forEach(item => {
      const card = document.createElement('article');
      card.className = 'booking-item';
      card.id = 'booking-' + item.id;
      card.tabIndex = -1;
      const date = document.createElement('div');
      date.className = 'booking-date';
      date.textContent = item.time;
      const dateSmall = document.createElement('small');
      dateSmall.textContent = formatDate(item.date);
      date.append(dateSmall);
      const detail = document.createElement('div');
      detail.className = 'booking-detail';
      const service = document.createElement('strong');
      service.textContent = item.service;
      const description = document.createElement('span');
      description.textContent =
        item.status === 'Remarcado' ? 'Horário remarcado' : (item.status ?? 'Agendado');
      description.classList.toggle('rescheduling-label', item.status === 'Remarcado');
      detail.append(service, description);
      if (Object.hasOwn(item, 'totalCents') && item.totalCents !== 0) {
        const total = document.createElement('span');
        total.dataset.avulsoTotal = '';
        if (item.services?.some(service => Object.hasOwn(service, 'covered'))) total.dataset.addonTotal = '';
        const label = item.services?.some(service => service.covered) ? 'Adicionais' : 'Avulso';
        total.textContent = label + ' · ' + window.gurenServicePrices.format(item.totalCents);
        detail.append(total);
      }
      const latestChange = reschedulingFor(item).at(-1);
      if (item.status === 'Remarcado' && latestChange?.previousDate) {
        const previous = document.createElement('span');
        previous.textContent =
          'Antes: ' + formatSlot(latestChange.previousDate, latestChange.previousTime);
        detail.append(previous);
      }
      const actions = document.createElement('div');
      actions.className = 'booking-actions';
      const move = document.createElement('button');
      move.type = 'button';
      move.textContent = 'Remarcar';
      move.addEventListener('click', () => {
        if (appointmentDate(item) - gurenClock.now() < rules().rescheduleHours * 60 * 60 * 1000)
          return notify('A remarcação exige antecedência de ' + rules().rescheduleHours + ' h.');
        openBooking(item);
      });
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancelar';
      cancel.addEventListener('click', async () => {
        if (appointmentDate(item) - gurenClock.now() < rules().cancelHours * 60 * 60 * 1000)
          return notify('O cancelamento exige antecedência de ' + rules().cancelHours + ' h.');
        try {
          await api.request('/bookings/' + item.id + '/status', 'POST', { status: 'Cancelado' });
          await refresh();
          notify('Horário cancelado.');
        } catch (error) {
          notify(error.message);
        }
      });
      if (item.reserved && appointmentDate(item) > gurenClock.now()) actions.append(move, cancel);
      card.append(date, detail, actions);
      bookingList.append(card);
    });
  };
  bookingForm.addEventListener('submit', async event => {
    event.preventDefault();
    const serviceIds = selectedServiceIds();
    const date = bookingForm.elements.date.value;
    const time = bookingForm.elements.time.value;
    if (!editingId && !serviceIds.length) {
      feedback.textContent = 'Selecione pelo menos um serviço.';
      serviceOptions.querySelector('input')?.focus();
      return;
    }
    if (!editingId && pendingTerms(serviceIds).length) {
      openBookingTerms();
      return;
    }
    if (!date || !time) return (feedback.textContent = 'Preencha data e horário.');
    const selected = new Date(`${date}T${time}:00`);
    if (Number.isNaN(selected.getTime()) || selected <= new Date())
      return (feedback.textContent = 'Escolha um horário futuro.');
    if (!isOpenDate(date) || !rules().times.includes(time))
      return (feedback.textContent = 'Escolha um dia e horário dentro do expediente da barbearia.');
    if (getBlocks().some(item => item.date === date && item.time === time))
      return (feedback.textContent = 'Este horário está indisponível.');
    if (
      appointments.some(
        item =>
          item.status !== 'Cancelado' &&
          item.date === date &&
          item.time === time &&
          item.id !== editingId
      )
    )
      return (feedback.textContent = 'Este horário já foi adicionado nesta prévia.');
    if (!editingId && !bookingQuote) {
      feedback.textContent = 'Aguarde o cálculo do valor e tente novamente.';
      updateBookingSelection();
      return;
    }
    const button = bookingForm.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api.request(
        editingId ? '/bookings/' + editingId : '/bookings',
        editingId ? 'PATCH' : 'POST',
        editingId ? { date, time } : { serviceIds, date, time, expectedTotalCents: bookingQuote.totalCents }
      );
      dialog.close();
      await refresh();
      showView('agendamentos');
      notify(editingId ? 'Horário remarcado.' : 'Agendamento confirmado.');
    } catch (error) {
      feedback.textContent = error.message;
      if (!editingId) updateBookingSelection();
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById('profile-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const name = form.elements.name.value.trim();
    const phone = form.elements.phone.value.replace(/\D/g, '');
    if (name.split(/\s+/).length < 2 || !/^\d{8,11}$/.test(phone)) {
      document.getElementById('profile-feedback').textContent =
        'Informe nome completo e telefone com 8 a 11 números.';
      return;
    }
    const whatsapp = form.elements.whatsapp.value.replace(/\D/g, '');
    if (whatsapp && !/^\d{8,9}$/.test(whatsapp)) {
      document.getElementById('profile-feedback').textContent =
        'Informe um WhatsApp sem DDD, com 8 ou 9 números.';
      return;
    }
    try {
      await api.request('/profile', 'PATCH', { name, phone, whatsapp });
      document.getElementById('profile-feedback').textContent = 'Dados salvos.';
    } catch (error) {
      document.getElementById('profile-feedback').textContent = error.message;
    }
  });
  const profile = document.getElementById('profile-form');
  for (const name of ['name', 'phone', 'whatsapp', 'cpf'])
    profile.elements[name].value = initial.me[name] || '';
  async function refresh() {
    const previousTerms = api.data.terms;
    const data = await api.load();
    if (location.hash === '#termos' && JSON.stringify(previousTerms) !== JSON.stringify(data.terms)) {
      api.renderTerms(data, resumeBooking);
    }
    checkout.showPlan(data.me);
    if (dialog.open && !editingId) {
      const active = data.services.filter(item => item.active);
      const signature = JSON.stringify(active.map(({ id, name }) => [id, name]));
      if (signature !== catalogSignature) renderBookingServices();
      updateBookingSelection();
    }
    if (JSON.stringify(appointments) === JSON.stringify(data.bookings)) {
      refreshBookingTimes();
      return;
    }
    appointments.splice(0, appointments.length, ...data.bookings);
    render();
    refreshBookingTimes();
  }
  window.addEventListener('focus', () => refresh().catch(error => notify(error.message)));
  setInterval(() => {
    if (!document.hidden) refresh().catch(() => {});
  }, 15000);
  window.addEventListener('guren-clock-change', render);
  const url = new URL(location.href);
  const requestedPlan = url.searchParams.get('plano');
  if (requestedPlan) {
    url.searchParams.delete('plano');
    history.replaceState(null, '', url);
  }
  const section = location.hash.slice(1);
  const initialView = requestedPlan ? 'planos' : section === 'precos' ? 'agendamentos' : section;
  showView(views.some(view => view.id === `view-${initialView}`) ? initialView : 'inicio');
  render();
  if (requestedPlan) {
    const plan = initial.plans.find(item => item.id === requestedPlan);
    if (plan) void checkout.open(plan);
    else notify('Este plano não está disponível. Escolha uma das opções atuais.');
  }
})().catch(error => window.gurenApi.showError(error));
