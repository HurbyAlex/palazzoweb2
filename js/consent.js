/* ==========================================================================
   Souhlas s cookies – nezbytné (vždy) a marketingové (Meta Pixel + CAPI).
   Rozhodnutí se ukládá v localStorage (pde_consent) na 12 měsíců.

   Při první návštěvě se zobrazí okno uprostřed obrazovky, které vyžaduje
   volbu (Přijmout vše / Jen nezbytné – obě stejně dostupné, jak požaduje
   zákon). Na stránkách s právními texty a při uplatnění voucheru je jen
   nenápadná lišta, aby nepřekážela. Znovu se otevře odkazem s atributem data-cookie-settings.
   Volba se anonymně započítá do statistik (bez identifikátorů).
   ========================================================================== */
(function () {
  'use strict';

  var KEY = 'pde_consent';
  var VERSION = 1;
  var MAX_AGE = 365 * 864e5;
  var listeners = [];
  var SOFT = /(ochrana-osobnich-udaju|obchodni-podminky|reklamace|uplatneni-voucheru)/.test(location.pathname);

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
    try { if (window.PDE_TRACK) window.PDE_TRACK.event(v.marketing ? 'cyes' : 'cno'); } catch (e) { /* nevadí */ }
    listeners.forEach(function (fn) { fn(v); });
  }
  var state = read();

  window.PDE_CONSENT = {
    marketing: function () { return Boolean(state && state.marketing); },
    decided: function () { return Boolean(state); },
    onChange: function (fn) { listeners.push(fn); },
    open: function () { show(true); },
    set: function (marketing) { write(marketing); hide(); }
  };

  /* ---------- Okno / lišta ---------- */
  var bar, overlay, modal = false, inerted = [], lastFocus = null;

  function build(asModal) {
    modal = asModal;
    bar = document.createElement('div');
    bar.className = 'cookie-bar' + (modal ? ' cookie-bar--modal' : '');
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-labelledby', 'cookie-title');
    if (modal) bar.setAttribute('aria-modal', 'true');
    else bar.setAttribute('aria-live', 'polite');
    var sm = modal ? '' : ' btn--sm';
    bar.innerHTML =
      '<div class="cookie-bar__inner">' +
        '<div class="cookie-bar__text">' +
          (modal ? '<img class="cookie-bar__erb" src="img/erb-zlaty-sm.png" alt="" width="46" height="54">' : '') +
          '<p class="cookie-bar__title" id="cookie-title">' + (modal ? 'Vítejte v Palazzo d’Este' : 'Cookies na našem webu') + '</p>' +
          '<p>Nezbytné cookies potřebujeme, aby fungoval košík a objednávka. ' +
          'S vaším souhlasem použijeme i marketingové cookies Mety (Facebook, Instagram) – díky nim vám můžeme ukazovat nabídky, které vás opravdu zajímají, a víme, které reklamy fungují. ' +
          '<a href="ochrana-osobnich-udaju.html#cookies">Více informací</a></p>' +
          '<div class="cookie-bar__prefs" hidden>' +
            '<label class="cookie-opt"><input type="checkbox" checked disabled> <span><strong>Nezbytné</strong> – košík, objednávka, zabezpečení. Vždy aktivní.</span></label>' +
            '<label class="cookie-opt"><input type="checkbox" data-cookie-marketing> <span><strong>Marketingové</strong> – Meta Pixel a Conversions API (měření a zacílení reklam na Facebooku a Instagramu).</span></label>' +
          '</div>' +
        '</div>' +
        '<div class="cookie-bar__actions">' +
          '<button type="button" class="btn btn--gold' + sm + '" data-cookie-accept>Přijmout vše</button>' +
          '<button type="button" class="btn btn--outline' + sm + '" data-cookie-reject>Jen nezbytné</button>' +
          '<button type="button" class="btn-link" data-cookie-more>Nastavení</button>' +
          '<button type="button" class="btn btn--outline' + sm + '" data-cookie-save hidden>Uložit výběr</button>' +
        '</div>' +
      '</div>';

    if (modal) {
      overlay = document.createElement('div');
      overlay.className = 'cookie-overlay';
      document.body.appendChild(overlay);
    }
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

    // Klávesnice: Escape zavře jen tehdy, když už volba existuje (otevřeno z patičky)
    bar.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state) { e.preventDefault(); hide(); }
    });
  }

  /* Zbytek stránky je při otevřeném okně neaktivní (myš, klávesnice, čtečky) */
  function lockPage(on) {
    if (!modal) return;
    document.documentElement.classList.toggle('cookie-lock', on);
    if (on) {
      inerted = Array.prototype.filter.call(document.body.children, function (el) {
        return el !== bar && el !== overlay && !el.hasAttribute('inert') && el.tagName !== 'SCRIPT';
      });
      inerted.forEach(function (el) { el.setAttribute('inert', ''); });
    } else {
      inerted.forEach(function (el) { el.removeAttribute('inert'); });
      inerted = [];
    }
  }

  function show(withPrefs) {
    if (!bar) build(!SOFT);
    lastFocus = document.activeElement;
    bar.hidden = false;
    if (overlay) overlay.hidden = false;
    lockPage(true);
    requestAnimationFrame(function () {
      bar.classList.add('is-visible');
      if (overlay) overlay.classList.add('is-visible');
    });
    if (withPrefs) bar.querySelector('[data-cookie-more]').click();
    else if (modal) bar.querySelector('[data-cookie-accept]').focus({ preventScroll: true });
  }
  function hide() {
    if (!bar) return;
    bar.classList.remove('is-visible');
    if (overlay) overlay.classList.remove('is-visible');
    lockPage(false);
    setTimeout(function () { bar.hidden = true; if (overlay) overlay.hidden = true; }, 300);
    if (lastFocus && lastFocus.focus && lastFocus !== document.body) { try { lastFocus.focus({ preventScroll: true }); } catch (e) { /* nevadí */ } }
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
