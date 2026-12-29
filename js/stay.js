/* ==========================================================================
   Uplatnění voucheru: kód → termín → kontakt (server: api/stay.js)
   Kód jde předvyplnit odkazem uplatneni-voucheru.html#kod=PDE-XXXX-XXXX
   (za křížkem, takže se nedostane do statistik ani do logů serveru).
   ========================================================================== */
(function () {
  'use strict';

  var R = window.PDE_STAY_RULES;
  var CATALOG = (window.PDE_CATALOG || {}).vouchers || {};
  var $ = function (s) { return document.querySelector(s); };
  var show = function (el, on) { el.hidden = !on; };
  var voucher = null, cal = null, month = '', picked = '';

  function api(body) {
    return fetch('/api/stay', body ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { credentials: 'same-origin' })
      .then(function (r) { return r.json(); });
  }
  function status(el, text) { el.textContent = text || ''; el.className = 'form__status' + (text ? ' is-error' : ''); }
  function capital(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  var OFFLINE = 'Spojení se nepovedlo. Zkuste to prosím znovu, nebo nám zavolejte na +420 777 268 888.';

  /* ---------- Start ---------- */
  window.PDE_STAY_READY = true;                  // pojistka v uplatneni-voucheru.html pozná, že se skript načetl
  var wait = function (ms) { return new Promise(function (done) { setTimeout(done, ms); }); };
  api().catch(function () { return wait(900).then(function () { return api(); }); }).catch(function () { return wait(2500).then(function () { return api(); }); }).then(function (r) {
    if (!r.ok) throw new Error('db');
    if (!r.open && !r.preview) {
      if (r.openFrom) $('[data-stay-closed-title]').textContent = 'Online rezervace spustíme ' + R.format(r.openFrom);
      show($('[data-stay-closed]'), true);
      return;
    }
    if (r.preview) preview(r);
    show($('[data-stay-app]'), true);
    var m = /kod=([^&]+)/.exec(location.hash);
    if (m) { $('#s-code').value = decodeURIComponent(m[1]); $('#stay-code').requestSubmit(); }
  }).catch(function () {
    $('[data-stay-closed-title]').textContent = 'Termín teď domluvíme po telefonu';
    show($('[data-stay-closed]'), true);
  });

  function preview(r) {
    $('[data-stay-preview-title]').textContent = r.open ? 'Jste v administraci. Rezervace jsou pro zákazníky spuštěné.' : 'Náhled pro administraci. ' + (r.openFrom ? 'Do ' + R.format(r.openFrom) + ' zákazníci' : 'Zákazníci zatím') + ' vidí jen telefon a e-mail.';
    var box = $('[data-stay-test]');
    Object.keys(r.testCodes || {}).forEach(function (code) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn--outline btn--sm';
      b.textContent = (CATALOG[r.testCodes[code]] || {}).name.replace(/ – 1 noc$/, '');
      b.addEventListener('click', function () { reset(); $('#s-code').value = code; $('#stay-code').requestSubmit(); });
      box.appendChild(b);
    });
    show($('[data-stay-preview]'), true);
  }

  /* ---------- 1. Kód voucheru ---------- */
  $('#stay-code').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('[data-code-status]'), btn = $('[data-code-submit]'), code = $('#s-code').value.trim();
    if (!code) { status(st, 'Napište kód voucheru.'); $('#s-code').focus(); return; }
    status(st, '');
    btn.disabled = true;
    btn.textContent = 'Ověřuji…';
    api({ step: 'check', code: code }).then(function (r) {
      if (!r.ok) { status(st, problem(r)); return; }
      $('#s-code').blur();                       // na mobilu schovat klávesnici, ať je vidět kalendář
      voucher = r.voucher;
      cal = r.calendar;
      picked = '';
      openVoucher();
    }).catch(function () { status(st, OFFLINE); }).then(function () { btn.disabled = false; btn.textContent = 'Ověřit voucher'; });
  });

  function problem(r) {
    if (r.state !== 'booked') return r.error || OFFLINE;
    var when = r.date ? ' na ' + R.format(r.date) : '';
    var how = r.status === 'confirmed' ? 'Tento voucher už má potvrzený termín' + when + '.' : r.status === 'done' ? 'Tento voucher už byl uplatněn' + when + '.' : 'Na tento voucher už máme žádost o termín' + when + ', čeká na potvrzení hotelem.';
    return how + (r.status === 'done' ? '' : ' Změnu s vámi domluvíme na +420 777 268 888 nebo rezervace@palazzo-d-este.cz.');
  }

  var isValue = function () { return voucher.id === 'hodnotovy'; };

  function openVoucher() {
    var name = voucher.name.replace(/\s+–\s+1 noc$/, '');
    $('[data-voucher-name]').textContent = name;
    $('[data-voucher-short]').textContent = voucher.short || '';
    $('[data-voucher-code]').textContent = voucher.code;
    show($('[data-code-entry]'), false);
    show($('[data-code-done]'), true);
    $('[data-date-title]').textContent = isValue() ? 'Den návštěvy' : 'Den příjezdu';
    $('[data-sum-in-label]').textContent = isValue() ? 'Den návštěvy' : 'Příjezd';
    show($('[data-sum-out-row]'), !isValue());
    $('[data-sum-voucher]').textContent = name;
    var inc = isValue() ? [] : (CATALOG[voucher.id] || {}).includes || [];
    $('[data-sum-includes]').replaceChildren.apply($('[data-sum-includes]'), inc.map(function (t) { var li = document.createElement('li'); li.textContent = t; return li; }));
    show($('[data-sum-includes-wrap]'), inc.length > 0);
    show($('[data-stay-summary]'), true);
    $('[data-note-label]').textContent = isValue() ? 'Na co chcete voucher využít?' : 'Poznámka';
    show($('[data-note-optional]'), !isValue());
    $('#s-note').required = isValue();
    $('#s-note').placeholder = isValue() ? 'Např. večeře, wellness nebo ubytování' : 'Např. náhradní termín nebo čas příjezdu';
    buildMonths();
    pick('');
    show($('[data-step-date]'), true);
    show($('[data-step-contact]'), true);
    bar();
    $('[data-step-date]').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function reset() {
    voucher = null; cal = null; picked = '';
    $('#s-code').value = '';
    status($('[data-code-status]'), '');
    status($('[data-form-status]'), '');
    $('#stay-form').classList.remove('was-validated');
    show($('[data-code-entry]'), true);
    show($('[data-code-done]'), false);
    show($('[data-step-date]'), false);
    show($('[data-step-contact]'), false);
    show($('[data-stay-summary]'), false);
    show($('[data-stay-done]'), false);
    show($('[data-stay-app]'), true);
    show($('[data-stay-head]'), true);
    bar();
    progress(1);
  }
  $('[data-code-change]').addEventListener('click', function () { reset(); $('#s-code').focus(); });

  function progress(n) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-stay-progress] li'), function (li, i) {
      li.className = i + 1 < n ? 'is-done' : i + 1 === n ? 'is-current' : '';
    });
  }

  /* ---------- 2. Termín ---------- */
  var REASON = {
    vanoce: 'O Vánocích voucher uplatnit nelze.',
    zavreno: 'V tento den je hotel pro pobyty na voucher uzavřený.',
    plno: 'V tento den už máme plno.'
  };
  function why(day) {
    var p = cal.off[day];
    return p === 'svatek' ? capital(R.holiday(day)) + ' – během státních svátků voucher uplatnit nelze.' : REASON[p] || '';
  }
  function months() {
    var out = [], y = Number(cal.from.slice(0, 4)), m = Number(cal.from.slice(5, 7)), end = cal.to.slice(0, 7);
    for (;;) {
      var k = y + '-' + (m < 10 ? '0' : '') + m;
      if (k > end) return out;
      out.push(k);
      if (++m > 12) { m = 1; y++; }
    }
  }
  function buildMonths() {
    var sel = $('[data-cal-month]');
    sel.innerHTML = '';
    months().forEach(function (k) { sel.appendChild(new Option(capital(R.MONTHS[Number(k.slice(5)) - 1]) + ' ' + k.slice(0, 4), k)); });
    month = cal.from.slice(0, 7);
    // první měsíc, kde je ještě volno
    months().some(function (k) {
      for (var d = k === month ? cal.from : k + '-01'; d.slice(0, 7) === k && d <= cal.to; d = R.addDays(d, 1)) if (!cal.off[d]) { month = k; return true; }
      return false;
    });
    drawMonth();
  }
  function drawMonth() {
    var grid = $('[data-cal-grid]'), list = months(), i = list.indexOf(month);
    $('[data-cal-month]').value = month;
    $('[data-cal-prev]').disabled = i <= 0;
    $('[data-cal-next]').disabled = i >= list.length - 1;
    grid.innerHTML = '';
    var first = new Date(month + '-01T00:00:00Z').getUTCDay();
    for (var n = (first + 6) % 7; n > 0; n--) grid.appendChild(document.createElement('span'));
    for (var d = month + '-01'; d.slice(0, 7) === month; d = R.addDays(d, 1)) {
      var b = document.createElement('button');
      var out = d < cal.from || d > cal.to;
      var off = out || cal.off[d];
      b.type = 'button';
      b.textContent = Number(d.slice(8));
      var w = R.weekday(d, true);
      b.className = 'cal__day' + (w === 'so' || w === 'ne' ? ' is-weekend' : '') + (off ? ' is-off' : '') + (cal.off[d] === 'plno' ? ' is-full' : '') + (d === picked ? ' is-picked' : '');
      b.setAttribute('data-day', d);
      b.setAttribute('aria-label', R.long(d) + (off ? ' – nelze vybrat' : ''));
      if (out) b.disabled = true;
      else if (off) { b.setAttribute('aria-disabled', 'true'); b.title = why(d); }
      else b.setAttribute('aria-pressed', d === picked ? 'true' : 'false');
      grid.appendChild(b);
    }
  }
  function step(n) {
    var list = months(), i = list.indexOf(month) + n;
    if (list[i]) { month = list[i]; drawMonth(); }
  }
  /* Přejetí prstem doleva/doprava = další/předchozí měsíc */
  (function () {
    var box = $('[data-cal]'), x = null, y = 0;
    box.addEventListener('touchstart', function (e) { x = e.touches.length === 1 ? e.touches[0].clientX : null; y = e.touches[0].clientY; }, { passive: true });
    box.addEventListener('touchend', function (e) {
      if (x === null) return;
      var dx = e.changedTouches[0].clientX - x, dy = e.changedTouches[0].clientY - y;
      x = null;
      if (Math.abs(dx) > 45 && Math.abs(dx) > 1.6 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  })();
  $('[data-cal-prev]').addEventListener('click', function () { step(-1); });
  $('[data-cal-next]').addEventListener('click', function () { step(1); });
  $('[data-cal-month]').addEventListener('change', function () { month = this.value; drawMonth(); });
  $('[data-cal-grid]').addEventListener('click', function (e) {
    var b = e.target.closest('[data-day]');
    if (!b) return;
    var d = b.getAttribute('data-day');
    if (cal.off[d]) { info(why(d), true); return; }
    pick(d);
    var again = $('[data-day="' + d + '"]');
    if (again) again.focus({ preventScroll: true });
  });
  function info(text, warn) {
    var el = $('[data-date-info]');
    el.textContent = text;
    el.classList.toggle('is-warn', Boolean(warn));
  }
  function pick(d) {
    picked = d;
    drawMonth();
    if (!d) info('Vyberte v kalendáři den.');
    else if (isValue()) info(capital(R.long(d)));
    else info('Příjezd ' + R.long(d) + ' od ' + R.CHECK_IN + ', odjezd ' + R.long(R.addDays(d, 1)) + ' do ' + R.CHECK_OUT + '.');
    $('[data-sum-in]').textContent = d ? R.weekday(d, true) + ' ' + R.format(d) : '—';
    $('[data-sum-out]').textContent = d ? R.weekday(R.addDays(d, 1), true) + ' ' + R.format(R.addDays(d, 1)) : '—';
    progress(d ? 3 : 2);
    $('[data-bar-label]').textContent = isValue() ? 'Den návštěvy' : 'Den příjezdu';
    $('[data-bar-date]').textContent = d ? R.weekday(d, true) + ' ' + R.format(d) : 'Vyberte v kalendáři';
    $('[data-bar-go]').disabled = !d;
  }

  /* Lišta dole na mobilu: vybraný den a pokračování ke kontaktu; u formuláře se schová */
  var barEl = $('[data-stay-bar]'), atForm = false;
  function bar() {
    var on = Boolean(voucher) && !atForm && !$('[data-stay-app]').hidden;
    show(barEl, on);
    document.body.classList.toggle('has-stay-bar', on);
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (list) {
      var e = list[list.length - 1];
      atForm = e.isIntersecting || (e.boundingClientRect.top < 0 && e.boundingClientRect.height > 0);
      bar();
    }, { rootMargin: '0px 0px -35% 0px' }).observe($('[data-step-contact]'));
  }
  $('[data-bar-go]').addEventListener('click', function () { $('[data-step-contact]').scrollIntoView({ behavior: 'smooth', block: 'start' }); });

  /* ---------- 3. Odeslání ---------- */
  $('#stay-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = this, st = $('[data-form-status]'), btn = $('[data-submit]');
    status(st, '');
    if (!picked) { status(st, 'Vyberte nejdřív termín v kalendáři.'); info('Vyberte v kalendáři den.', true); $('[data-step-date]').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    f.classList.add('was-validated');
    if (!f.checkValidity()) {
      var bad = f.querySelector(':invalid');
      status(st, bad && bad.name === 'consent' ? 'Zaškrtněte prosím, že berete na vědomí podmínky.' : 'Zkontrolujte prosím označená pole.');
      if (bad) bad.focus();
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Odesílám…';
    api({
      step: 'book', code: voucher.code, date: picked, name: f.elements.name.value, email: f.elements.email.value, phone: f.elements.phone.value,
      note: f.elements.note.value, website: f.elements.website.value, consent: f.elements.consent.checked
    }).then(function (r) {
      if (r.ok) { done(r); return; }
      status(st, problem(r));
      if (r.state === 'date') refresh();
    }).catch(function () { status(st, OFFLINE); }).then(function () { btn.disabled = false; btn.textContent = 'Odeslat žádost o termín'; });
  });

  /* Den se mezitím obsadil – načíst čerstvý kalendář a vybrat znovu */
  function refresh() {
    api({ step: 'check', code: voucher.code }).then(function (r) {
      if (!r.ok) return;
      cal = r.calendar;
      if (months().indexOf(month) < 0) month = months()[0];
      pick('');
      $('[data-step-date]').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function () { /* zůstane původní kalendář */ });
  }

  function done(r) {
    var mail = $('#s-email').value;
    $('[data-done-date]').textContent = capital(R.long(picked));
    $('[data-done-voucher]').textContent = voucher.name.replace(/\s+–\s+1 noc$/, '') + ' · ' + voucher.code;
    $('[data-done-mail]').textContent = r.emailSent ? 'Shrnutí jsme poslali na ' + mail + '.' : 'Žádost máme uloženou, jen se nepodařilo odeslat shrnutí na ' + mail + '.';
    show($('[data-stay-app]'), false);
    show($('[data-stay-head]'), false);
    bar();
    show($('[data-stay-done]'), true);
    window.scrollTo(0, 0);
    $('[data-stay-done]').focus({ preventScroll: true });
  }
  $('[data-stay-again]').addEventListener('click', function () {
    reset();                                     // kontakt zůstane vyplněný
    $('#stay-form').elements.consent.checked = false;
    $('#s-note').value = '';
    window.scrollTo(0, 0);
    $('#s-code').focus({ preventScroll: true });
  });
})();
