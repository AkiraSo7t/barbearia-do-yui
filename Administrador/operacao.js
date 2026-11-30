(() => {
  const rules = document.getElementById('operation-editor');
  const term = document.getElementById('term-editor');
  let termVersion;

  function show(view, data) {
    if (view === 'configuracoes' && data.operation) {
      for (const input of rules.querySelectorAll('input')) {
        if (input.name === 'days') input.checked = data.operation.days.includes(Number(input.value));
        else if (input.type === 'checkbox') input.checked = data.operation[input.name];
        else input.value = data.operation[input.name];
      }
    }
    if (view === 'termos') {
      const current = data.terms.find(item => item.serviceId === '3');
      termVersion = current?.version ?? null;
      document.getElementById('term-version').textContent = current
        ? 'Versão publicada · ' + current.version
        : 'Nenhuma versão publicada.';
      term.elements.title.value = current?.title ?? '';
      term.elements.content.value = current?.content ?? '';
    }
  }

  function bind(form, path, method, payload, view, success) {
    const feedback = document.getElementById(form.id + '-feedback');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      feedback.textContent = '';
      try {
        await gurenApi.request(path, method, payload(new FormData(form)));
        const data = await gurenApi.load();
        show(view, data);
        feedback.textContent = success;
      } catch (error) {
        feedback.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  bind(rules, '/operation', 'PATCH', data => ({
    days: data.getAll('days').map(Number),
    opens: data.get('opens'),
    closes: data.get('closes'),
    breakStart: data.get('breakStart'),
    breakEnd: data.get('breakEnd'),
    closedAtChristmas: data.has('closedAtChristmas'),
    rescheduleHours: Number(data.get('rescheduleHours')),
    cancelHours: Number(data.get('cancelHours')),
    lateMinutes: Number(data.get('lateMinutes')),
    absenceLimit: Number(data.get('absenceLimit'))
  }), 'configuracoes', 'Regras salvas.');
  bind(term, '/terms/pigmentation/publish', 'POST', data => ({
    title: data.get('title'), content: data.get('content'), version: termVersion
  }), 'termos', 'Termo publicado.');
  window.gurenOperationEditor = { show };
})();
