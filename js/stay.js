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
  var RULES = { auto: true, changeDays: 7 };     // ze serveru: potvrzuje se hned? do kdy jde termín změnit?
  var mine = null;                               // stávající termín voucheru, když ho host mění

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
    RULES.auto = r.auto !== false;
    RULES.changeDays = r.changeDays;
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
    $('[data-stay-preview-title]').textContent = r.open ? 'Tento rámeček vidíte jen vy, zákazníci ne.' : 'Tohle vidíte jen vy. ' + (r.openFrom ? 'Do ' + R.format(r.openFrom) + ' zákazníci' : 'Zákazníci zatím') + ' vidí jen telefon a e-mail.';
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
      if (!r.ok && r.state === 'booked' && r.manage) { $('#s-code').blur(); openMine(r); return; }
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
  var instant = function () { return RULES.auto && !isValue(); };
  var daysText = function (n) { return n === 0 ? 'v den příjezdu' : n + (n === 1 ? ' den' : n > 1 && n < 5 ? ' dny' : ' dní') + ' před příjezdem'; };

  /* ---------- Voucher už termín má: host ho změní nebo zruší sám ---------- */
  function openMine(r) {
    mine = r;
    voucher = r.voucher;
    cal = r.calendar;
    voucherCard();
    $('[data-mine-state]').textContent = r.status === 'confirmed' ? 'Potvrzený termín' : 'Čeká na potvrzení hotelem';
    $('[data-mine-date]').textContent = capital(R.long(r.date));
    $('[data-mine-text]').textContent = 'Termín můžete sami změnit nebo zrušit nejpozději ' + daysText(r.changeDays) + '. Budete k tomu potřebovat e-mail zadaný při rezervaci.';
    show($('[data-mine-form]'), false);
    show($('[data-mine-actions]'), true);
    show($('[data-stay-mine]'), true);
    $('[data-stay-mine]').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  $('[data-mine-change]').addEventListener('click', function () { show($('[data-mine-form]'), false); openVoucher(); });
  $('[data-mine-cancel]').addEventListener('click', function () {
    show($('[data-step-date]'), false);
    show($('[data-step-contact]'), false);
    picked = '';
    bar();
    show($('[data-mine-form]'), true);
    $('#s-cancel-email').focus();
  });
  $('#stay-cancel').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = this, st = $('[data-mine-status]'), btn = $('[data-mine-submit]');
    f.classList.add('was-validated');
    if (!f.checkValidity()) { status(st, 'Vyplňte prosím e-mail z rezervace.'); return; }
    status(st, '');
    btn.disabled = true;
    api({ step: 'cancel', code: voucher.code, email: f.elements.email.value }).then(function (r) {
      if (r.ok) { r.date = mine.date; done(r, f.elements.email.value); return; }
      status(st, problem(r));
    }).catch(function () { status(st, OFFLINE); }).then(function () { btn.disabled = false; });
  });

  function voucherCard() {
    $('[data-voucher-name]').textContent = voucher.name.replace(/\s+–\s+1 noc$/, '');
    $('[data-voucher-short]').textContent = voucher.short || '';
    $('[data-voucher-code]').textContent = voucher.code;
    show($('[data-code-entry]'), false);
    show($('[data-code-done]'), true);
  }
  /* Při změně termínu stačí e-mail z rezervace, ostatní pole se vypnou */
  function formMode() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-only-book]'), function (el) {
      show(el, !mine);
      Array.prototype.forEach.call(el.querySelectorAll('input, textarea'), function (i) { i.disabled = Boolean(mine); });
    });
    $('[data-contact-title]').textContent = mine ? 'Potvrzení změny' : 'Kontaktní údaje';
    $('[data-email-hint]').textContent = mine ? 'Zadejte e-mail, který jste uvedli při rezervaci.' : 'Sem vám pošleme potvrzení termínu.';
    $('[data-submit]').textContent = submitText();
  }
  function submitText() { return mine ? 'Změnit termín' : instant() ? 'Rezervovat termín' : 'Odeslat žádost o termín'; }

  function openVoucher() {
    var name = voucher.name.replace(/\s+–\s+1 noc$/, '');
    voucherCard();
    formMode();
    $('[data-date-title]').textContent = mine ? 'Nový den příjezdu' : isValue() ? 'Den návštěvy' : 'Den příjezdu';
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
    $('#s-note').placeholder = isValue() ? 'Např. večeře, wellness nebo ubytování' : 'Např. čas příjezdu nebo přání k pobytu';
    buildMonths();
    pick('');
    show($('[data-step-date]'), true);
    show($('[data-step-contact]'), true);
    bar();
    $('[data-step-date]').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function reset() {
    voucher = null; cal = null; picked = ''; mine = null;
    show($('[data-stay-mine]'), false);
    status($('[data-mine-status]'), '');
    $('#stay-cancel').classList.remove('was-validated');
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
    zavreno: 'V tento den je hotel pro pobyty na voucher uzavřený.',
    plno: 'V tento den už máme plno.'
  };
  function why(day) {
    return REASON[cal.off[day]] || '';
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
    if (mine && d === mine.date) { info('To je váš současný termín. Vyberte prosím jiný den.', true); return; }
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
  // U změny termínu se zadává e-mail z rezervace, tam se na překlep neptáme
  var mailHint = window.PDE_EMAIL ? window.PDE_EMAIL.attach($('#s-email'), function () { return !mine; }) : null;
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
    if (mailHint && !mailHint.ok()) return;
    btn.disabled = true;
    btn.textContent = 'Odesílám…';
    api(mine ? { step: 'change', code: voucher.code, email: f.elements.email.value, date: picked } : {
      step: 'book', code: voucher.code, date: picked, name: f.elements.name.value, email: f.elements.email.value, phone: f.elements.phone.value,
      note: f.elements.note.value, website: f.elements.website.value, consent: f.elements.consent.checked
    }).then(function (r) {
      if (r.ok) { done(r, f.elements.email.value); return; }
      status(st, problem(r));
      if (r.state === 'date') refresh();
    }).catch(function () { status(st, OFFLINE); }).then(function () { btn.disabled = false; btn.textContent = voucher ? submitText() : btn.textContent; });
  });

  /* Den se mezitím obsadil – načíst čerstvý kalendář a vybrat znovu */
  function refresh() {
    api({ step: 'check', code: voucher.code }).then(function (r) {
      if (!r.calendar) return;
      cal = r.calendar;
      if (months().indexOf(month) < 0) month = months()[0];
      pick('');
      $('[data-step-date]').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function () { /* zůstane původní kalendář */ });
  }

  function done(r, mail) {
    var day = r.date || picked, sent = r.emailSent;
    var later = 'E-mail na ' + mail + ' se teď nepodařilo odeslat, zkusíme to znovu. Rezervaci máme uloženou.';
    var T = r.cancelled ? {
      eyebrow: 'Termín zrušen', title: 'Rezervaci jsme zrušili', mail: sent ? 'Potvrzení o zrušení jsme poslali na ' + mail + '.' : '',
      steps: ['Voucher zůstává platný do ' + R.format(R.TO) + '.', 'Nový termín si můžete vybrat tady na stránce, stačí znovu zadat kód.']
    } : r.confirmed ? {
      eyebrow: 'Termín potvrzen', title: 'Těšíme se na vás', mail: sent ? 'Potvrzení jsme poslali na ' + mail + '.' : later,
      steps: ['Příjezd je od ' + R.CHECK_IN + ', odjezd druhý den do ' + R.CHECK_OUT + '. Najdete nás na adrese Chlum u Třeboně 1.', 'Kód voucheru si uschovejte, budete ho potřebovat při příjezdu.']
        .concat(RULES.changeDays === null || RULES.changeDays === undefined ? [] : ['Potřebujete jiný termín? Zadejte tady znovu kód voucheru. Změnit nebo zrušit ho jde nejpozději ' + daysText(RULES.changeDays) + '.'])
    } : {
      eyebrow: 'Žádost odeslána', title: 'Děkujeme, ozveme se vám', mail: sent ? 'Shrnutí jsme poslali na ' + mail + '.' : later,
      steps: ['Ověříme, že vám na vybraný den můžeme vyhovět.', 'Potvrzení termínu vám pošleme e-mailem. Do té doby termín ještě neplatí.', 'Kód voucheru si uschovejte, budete ho potřebovat při příjezdu.']
    };
    $('[data-done-eyebrow]').textContent = T.eyebrow;
    $('[data-done-title]').textContent = T.title;
    $('[data-done-date]').textContent = capital(R.long(day));
    $('[data-done-voucher]').textContent = voucher.name.replace(/\s+–\s+1 noc$/, '') + ' · ' + voucher.code.replace(/-/g, '\u2011');
    $('[data-done-mail]').textContent = T.mail;
    $('[data-done-steps]').replaceChildren.apply($('[data-done-steps]'), T.steps.map(function (t) { var li = document.createElement('li'); li.textContent = t; return li; }));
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
