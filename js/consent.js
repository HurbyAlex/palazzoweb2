/* ==========================================================================
   Souhlas s cookies – nezbytné (vždy) a marketingové (Meta Pixel).
   Rozhodnutí se ukládá v localStorage (pde_consent) na 12 měsíců.
   Lištu lze znovu otevřít odkazem s atributem data-cookie-settings.
   ========================================================================== */
(function () {
  'use strict';

  var KEY = 'pde_consent';
  var VERSION = 1;
  var MAX_AGE = 365 * 864e5;
  var listeners = [];

  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!v || v.v !== VERSION || Date.now() - v.ts > MAX_AGE) return null;
      return v;
    } catch (e) { return null; }
  }
  function write(marketing) {
    var v = { v: VERSION, ts: Date.now(), marketing: Boolean(marketing) };
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* soukromý režim */ }
    state = v;
    listeners.forEach(function (fn) { fn(v); });
  }
  var state = read();

  window.PDE_CONSENT = {
    marketing: function () { return Boolean(state && state.marketing); },
    decided: function () { return Boolean(state); },
    onChange: function (fn) { listeners.push(fn); },
    open: function () { show(true); }
  };

  /* ---------- Lišta ---------- */
  var bar;
  function build() {
    bar = document.createElement('div');
    bar.className = 'cookie-bar';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-live', 'polite');
    bar.setAttribute('aria-label', 'Nastavení cookies');
    bar.innerHTML =
      '<div class="cookie-bar__inner">' +
        '<div class="cookie-bar__text">' +
          '<p class="cookie-bar__title">Cookies na našem webu</p>' +
          '<p>Nezbytné cookies a úložiště prohlížeče potřebujeme, aby fungoval košík a objednávka. ' +
          'S vaším souhlasem použijeme i marketingové cookies (Meta Pixel), abychom mohli měřit a zlepšovat naše reklamy na Facebooku a Instagramu. ' +
          '<a href="ochrana-osobnich-udaju.html#cookies">Více informací</a></p>' +
          '<div class="cookie-bar__prefs" hidden>' +
            '<label class="cookie-opt"><input type="checkbox" checked disabled> <span><strong>Nezbytné</strong> – košík, objednávka, zabezpečení. Vždy aktivní.</span></label>' +
            '<label class="cookie-opt"><input type="checkbox" data-cookie-marketing> <span><strong>Marketingové</strong> – Meta Pixel a Conversions API (měření reklam na Facebooku a Instagramu).</span></label>' +
          '</div>' +
        '</div>' +
        '<div class="cookie-bar__actions">' +
          '<button type="button" class="btn btn--gold btn--sm" data-cookie-accept>Přijmout vše</button>' +
          '<button type="button" class="btn btn--outline btn--sm" data-cookie-reject>Jen nezbytné</button>' +
          '<button type="button" class="btn-link" data-cookie-more>Nastavení</button>' +
          '<button type="button" class="btn btn--outline btn--sm" data-cookie-save hidden>Uložit výběr</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(bar);

    var prefs = bar.querySelector('.cookie-bar__prefs');
    var more = bar.querySelector('[data-cookie-more]');
    var save = bar.querySelector('[data-cookie-save]');
    var mk = bar.querySelector('[data-cookie-marketing]');

    bar.querySelector('[data-cookie-accept]').addEventListener('click', function () { write(true); hide(); });
    bar.querySelector('[data-cookie-reject]').addEventListener('click', function () { write(false); hide(); });
    more.addEventListener('click', function () {
      prefs.hidden = false;
      more.hidden = true;
      save.hidden = false;
      mk.checked = Boolean(state && state.marketing);
      mk.focus();
    });
    save.addEventListener('click', function () { write(mk.checked); hide(); });
  }

  function show(withPrefs) {
    if (!bar) build();
    bar.hidden = false;
    requestAnimationFrame(function () { bar.classList.add('is-visible'); });
    if (withPrefs) bar.querySelector('[data-cookie-more]').click();
  }
  function hide() {
    if (!bar) return;
    bar.classList.remove('is-visible');
    setTimeout(function () { bar.hidden = true; }, 300);
  }

  document.addEventListener('click', function (e) {
    var link = e.target.closest('[data-cookie-settings]');
    if (!link) return;
    e.preventDefault();
    show(true);
  });

  if (!state) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { show(false); });
    else show(false);
  }
})();
