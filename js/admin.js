/* Administrace Palazzo d'Este */
(function () {
  'use strict';

  var state = { data: null, tab: 'prehled' };
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var czk = function (n) { return new Intl.NumberFormat('cs-CZ').format(Math.round(n || 0)) + ' Kč'; };
  var num = function (n) { return new Intl.NumberFormat('cs-CZ').format(n || 0); };
  var dt = function (iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return d.toLocaleDateString('cs-CZ') + ' ' + d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
  };
  var pct = function (a, b) { return b ? (Math.round((a / b) * 1000) / 10).toLocaleString('cs-CZ') + ' %' : '—'; };
  var STATUS = { pending: 'Čeká na platbu', partial: 'Zaplaceno částečně', paid: 'Zaplaceno', cancelled: 'Stornováno' };
  var badge = function (st) { return '<span class="badge badge--' + esc(st) + '">' + esc(STATUS[st] || st) + '</span>'; };
  var SRC = { facebook: 'Facebook', instagram: 'Instagram', google: 'Google', seznam: 'Seznam', tiktok: 'TikTok', youtube: 'YouTube', email: 'E-mail', direct: 'Přímý přístup', web: 'Jiný web', other: 'Ostatní' };
  var srcLabel = function (s) { return SRC[s] || s || 'Přímý přístup'; };

  /* ---------- API ---------- */
  function api(path, opts) {
    opts = opts || {};
    return fetch(path, {
      method: opts.body ? 'POST' : 'GET',
      credentials: 'same-origin',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) {
        if (res.status === 401) { showLogin(); throw new Error('Nepřihlášeno'); }
        j._status = res.status;
        return j;
      });
    });
  }
  var action = function (body) { return api('/api/admin/action', { body: body }); };

  function flash(msg, isError) {
    var el = $('[data-flash]');
    el.textContent = msg;
    el.className = 'flash' + (isError ? ' flash--error' : '');
    el.hidden = false;
    clearTimeout(flash.t);
    flash.t = setTimeout(function () { el.hidden = true; }, 6000);
  }

  /* ---------- Přihlášení ---------- */
  function showLogin() {
    $('[data-view="app"]').hidden = true;
    $('[data-view="login"]').hidden = false;
    $('#password').focus();
  }
  function showApp() {
    $('[data-view="login"]').hidden = true;
    $('[data-view="app"]').hidden = false;
  }

  $('#login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('#login-error');
    err.textContent = '';
    api('/api/admin/login', { body: { password: $('#password').value } }).then(function (r) {
      if (!r.ok) { err.textContent = r.error || 'Přihlášení se nezdařilo.'; return; }
      $('#password').value = '';
      load();
    }).catch(function () { err.textContent = 'Přihlášení se nezdařilo.'; });
  });

  $('#logout').addEventListener('click', function () {
    api('/api/admin/logout', { body: {} }).finally(showLogin);
  });

  /* ---------- Načtení dat ---------- */
  function load() {
    return api('/api/admin/data').then(function (d) {
      if (!d.ok) { showApp(); flash(d.error || 'Data se nepodařilo načíst.', true); return; }
      state.data = d;
      showApp();
      render();
      $('[data-updated]').textContent = 'Aktualizováno ' + new Date().toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
    }).catch(function () { /* přesměrováno na přihlášení */ });
  }
  $('#refresh').addEventListener('click', load);

  /* ---------- Záložky ---------- */
  var TITLES = { prehled: 'Přehled', objednavky: 'Objednávky', platby: 'Platby', vouchery: 'Vouchery', marketing: 'Návštěvnost a sítě' };
  $$('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
  });
  function setTab(t) {
    state.tab = t;
    $$('[data-tab]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-tab') === t); });
    $$('[data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== t; });
    $('[data-title]').textContent = TITLES[t];
    try { history.replaceState(null, '', '#' + t); } catch (e) { /* nevadí */ }
  }

  /* ---------- Vykreslení ---------- */
  function render() {
    var d = state.data;
    renderStatus(d);
    renderKpis(d);
    renderCharts(d);
    renderTypes(d);
    renderOrders();
    renderPayments(d);
    renderVouchers(d);
    renderMarketing(d);
    var pending = d.stats.byStatus.pending.count + (d.stats.byStatus.partial ? d.stats.byStatus.partial.count : 0);
    var pc = $('[data-count-pending]'); pc.textContent = pending; pc.hidden = !pending;
    var uc = $('[data-count-unmatched]'); uc.textContent = d.unmatched.length; uc.hidden = !d.unmatched.length;
  }

  function chip(label, ok, warn) {
    return '<span class="chip' + (ok ? '' : warn ? ' chip--warn' : ' chip--off') + '">' + esc(label) + '</span>';
  }
  function renderStatus(d) {
    var c = d.config;
    var f = d.fioLast;
    // Jednorázová chyba Fio (výpadek banky) se při další kontrole sama spraví – červeně jen když trvá
    var fioOkAgo = d.fioLastOk ? Date.now() - Date.parse(d.fioLastOk.at) : Infinity;
    var fioBlip = c.fio && f && !f.ok && fioOkAgo < 30 * 60e3;
    var fioText = !c.fio ? 'Fio: chybí token' : !f ? 'Fio: zatím bez kontroly' : f.ok ? 'Fio: kontrola ' + dt(f.at)
      : fioBlip ? 'Fio: dočasná chyba banky, zkouší se znovu (naposledy OK ' + dt(d.fioLastOk.at) + ')' : 'Fio: chyba – ' + f.error;
    var b = d.backupLastOk, bl = d.backupLast;
    var backupText = bl && !bl.ok ? 'Záloha selhala – ' + (bl.error || '') : b ? 'Záloha: ' + dt(b.at) : 'Záloha: první odejde dnes po ' + (c.backupHour || 21) + ':00';
    $('[data-status]').innerHTML =
      chip(c.database ? 'Databáze připojena' : 'Databáze není připojená', c.database) +
      chip(fioText, c.fio && f && f.ok, (c.fio && !f) || fioBlip) +
      chip(c.email ? 'E-maily aktivní' : 'E-maily neaktivní – vouchery se neodesílají', c.email, false) +
      chip('Účet ' + (c.account || '—'), Boolean(c.account)) +
      chip(c.autoReminders ? 'Připomínky platby: automaticky' : 'Automatické připomínky vypnuté', c.autoReminders && c.email, true) +
      chip(backupText, Boolean(b) && !(bl && !bl.ok) && Date.now() - Date.parse(b.at) < 26 * 3600e3, !(bl && !bl.ok));
  }

  function kpi(label, value, sub, accent) {
    return '<div class="kpi' + (accent ? ' kpi--accent' : '') + '"><span>' + esc(label) + '</span><strong>' + value + '</strong>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
  }
  function renderKpis(d) {
    var s = d.stats;
    var m = d.metrics || { sum: {} };
    var active = s.count - s.byStatus.cancelled.count;
    $('[data-kpis]').innerHTML =
      kpi('Zaplaceno', czk(s.byStatus.paid.amount), s.byStatus.paid.count + ' objednávek', true) +
      kpi('Čeká na platbu', czk(s.byStatus.pending.amount + (s.byStatus.partial ? s.byStatus.partial.amount : 0)), (s.byStatus.pending.count + (s.byStatus.partial ? s.byStatus.partial.count : 0)) + ' objednávek') +
      kpi('Objednávky celkem', num(active), s.byStatus.cancelled.count ? s.byStatus.cancelled.count + ' stornováno' : '') +
      kpi('Prodané vouchery', num(s.vouchersSold) + ' ks', 'zaplacené') +
      kpi('Návštěvy (30 dní)', num(m.sum.visit), num(m.sum.pv) + ' zobrazení stránek') +
      kpi('Konverze (30 dní)', pct(m.sum.order, m.sum.visit), num(m.sum.order) + ' objednávek z webu');
  }

  function bars(rows, series, opts) {
    var W = 600, H = 190, P = 22;
    var max = 0;
    rows.forEach(function (r) { series.forEach(function (s) { max = Math.max(max, r[s.key] || 0); }); });
    max = max || 1;
    var bw = (W - P) / rows.length;
    var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="' + esc(opts.label) + '">';
    out += '<line x1="0" y1="' + (H - P) + '" x2="' + W + '" y2="' + (H - P) + '" stroke="#e4d8c3"/>';
    rows.forEach(function (r, i) {
      series.forEach(function (s, si) {
        var v = r[s.key] || 0;
        var h = (v / max) * (H - P - 10);
        var w = (bw - 3) / series.length;
        var x = i * bw + si * w + 1;
        out += '<rect x="' + x.toFixed(1) + '" y="' + (H - P - h).toFixed(1) + '" width="' + Math.max(1, w).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + s.color + '"><title>' + esc(r.day) + ': ' + esc(s.fmt(v)) + '</title></rect>';
      });
      if (i % 5 === 0) {
        var p = r.day.split('-');
        out += '<text x="' + (i * bw + 2).toFixed(1) + '" y="' + (H - 6) + '" font-size="11" fill="#6b6a5e">' + Number(p[2]) + '. ' + Number(p[1]) + '.</text>';
      }
    });
    out += '<text x="' + (W - 2) + '" y="12" font-size="11" text-anchor="end" fill="#6b6a5e">max ' + esc(opts.fmt(max)) + '</text>';
    return out + '</svg>';
  }
  function renderCharts(d) {
    $('[data-chart-orders]').innerHTML = bars(d.stats.daily, [
      { key: 'ordered', color: '#d9c79f', fmt: czk },
      { key: 'paid', color: '#2f6b4f', fmt: czk }
    ], { label: 'Objednávky po dnech', fmt: czk });
    var daily = d.metrics ? d.metrics.daily : [];
    $('[data-chart-visits]').innerHTML = daily.length ? bars(daily, [{ key: 'visit', color: '#c9a45c', fmt: num }], { label: 'Návštěvy po dnech', fmt: num }) : '<p class="muted">Zatím bez dat.</p>';
  }

  function table(el, head, rows, empty) {
    el.innerHTML = '<thead><tr>' + head.map(function (h) { return '<th' + (h.num ? ' class="num"' : '') + '>' + esc(h.t) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      (rows.length ? rows.join('') : '<tr><td class="empty" colspan="' + head.length + '">' + esc(empty || 'Zatím žádná data.') + '</td></tr>') + '</tbody>';
  }

  function renderTypes(d) {
    table($('[data-types]'), [{ t: 'Voucher' }, { t: 'Objednáno ks', num: 1 }, { t: 'Zaplaceno ks', num: 1 }, { t: 'Tržba (zaplaceno)', num: 1 }],
      d.stats.byType.map(function (t) {
        return '<tr><td>' + esc(t.name) + '</td><td class="num">' + num(t.qty) + '</td><td class="num">' + num(t.qtyPaid) + '</td><td class="num">' + czk(t.revenuePaid) + '</td></tr>';
      }), 'Zatím žádné objednávky.');
  }

  /* ---------- Objednávky ---------- */
  function filteredOrders() {
    var q = ($('[data-search]').value || '').toLowerCase().trim();
    var st = $('[data-filter-status]').value;
    return state.data.orders.filter(function (o) {
      if (st && o.status !== st) return false;
      if (!q) return true;
      var hay = [o.number, o.customer.name, o.customer.email, o.customer.phone, o.company && o.company.name, o.recipientName].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }
  function renderOrders() {
    var list = filteredOrders();
    table($('[data-orders]'), [{ t: 'Číslo / VS' }, { t: 'Datum' }, { t: 'Zákazník' }, { t: 'Vouchery' }, { t: 'Částka', num: 1 }, { t: 'Stav' }, { t: 'Zdroj' }],
      list.map(function (o) {
        var items = o.items.map(function (i) { return i.qty + '× ' + esc(i.name); }).join('<br>');
        return '<tr data-vs="' + esc(o.number) + '"><td><strong>' + esc(o.number) + '</strong></td><td>' + esc(dt(o.createdAt)) + '</td><td>' + esc(o.customer.name) + '<br><span class="muted">' + esc(o.customer.email) + '</span></td><td>' + items + '</td><td class="num">' + czk(o.total) + '</td><td>' + badge(o.status) + '</td><td>' + esc(srcLabel(o.source && o.source.src)) + (o.source && o.source.camp ? '<br><span class="muted">' + esc(o.source.camp) + '</span>' : '') + '</td></tr>';
      }), 'Žádné objednávky.');
  }
  $('[data-search]').addEventListener('input', renderOrders);
  $('[data-filter-status]').addEventListener('change', renderOrders);
  $('[data-orders]').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-vs]');
    if (tr) openOrder(tr.getAttribute('data-vs'));
  });

  $('#backup-download').addEventListener('click', function () {
    var btn = this;
    btn.disabled = true;
    action({ action: 'backupDownload' }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) return flash(r.error || 'Zálohu se nepodařilo připravit.', true);
      var bin = atob(r.content), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
      a.download = r.filename;
      a.click();
      flash('Záloha stažena (' + r.summary.orders + ' objednávek, ' + r.summary.vouchers + ' voucherů).');
    }).catch(function () { btn.disabled = false; flash('Zálohu se nepodařilo připravit.', true); });
  });

  $('#backup-now').addEventListener('click', function () {
    var btn = this;
    var to = ((state.data && state.data.config.backupTo) || []).join(', ');
    if (!confirm('Poslat kompletní zálohu (objednávky, zákazníci, platby, vouchery) na ' + to + '?')) return;
    btn.disabled = true;
    action({ action: 'backupNow' }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) return flash(r.error || 'Zálohu se nepodařilo odeslat.', true);
      flash('Záloha odeslána na ' + (r.to || []).join(', ') + ' (' + r.summary.orders + ' objednávek, ' + r.summary.vouchers + ' voucherů).');
      load();
    }).catch(function () { btn.disabled = false; flash('Zálohu se nepodařilo odeslat.', true); });
  });

  $('#export-csv').addEventListener('click', function () {
    var rows = [['Číslo', 'Vytvořeno', 'Stav', 'Zaplaceno', 'Jméno', 'E-mail', 'Telefon', 'Firma', 'IČO', 'DIČ', 'Položky', 'Částka', 'Zaplacená částka', 'Obdarovaný', 'Věnování', 'Poznámka', 'Vouchery', 'Zdroj', 'Kampaň']];
    filteredOrders().forEach(function (o) {
      rows.push([o.number, o.createdAt, STATUS[o.status] || o.status, o.paidAt || '', o.customer.name, o.customer.email, o.customer.phone || '',
        o.company ? o.company.name : '', o.company ? o.company.ico : '', o.company ? o.company.dic : '',
        o.items.map(function (i) { return i.qty + '× ' + i.name; }).join('; '), o.total, o.paidAmount || 0,
        o.recipientName || '', o.dedication || '', o.note || '', (o.vouchers || []).map(function (v) { return v.code; }).join(' '),
        srcLabel(o.source && o.source.src), (o.source && o.source.camp) || '']);
    });
    var csv = '﻿' + rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'objednavky-' + new Date().toISOString().slice(0, 10) + '.csv';
    a.click();
  });

  /* ---------- Detail objednávky ---------- */
  var modal = $('[data-modal]');
  function closeModal() { modal.hidden = true; }
  modal.addEventListener('click', function (e) { if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });

  function openOrder(vs) {
    var o = state.data.orders.find(function (x) { return x.number === vs; });
    if (!o) return;
    var c = o.customer;
    var f = o.company;
    var html = '<div class="detail-head"><h2 id="modal-title">Objednávka ' + esc(o.number) + '</h2>' + badge(o.status) + '</div>';
    if (o.status === 'paid' && !o.voucherEmailSentAt) html += '<div class="warn">Vouchery zatím nebyly zákazníkovi odeslány' + (o.voucherEmailError ? ' – ' + esc(o.voucherEmailError) : '') + '.</div>';
    html += '<dl class="dl">' +
      '<dt>Vytvořeno</dt><dd>' + esc(dt(o.createdAt)) + '</dd>' +
      '<dt>Zákazník</dt><dd>' + esc(c.name) + '<br><a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' + (c.phone ? '<br><a href="tel:' + esc(c.phone.replace(/\s/g, '')) + '">' + esc(c.phone) + '</a>' : '') + '</dd>' +
      (f ? '<dt>Firma</dt><dd>' + esc(f.name) + '<br>IČO ' + esc(f.ico) + (f.dic ? ', DIČ ' + esc(f.dic) : '') + '<br>' + esc([f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')) + '</dd>' : '') +
      '<dt>Vouchery</dt><dd>' + o.items.map(function (i) { return i.qty + '× ' + esc(i.name) + ' – ' + czk(i.total); }).join('<br>') + '</dd>' +
      '<dt>Celkem</dt><dd><strong>' + czk(o.total) + '</strong>' + (o.paidAmount ? ' · zaplaceno ' + czk(o.paidAmount) : '') + '</dd>' +
      '<dt>Variabilní symbol</dt><dd>' + esc(o.number) + '</dd>' +
      (o.recipientName ? '<dt>Obdarovaný</dt><dd>' + esc(o.recipientName) + '</dd>' : '') +
      (o.dedication ? '<dt>Věnování</dt><dd>' + esc(o.dedication) + '</dd>' : '') +
      (o.note ? '<dt>Poznámka zákazníka</dt><dd>' + esc(o.note) + '</dd>' : '') +
      '<dt>Zdroj</dt><dd>' + esc(srcLabel(o.source && o.source.src)) + (o.source && o.source.camp ? ' · kampaň ' + esc(o.source.camp) : '') + '</dd>' +
      ((o.vouchers || []).length ? '<dt>Kódy voucherů</dt><dd class="codes">' + o.vouchers.map(function (v) { return '<a class="code" target="_blank" rel="noopener" title="PDF voucheru" href="/api/admin/voucher-pdf?code=' + encodeURIComponent(v.code) + '">' + esc(v.code) + ' ↗</a>'; }).join('') + '</dd>' : '') +
      ((o.payments || []).length ? '<dt>Platby</dt><dd>' + o.payments.map(function (p) { return esc(p.date) + ' · ' + czk(p.amount) + ' · ' + esc(p.name || p.account || ''); }).join('<br>') + '</dd>' : '') +
      (o.reminders || o.nextAuto ? '<dt>Připomínky platby</dt><dd>' + (o.reminders ? o.reminders + '× (poslední ' + esc(dt(o.remindedAt)) + ')' : 'zatím žádná') +
        (o.nextAuto ? '<br><span class="muted">' + (o.nextAuto.step === 'hotel' ? 'Pak upozornění hotelu, ať zákazníkovi zavolá: ' : 'Další automatická připomínka: ') + esc(dt(o.nextAuto.at)) + ' (posílá se 8–20 h)</span>' : '') + '</dd>' : '') +
      '</dl>';
    html += '<div class="actions">' +
      (o.status === 'pending' || o.status === 'partial' ? '<button class="a-btn a-btn--green" data-act="markPaid">Označit jako zaplaceno a poslat vouchery</button>' : '') +
      (o.status === 'pending' || o.status === 'partial' ? '<button class="a-btn a-btn--gold" data-act="paymentReminder">' + (o.remindedAt ? 'Znovu poslat připomínku platby' : 'Poslat připomínku platby') + '</button>' : '') +
      (o.status === 'paid' ? '<button class="a-btn a-btn--gold" data-act="resendVouchers">' + (o.voucherEmailSentAt ? 'Znovu poslat vouchery' : 'Poslat vouchery e-mailem') + '</button>' : '') +
      ((o.vouchers || []).length ? '<a class="a-btn" target="_blank" rel="noopener" href="/api/admin/voucher-pdf?order=' + encodeURIComponent(o.number) + '">Vouchery v PDF</a>' : '') +
      '<button class="a-btn" data-act="note">Přidat poznámku</button>' +
      (o.status !== 'cancelled' ? '<button class="a-btn a-btn--danger" data-act="cancel">Stornovat</button>' : '<button class="a-btn a-btn--danger" data-act="delete">Smazat objednávku</button>') +
      '</div>';
    html += '<h3>Historie</h3><ul class="history">' + (o.history || []).slice().reverse().map(function (h) {
      return '<li><time>' + esc(dt(h.at)) + '</time>' + esc(h.text) + ' <span class="muted">(' + esc(h.by) + ')</span></li>';
    }).join('') + '</ul>';
    $('[data-modal-body]').innerHTML = html;
    modal.hidden = false;

    $$('[data-act]', modal).forEach(function (b) {
      b.addEventListener('click', function () {
        var act = b.getAttribute('data-act');
        var body = { action: act, vs: o.number };
        if (act === 'paymentReminder' && !confirm('Poslat zákazníkovi (' + o.customer.email + ') připomínku platby s QR kódem?' + (o.remindedAt ? '\nPoslední připomínka: ' + dt(o.remindedAt) : ''))) return;
        if (act === 'markPaid' && !confirm('Opravdu označit objednávku ' + o.number + ' jako zaplacenou? Zákazníkovi se vystaví a pošlou vouchery.')) return;
        if (act === 'cancel') {
          var reason = prompt('Důvod storna (nepovinné):', '');
          if (reason === null) return;
          body.reason = reason;
        }
        if (act === 'delete' && !confirm('Smazat stornovanou objednávku ' + o.number + '? Tuto akci nelze vrátit.')) return;
        if (act === 'note') {
          var text = prompt('Poznámka k objednávce:', '');
          if (!text) return;
          body.text = text;
        }
        b.disabled = true;
        action(body).then(function (r) {
          if (!r.ok) { flash(r.error || 'Akce se nezdařila.', true); }
          else { flash(act === 'delete' ? 'Objednávka smazána.' : act === 'paymentReminder' ? 'Připomínka platby odeslána.' : 'Hotovo.'); }
          closeModal();
          load().then(function () { if (act !== 'delete') openOrder(o.number); });
        }).catch(function () { b.disabled = false; });
      });
    });
  }

  /* ---------- Platby ---------- */
  function renderPayments(d) {
    $('[data-email-info]').innerHTML = d.config.email
      ? '<p>Odesílání je aktivní. Odesílatel: <strong>' + esc(d.config.emailFrom || 'výchozí') + '</strong>, upozornění pro hotel chodí na <strong>' + esc(d.config.notify) + '</strong>.</p>'
      : '<div class="warn">E-maily nejsou aktivní – ve Vercelu chybí RESEND_API_KEY. Zákazníkům se neposílá potvrzení ani vouchery.</div>';
    $('#dismiss-all').hidden = d.unmatched.length < 2;
    var f = d.fioLast;
    $('[data-fio]').innerHTML = !d.config.fio ? '<div class="warn">Chybí token Fio (FIO_API_TOKEN).</div>' :
      !f ? '<p class="muted">Platby se kontrolují automaticky každých 5 minut. Zatím neproběhla žádná kontrola.</p>' :
      '<p>Platby se kontrolují automaticky každých 5 minut.<br>Poslední kontrola: <strong>' + esc(dt(f.at)) + '</strong> – ' +
      (f.ok ? 'v pořádku · pohybů ' + num(f.fetched) + ', nových příchozích ' + num(f.new) + ', spárováno ' + num(f.matched) + (f.ignored ? ', jiných plateb ' + num(f.ignored) : '') + (f.partial ? ', částečných ' + num(f.partial) : '') + (f.unmatched ? ', nespárováno ' + num(f.unmatched) : '') : '<span style="color:#a13d3d">chyba: ' + esc(f.error) + '</span>') + '</p>';
    table($('[data-unmatched]'), [{ t: 'Datum' }, { t: 'Částka', num: 1 }, { t: 'Plátce' }, { t: 'VS' }, { t: 'Zpráva' }, { t: 'Důvod' }, { t: '' }],
      d.unmatched.map(function (p) {
        return '<tr><td>' + esc(p.date) + '</td><td class="num">' + czk(p.amount) + '</td><td>' + esc(p.name) + '<br><span class="muted">' + esc(p.account) + '</span></td><td>' + esc(p.vs || '—') + '</td><td>' + esc(p.message || '') + '</td><td>' + esc(p.reason) + '</td><td><button class="a-btn" data-dismiss="' + esc(p.id) + '">Skrýt</button></td></tr>';
      }), 'Žádné nespárované platby.');
  }
  $('#dismiss-all').addEventListener('click', function () {
    if (!confirm('Skrýt všechny nespárované platby?')) return;
    action({ action: 'dismissAllUnmatched' }).then(load);
  });
  $('[data-unmatched]').addEventListener('click', function (e) {
    var b = e.target.closest('[data-dismiss]');
    if (!b) return;
    action({ action: 'dismissUnmatched', id: b.getAttribute('data-dismiss') }).then(load);
  });
  $('#check-payments').addEventListener('click', function () {
    var b = this;
    b.disabled = true;
    action({ action: 'checkPayments' }).then(function (r) {
      if (r.skipped) flash(r.message);
      else if (!r.ok) flash(r.error || 'Kontrola se nezdařila.', true);
      else flash('Kontrola hotová: nových plateb ' + r.new + ', spárováno ' + r.matched + (r.unmatched ? ', nespárováno ' + r.unmatched : '') + '.');
      return load();
    }).finally(function () { b.disabled = false; });
  });

  $('#sample-pdf').addEventListener('click', function () {
    var id = $('[data-sample-id]').value;
    window.open('/api/admin/voucher-pdf?sample=' + encodeURIComponent(id) + '&amount=2000', '_blank', 'noopener');
  });
  $('#sample-email').addEventListener('click', function () {
    var b = this;
    b.disabled = true;
    action({ action: 'sampleVoucherEmail', id: $('[data-sample-id]').value }).then(function (r) {
      if (r.ok) flash(r.message); else flash(r.error || 'Odeslání se nezdařilo.', true);
    }).finally(function () { b.disabled = false; });
  });

  $('#sample-order-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var b = this.querySelector('button');
    b.disabled = true;
    action({ action: 'sampleOrderEmails', to: $('[data-sample-to]').value.trim() }).then(function (r) {
      if (r.ok) flash(r.message); else flash(r.error || 'Odeslání se nezdařilo.', true);
    }).finally(function () { b.disabled = false; });
  });

  $('#test-email').addEventListener('click', function () {
    var b = this;
    b.disabled = true;
    action({ action: 'testEmail' }).then(function (r) {
      if (r.ok) flash(r.message); else flash(r.error || 'Odeslání se nezdařilo.', true);
    }).finally(function () { b.disabled = false; });
  });

  /* ---------- Vouchery ---------- */
  function renderVouchers(d) {
    var rows = [];
    d.orders.forEach(function (o) {
      (o.vouchers || []).forEach(function (v) {
        rows.push('<tr><td><a class="code" target="_blank" rel="noopener" href="/api/admin/voucher-pdf?code=' + encodeURIComponent(v.code) + '">' + esc(v.code) + ' ↗</a></td><td>' + esc(v.name) + '</td><td>' + esc(o.recipientName || o.customer.name) + '</td><td>' + esc(o.number) + '</td><td>' + badge(o.status) + '</td></tr>');
      });
    });
    table($('[data-vouchers]'), [{ t: 'Kód' }, { t: 'Voucher' }, { t: 'Pro / zákazník' }, { t: 'Objednávka' }, { t: 'Stav objednávky' }], rows, 'Zatím žádné vystavené vouchery – vystaví se po zaplacení.');
  }
  $('#voucher-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('[data-voucher-code]').value.trim();
    var out = $('[data-voucher-result]');
    action({ action: 'voucherLookup', code: code }).then(function (r) {
      if (!r.ok) { out.innerHTML = '<div class="warn">' + esc(r.error) + '</div>'; return; }
      var v = r.voucher;
      var o = r.order || {};
      var labels = { active: 'Platný – neuplatněný', used: 'Uplatněný', cancelled: 'Zrušený (storno)' };
      out.innerHTML = '<div class="voucher-box"><p><span class="code">' + esc(v.code) + '</span> <span class="badge badge--' + esc(v.status) + '">' + esc(labels[v.status] || v.status) + '</span></p>' +
        '<dl class="dl"><dt>Voucher</dt><dd>' + esc(v.name) + '</dd><dt>Objednávka</dt><dd>' + esc(v.order) + ' – ' + esc(o.customer ? o.customer.name : '') + '</dd>' +
        (o.recipientName ? '<dt>Obdarovaný</dt><dd>' + esc(o.recipientName) + '</dd>' : '') +
        '<dt>Platnost</dt><dd>1. 7. 2027 – 31. 12. 2028</dd>' + (v.usedAt ? '<dt>Uplatněno</dt><dd>' + esc(dt(v.usedAt)) + (v.usedNote ? ' – ' + esc(v.usedNote) : '') + '</dd>' : '') + '</dl>' +
        '<a class="a-btn" target="_blank" rel="noopener" href="/api/admin/voucher-pdf?code=' + encodeURIComponent(v.code) + '">PDF voucheru</a> ' +
        (v.status === 'active' ? '<button class="a-btn a-btn--green" data-vstatus="used">Označit jako uplatněný</button>' : v.status === 'used' ? '<button class="a-btn" data-vstatus="active">Vrátit na neuplatněný</button>' : '') + '</div>';
      var btn = $('[data-vstatus]', out);
      if (btn) btn.addEventListener('click', function () {
        var status = btn.getAttribute('data-vstatus');
        var note = status === 'used' ? prompt('Poznámka (např. termín pobytu):', '') : '';
        if (note === null) return;
        action({ action: 'voucherStatus', code: v.code, status: status, note: note }).then(function (res) {
          if (!res.ok) flash(res.error, true); else { flash('Uloženo.'); $('#voucher-form').requestSubmit(); }
        });
      });
    });
  });

  /* ---------- Marketing ---------- */
  function renderMarketing(d) {
    var m = d.metrics;
    if (!m) { $('[data-funnel]').innerHTML = ''; return; }
    var s = m.sum;
    var paidWeb = d.stats.byStatus.paid.count;
    var allOrders = (d.orders || []).filter(function (o) { return o.status !== 'cancelled'; });
    var metaSeen = allOrders.filter(function (o) { return o.meta && o.meta.consent; }).length;
    $('[data-funnel]').innerHTML =
      kpi('Návštěvy', num(s.visit), num(s.pv) + ' zobrazení stránek', true) +
      kpi('Vložení do košíku', num(s.add), pct(s.add, s.visit) + ' z návštěv') +
      kpi('Otevřená pokladna', num(s.checkout), pct(s.checkout, s.visit) + ' z návštěv') +
      kpi('Objednávky', num(s.order), pct(s.order, s.visit) + ' konverze') +
      kpi('Objednáno', czk(s.revenue), 'za 30 dní') +
      kpi('Zaplacené objednávky', num(paidWeb), 'celkem') +
      kpi('Souhlas s cookies', pct(s.cyes, s.cyes + s.cno), num(s.cyes) + ' z ' + num(s.cyes + s.cno) + ' rozhodnutí') +
      kpi('Objednávky, které vidí Meta', num(metaSeen), 'z ' + num(allOrders.length) + ' objednávek (' + pct(metaSeen, allOrders.length) + ')');
    table($('[data-sources]'), [{ t: 'Zdroj' }, { t: 'Návštěvy', num: 1 }, { t: 'Objednávky', num: 1 }, { t: 'Konverze', num: 1 }, { t: 'Objednáno', num: 1 }],
      m.sources.map(function (r) {
        return '<tr><td>' + esc(srcLabel(r.source)) + '</td><td class="num">' + num(r.visit) + '</td><td class="num">' + num(r.order) + '</td><td class="num">' + pct(r.order, r.visit) + '</td><td class="num">' + czk(r.rev) + '</td></tr>';
      }), 'Zatím žádné návštěvy.');
    table($('[data-campaigns]'), [{ t: 'Kampaň' }, { t: 'Návštěvy', num: 1 }, { t: 'Objednávky', num: 1 }, { t: 'Objednáno', num: 1 }],
      m.campaigns.map(function (r) {
        return '<tr><td>' + esc(r.campaign) + '</td><td class="num">' + num(r.visit) + '</td><td class="num">' + num(r.order) + '</td><td class="num">' + czk(r.rev) + '</td></tr>';
      }), 'Zatím žádné kampaně – použijte odkaz s označením kampaně.');
    var PAGE = { '/': 'Úvod / vouchery', '/o-zamku': 'O zámku', '/pokladna': 'Pokladna', '/obchodni-podminky': 'Obchodní podmínky', '/ochrana-osobnich-udaju': 'Ochrana osobních údajů', '/reklamace': 'Reklamace', jine: 'Ostatní' };
    table($('[data-pages]'), [{ t: 'Stránka' }, { t: 'Zobrazení', num: 1 }],
      m.pages.map(function (r) { return '<tr><td>' + esc(PAGE[r.page] || r.page) + '</td><td class="num">' + num(r.pv) + '</td></tr>'; }));
    var mi = d.config.meta || {};
    $('[data-meta-info]').innerHTML = '<p>Pixel (dataset) <strong>' + esc(mi.pixelId || '—') + '</strong> se na webu spouští jen po souhlasu s marketingovými cookies. Události: PageView, ViewContent, AddToCart, InitiateCheckout, AddPaymentInfo (odeslaná objednávka) a Purchase (až po zaplacení, jen ze serveru).</p>' +
      (mi.capi ? '<p>Conversions API: <strong>aktivní</strong> (stejné události ze serveru se stejným event_id).</p>' : '<div class="warn">Conversions API není aktivní – ve Vercelu chybí META_CAPI_TOKEN. Pixel v prohlížeči funguje i bez něj.</div>');
    $('[data-social]').innerHTML = d.config.social.meta
      ? '<p class="muted">Napojení na Meta je nastavené.</p>'
      : '<p class="muted">Statistiky samotných účtů (sledující, dosah příspěvků) lze doplnit napojením na Meta Graph API – je potřeba přístupový token stránky Facebook a propojený Instagram Business účet.</p>';
  }

  $('#meta-test-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var btn = this.querySelector('button');
    btn.disabled = true;
    action({ action: 'metaTest', code: $('[data-meta-code]').value }).then(function (r) {
      if (r.ok) flash(r.message); else flash(r.error || 'Odeslání se nezdařilo.', true);
    }).finally(function () { btn.disabled = false; });
  });

  /* UTM odkazy */
  var utmForm = $('#utm-form');
  function updateUtm() {
    var f = utmForm.elements;
    var camp = (f.camp.value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_-]+/g, '-').replace(/^-|-$/g, '');
    var page = f.page.value;
    var hash = '';
    if (page.indexOf('#') !== -1) { hash = page.slice(page.indexOf('#')); page = page.slice(0, page.indexOf('#')); }
    var medium = f.src.value === 'email' ? 'email' : 'social';
    f.out.value = location.origin + page + '?utm_source=' + f.src.value + '&utm_medium=' + medium + (camp ? '&utm_campaign=' + camp : '') + hash;
  }
  utmForm.addEventListener('input', updateUtm);
  updateUtm();
  $('#utm-copy').addEventListener('click', function () {
    var v = utmForm.elements.out.value;
    (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(function () { flash('Odkaz zkopírován.'); }).catch(function () { utmForm.elements.out.select(); });
  });

  /* ---------- Start ---------- */
  var initial = (location.hash || '').slice(1);
  if (TITLES[initial]) setTab(initial);
  load();
})();
