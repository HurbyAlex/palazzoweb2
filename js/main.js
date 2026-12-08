/* Palazzo d'Este – Vánoční vouchery 2026: menu a hlavička */
(() => {
  'use strict';

  const header = document.querySelector('.header');
  const nav = document.getElementById('nav');
  const toggle = document.querySelector('.nav-toggle');

  if (nav && toggle) {
    const setMenu = (open) => {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Zavřít menu' : 'Otevřít menu');
    };
    toggle.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
    nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  }

  // Logo a odkazy „nahoru“ – plynule na začátek stránky (hlavička je připevněná, kotva by nefungovala)
  document.querySelectorAll('a[href="#top"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
      try { history.replaceState(null, '', location.pathname + location.search); } catch (err) { /* nevadí */ }
    });
  });

  // Rozbalení celého obsahu balíčku v kartách
  document.querySelectorAll('[data-more]').forEach((btn) => {
    const list = document.getElementById(btn.getAttribute('data-more'));
    if (!list) return;
    btn.addEventListener('click', () => {
      const open = !list.classList.contains('is-open');
      list.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = btn.getAttribute(open ? 'data-label-less' : 'data-label-more');
    });
  });

  if (header) {
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }
})();
