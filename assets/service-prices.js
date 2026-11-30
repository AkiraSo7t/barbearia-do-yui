// Consulta o mesmo catálogo público nos painéis e na landing page.
(() => {
  const list = document.querySelector('[data-service-prices]');
  const status = document.querySelector('[data-service-prices-status]');
  const dialog = document.getElementById('service-price-dialog');
  const open = document.querySelector('[data-open-service-prices]');
  const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const displayName = service => service.id === '0' && service.name === 'Cabelo' ? 'Corte' : service.name;
  const format = cents => Number.isSafeInteger(cents) && cents > 0
    ? currency.format(cents / 100)
    : 'Preço a consultar';
  let pending;

  async function load() {
    if (!list) return;
    list.replaceChildren();
    status.textContent = 'Consultando preços…';
    try {
      const response = await fetch('/api/catalog', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const { services } = await response.json();
      const visible = dialog
        ? ['0', '1', '2', '3'].map(id => services.find(service => service.id === id)).filter(Boolean)
        : services.filter(service => service.active);
      for (const service of visible) {
        const row = document.createElement('li');
        const name = document.createElement('span');
        const price = document.createElement('strong');
        name.textContent = displayName(service);
        price.textContent = service.active ? format(service.cents) : 'Indisponível';
        row.append(name, price);
        list.append(row);
      }
      status.textContent = visible.length ? '' : 'Nenhum serviço disponível.';
    } catch {
      status.textContent = 'Não foi possível consultar os preços. Abra a lista novamente para tentar.';
    }
  }

  function refresh() {
    pending ??= load().finally(() => { pending = undefined; });
    return pending;
  }

  open?.addEventListener('click', () => {
    dialog.showModal();
    void refresh();
  });
  window.addEventListener('focus', () => {
    if (list?.getClientRects().length) void refresh();
  });

  window.gurenServicePrices = { displayName, format, refresh };
})();
