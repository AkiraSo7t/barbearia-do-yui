(() => {
  const screen = document.querySelector('.guren-intro');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!screen || reducedMotion) return;

  const meter = screen.querySelector('.intro-meter');
  const percent = screen.querySelector('.intro-percent');
  const page = document.querySelectorAll('body > header, body > main');
  const start = performance.now();
  let heroReady = Boolean(document.querySelector('.hero-scroll-active'));
  let frame;
  let closing = false;

  function onHeroReady() { heroReady = true; }

  function showProgress(value) {
    meter.style.setProperty('--intro-fill', value + '%');
    meter.setAttribute('aria-valuenow', value);
    percent.textContent = value + '%';
  }

  function close() {
    if (closing) return;
    closing = true;
    cancelAnimationFrame(frame);
    removeEventListener('hero-ready', onHeroReady);
    screen.classList.add('is-leaving');
    setTimeout(() => {
      screen.remove();
      document.documentElement.classList.remove('is-intro-open');
      page.forEach(element => { element.inert = false; });
    }, 520);
  }

  function animate(now) {
    const elapsed = now - start;
    // O contador acompanha a abertura e espera a primeira imagem da Hero.
    if ((heroReady && elapsed >= 1500) || elapsed >= 3200) {
      showProgress(100);
      setTimeout(close, 140);
      return;
    }
    showProgress(Math.min(94, Math.round(100 * (1 - Math.exp(-elapsed / 700)))));
    frame = requestAnimationFrame(animate);
  }

  addEventListener('hero-ready', onHeroReady, { once: true });
  page.forEach(element => { element.inert = true; });
  document.documentElement.classList.add('is-intro-open');
  screen.hidden = false;
  frame = requestAnimationFrame(animate);
})();
