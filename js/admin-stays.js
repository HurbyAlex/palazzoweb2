/* ==========================================================================
   Administrace → Pobyty na vouchery
   Kalendář pokojů, seznam rezervací, kdo má jaký voucher, pokoje a nastavení
   (server: api/admin/stays.js, pravidla termínů: js/stay-rules.js)
   ========================================================================== */
(function () {
  'use strict';

  var A = window.PDE_ADMIN, R = window.PDE_STAY_RULES;
  var $ = A.$, $$ = A.$$, esc = A.esc, num = A.num;
  var S = null;                                    // data ze serveru
  var view = { sub: 'kalendar', days: 14, from: null };

  var TYPE = {
    'zamecky-pobyt': { short: 'Zámecký pobyt', letter: 'Z', cls: 'z' },
    'wellness-pobyt': { short: 'Wellness pobyt', letter: 'W', cls: 'w' },
    romantika: { short: 'Romantika', letter: 'R', cls: 'r' },
    hodnotovy: { short: 'Hodnotový', letter: 'H', cls: 'h' }
  };
  var ORDER = ['romantika', 'wellness-pobyt', 'zamecky-pobyt', 'hodnotovy'];
  var ROOM_TYPES = ['romantika', 'wellness-pobyt', 'zamecky-pobyt'];
  var LABEL = { new: 'Čeká na potvrzení', confirmed: 'Potvrzeno', done: 'Pobyt proběhl', cancelled: 'Zrušeno' };
  var BADGE = { new: 'pending', confirmed: 'paid', done: 'used', cancelled: 'cancelled' };
  var VSTATE = { free: 'Bez termínu', new: 'Čeká na potvrzení', confirmed: 'Potvrzený termín', used: 'Uplatněný', cancelled: 'Zrušený' };
  var VBADGE = { free: 'free', new: 'pending', confirmed: 'paid', used: 'used', cancelled: 'cancelled' };

  var today = function () { return new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' }); };
  var typeTag = function (t) { var x = TYPE[t] || { short: t, cls: 'h' }; return '<span class="st-type st-type--' + x.cls + '">' + esc(x.short) + '</span>'; };
  var badge = function (st) { return '<span class="badge badge--' + BADGE[st] + '">' + esc(LABEL[st]) + '</span>'; };
  var nights = function (b) { var o = []; for (var i = 0; i < (b.nights || 1); i++) o.push(R.addDays(b.date, i)); return o; };
  var leaves = function (b) { return R.addDays(b.date, b.nights || 1); };
  var live = function (b) { return b.status === 'new' || b.status === 'confirmed'; };
  var needsRoom = function (b) { return Boolean(b.room) || b.type !== 'hodnotovy'; };
  var room = function (id) { return S.config.rooms.find(function (r) { return r.id === id; }); };
  var roomName = function (id) { var r = id && room(id); return r ? r.name : ''; };
  var rooms = function () { return S.config.rooms.slice().sort(function (a, b) { return a.name.localeCompare(b.name, 'cs', { numeric: true }); }); };
  var surname = function (n) { var p = String(n || '').trim().split(/\s+/); return p[p.length - 1]; };
  var nightsText = function (n) { return n + (n === 1 ? ' noc' : n < 5 ? ' noci' : ' nocí'); };
  var test = function (b) { return b.test ? ' <span class="badge badge--cancelled">zkouška</span>' : ''; };

  /* ---------- Server ---------- */
  var queue = Promise.resolve();                   // úpravy jdou po jedné, ať se nepřepisují
  function put(r) {
    S = { notice: r.notice || (S && S.notice), config: r.config, open: r.open, stays: r.stays, vouchers: r.vouchers || (S && S.vouchers) || [] };
    render();
  }
  function load() {
    return A.api('/api/admin/stays').then(function (r) {
      if (!r.ok) { A.flash(r.error || 'Pobyty se nepodařilo načíst.', true); return; }
      put(r);
    }).catch(function () { /* přihlášení */ });
  }
  function act(body) {
    var run = function () {
      return A.api('/api/admin/stays', { body: body }).then(function (r) {
        if (r.ok) { put(r); return r; }
        if (r.needForce && confirm(r.error + '\n\nPřesto uložit?')) return act.now(Object.assign({}, body, { force: true }));
        A.flash(r.error || 'Uložení se nezdařilo.', true);
        return null;
      });
    };
    queue = queue.then(run, run);
    return queue;
  }
  act.now = function (body) {
    return A.api('/api/admin/stays', { body: body }).then(function (r) {
      if (r.ok) { put(r); return r; }
      A.flash(r.error || 'Uložení se nezdařilo.', true);
      return null;
    });
  };
  function said(r, text) {
    var m = r && r.result && r.result.mail;
    A.flash(text + (m ? (m.ok ? ' E-mail hostovi odeslán.' : ' E-mail se ale neodeslal: ' + m.error) : ''), Boolean(m && !m.ok));
  }

  /* ---------- Vykreslení ---------- */
  function render() {
    var waiting = S.stays.filter(function (b) { return b.status === 'new' && !b.test; }).length;
    var pill = $('[data-count-stays]');
    pill.textContent = waiting; pill.hidden = !waiting;
    if (A.state.tab !== 'pobyty') return;
    renderTop(waiting);
    renderCalendar();
    renderList();
    renderVouchers();
    renderSettings();
  }

  function vstate(v, b) {
    if (v.status === 'cancelled') return 'cancelled';
    if (v.status === 'used') return 'used';
    return b && live(b) ? b.status : b && b.status === 'done' ? 'used' : 'free';
  }
  function byCode() {
    var m = {};
    S.stays.forEach(function (b) { if (b.status !== 'cancelled' && !b.test) m[b.code] = b; });
    return m;
  }

  function renderTop(waiting) {
    var real = S.stays.filter(function (b) { return !b.test; });
    var map = byCode();
    var free = S.vouchers.filter(function (v) { return vstate(v, map[v.code]) === 'free'; }).length;
    var noRoom = S.stays.filter(function (b) { return live(b) && needsRoom(b) && !b.room; }).length;
    var confirmed = real.filter(function (b) { return b.status === 'confirmed'; }).length;
    $('[data-st-kpis]').innerHTML =
      A.kpi('Čeká na potvrzení', num(waiting), 'žádostí od hostů', true) +
      A.kpi('Potvrzené termíny', num(confirmed), 'nadcházející pobyty') +
      A.kpi('Bez pokoje', num(noRoom), 'zbývá rozdělit') +
      A.kpi('Vouchery bez termínu', num(free), 'z ' + num(S.vouchers.length) + ' prodaných');
    var past = S.stays.filter(function (b) { return b.status === 'confirmed' && leaves(b) <= today(); }).length;
    var box = $('[data-st-notice]');
    box.innerHTML = (S.open ? '' : '<div class="warn st-notice">Stránka pro hosty je zatím <strong>vypnutá</strong>' + (S.config.openFrom ? ', spustí se sama ' + R.format(S.config.openFrom) : '') + '. Zákazníci na ní zatím vidí jen telefon a e-mail, vy si ji můžete vyzkoušet. <a href="/uplatneni-voucheru" target="_blank" rel="noopener">Otevřít náhled ↗</a></div>') +
      (past ? '<div class="warn st-notice">Potvrzené pobyty, které už skončily: <strong>' + num(past) + '</strong>. <button type="button" class="a-btn" data-st-finish>Označit jejich vouchery jako uplatněné</button></div>' : '');
    $$('[data-st-sub]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-st-sub') === view.sub); });
    $$('[data-st-view]').forEach(function (p) { p.hidden = p.getAttribute('data-st-view') !== view.sub; });
  }

  /* ---------- Kalendář pokojů ---------- */
  function startDay() {
    if (view.from) return view.from;
    var t = today() > R.FROM ? today() : R.FROM;
    var next = S.stays.filter(function (b) { return live(b) && b.date >= today(); }).map(function (b) { return b.date; }).sort()[0];
    return next || t;
  }
  function chip(b, showRoom) {
    var t = TYPE[b.type] || TYPE.hodnotovy;
    return '<button type="button"' + (live(b) ? ' draggable="true"' : '') + ' class="st-chip st-chip--' + t.cls + ' is-' + b.status + '" data-stay="' + esc(b.id) + '" title="' +
      esc(b.guest.name + ' · ' + t.short + ' · ' + LABEL[b.status] + (b.nights > 1 ? ' · ' + nightsText(b.nights) : '') + (showRoom && b.room ? ' · ' + roomName(b.room) : '')) + '"><b>' + t.letter + '</b> ' + esc(surname(b.guest.name)) + '</button>';
  }
  function blockAt(day, id) { return S.config.blocks.find(function (x) { return day >= x.from && day <= x.to && (id ? x.room === id : !x.room); }); }

  function renderCalendar() {
    var from = startDay(), days = [];
    for (var i = 0; i < view.days; i++) days.push(R.addDays(from, i));
    var at = {}, loose = {};
    S.stays.forEach(function (b) {
      if (b.status === 'cancelled') return;
      nights(b).forEach(function (d) {
        if (b.room) at[b.room + d] = b;
        else (loose[d] = loose[d] || []).push(b);
      });
    });
    var active = rooms().filter(function (r) { return r.active || days.some(function (d) { return at[r.id + d]; }); });
    var cls = function (d) {
      var w = R.weekday(d, true);
      return (w === 'so' || w === 'ne' ? ' is-weekend' : '') + (R.holiday(d) || blockAt(d) ? ' is-holiday' : '') + (!R.inPeriod(d) ? ' is-out' : '') + (d === today() ? ' is-today' : '');
    };
    var head = '<tr><th class="occ__room">Pokoj</th>' + days.map(function (d) {
      var h = R.holiday(d) || (blockAt(d) ? 'Zavřeno' + (blockAt(d).reason ? ': ' + blockAt(d).reason : '') : '');
      return '<th class="' + cls(d) + '"' + (h ? ' title="' + esc(h) + '"' : '') + '><span>' + R.weekday(d, true) + '</span> ' + Number(d.slice(8)) + '. ' + Number(d.slice(5, 7)) + '.' + (h ? '<small>' + (R.holiday(d) ? 'svátek' : 'zavřeno') + '</small>' : '') + '</th>';
    }).join('') + '</tr>';
    var top = '<tr class="occ__loose"><th class="occ__room">Bez pokoje</th>' + days.map(function (d) {
      return '<td class="' + cls(d) + '" data-room="" data-day="' + d + '">' + (loose[d] || []).map(function (b) { return chip(b); }).join('') + '</td>';
    }).join('') + '</tr>';
    var body = active.map(function (r) {
      return '<tr><th class="occ__room" title="' + esc([r.note, r.types.length ? 'jen ' + r.types.map(function (t) { return TYPE[t].short; }).join(', ') : ''].filter(Boolean).join(' · ')) + '">' + esc(r.name) +
        (r.types.length ? ' <span class="occ__types">' + r.types.map(function (t) { return '<i class="st-dot st-dot--' + TYPE[t].cls + '"></i>'; }).join('') + '</span>' : '') + '</th>' +
        days.map(function (d) {
          var b = at[r.id + d], bl = blockAt(d, r.id);
          return '<td class="' + cls(d) + (bl && !b ? ' is-blocked' : '') + '"' + (bl ? ' title="' + esc('Blokováno' + (bl.reason ? ': ' + bl.reason : '')) + '"' : '') + ' data-room="' + esc(r.id) + '" data-day="' + d + '">' + (b ? chip(b) : '') + '</td>';
        }).join('') + '</tr>';
    }).join('');
    var free = '<tr class="occ__free"><th class="occ__room">Volné pokoje</th>' + days.map(function (d) {
      var n = blockAt(d) ? 0 : active.filter(function (r) { return r.active && !at[r.id + d] && !blockAt(d, r.id); }).length - (loose[d] || []).filter(needsRoom).length;
      return '<td class="' + cls(d) + (n < 0 ? ' is-over' : '') + '">' + n + '</td>';
    }).join('') + '</tr>';
    var el = $('[data-st-cal]');
    el.className = 'occ occ--' + view.days;
    el.innerHTML = '<thead>' + head + '</thead><tbody>' + top + free + body + '</tbody>';
    renderAgenda(days, at, loose, active);
    $('[data-st-range]').textContent = R.format(days[0]) + ' – ' + R.format(days[days.length - 1]);
    $('[data-st-date]').value = days[0];
    $$('[data-st-days]').forEach(function (b) { b.classList.toggle('is-active', Number(b.getAttribute('data-st-days')) === view.days); });
    $('[data-st-legend]').innerHTML = ORDER.map(function (t) { return '<span><i class="st-dot st-dot--' + TYPE[t].cls + '"></i> ' + TYPE[t].letter + ' = ' + esc(TYPE[t].short) + '</span>'; }).join('') +
      '<span><i class="st-dot st-dot--dash"></i> čárkovaně = čeká na potvrzení</span>';
  }

  /* Přehled po dnech – na mobilu místo tabulky pokojů */
  function renderAgenda(days, at, loose, active) {
    $('[data-st-agenda]').innerHTML = days.map(function (d) {
      var here = (loose[d] || []).concat(active.map(function (r) { return at[r.id + d]; }).filter(Boolean));
      var closed = blockAt(d), holiday = R.holiday(d);
      var free = closed ? 0 : active.filter(function (r) { return r.active && !at[r.id + d] && !blockAt(d, r.id); }).length - (loose[d] || []).filter(needsRoom).length;
      var tag = holiday ? holiday : closed ? 'Zavřeno' + (closed.reason ? ': ' + closed.reason : '') : '';
      return '<section class="ag' + (here.length ? '' : ' ag--empty') + (tag ? ' ag--off' : '') + (d === today() ? ' ag--today' : '') + '"><header><h3>' + R.weekday(d, true) + ' ' + Number(d.slice(8)) + '. ' + Number(d.slice(5, 7)) + '.</h3>' +
        '<p>' + (tag ? '<em>' + esc(tag) + '</em>' : '<span' + (free < 0 ? ' class="st-miss"' : '') + '>' + (free < 0 ? 'chybí pokoje: ' + num(-free) : 'volné pokoje: ' + num(free)) + '</span>') + '</p>' +
        '<button type="button" class="a-btn a-btn--icon" data-ag-new="' + d + '" aria-label="Zapsat termín na ' + R.format(d) + '">+</button></header>' +
        here.map(function (b) {
          var t = TYPE[b.type] || TYPE.hodnotovy;
          return '<button type="button" class="ag__guest ag__guest--' + t.cls + ' is-' + b.status + '" data-stay="' + esc(b.id) + '"><strong>' + esc(b.guest.name) + '</strong><span class="ag__room' + (b.room || !needsRoom(b) ? '' : ' st-miss') + '">' + esc(b.room ? roomName(b.room) : needsRoom(b) ? 'bez pokoje' : '') + '</span><small>' + esc(t.short) + (b.date !== d ? ' · další noc' : '') + (b.status === 'new' ? ' · <b>čeká na potvrzení</b>' : b.status === 'done' ? ' · pobyt proběhl' : '') + (b.test ? ' · zkouška' : '') + '</small></button>';
        }).join('') + '</section>';
    }).join('');
  }
  $('[data-st-agenda]').addEventListener('click', function (e) {
    var g = e.target.closest('[data-stay]'), n = e.target.closest('[data-ag-new]');
    if (g) openStay(g.getAttribute('data-stay'));
    else if (n) openNew({ date: n.getAttribute('data-ag-new') });
  });

  /* Přetažení hosta do pokoje */
  var drag = null;
  var cal = $('[data-st-cal]');
  cal.addEventListener('dragstart', function (e) {
    var c = e.target.closest('[data-stay]');
    if (!c) return;
    drag = S.stays.find(function (b) { return b.id === c.getAttribute('data-stay'); });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag.id);
  });
  cal.addEventListener('dragover', function (e) {
    var td = e.target.closest('td[data-day]');
    if (!td || !drag || !live(drag)) return;
    e.preventDefault();
    $$('.is-drop', cal).forEach(function (x) { if (x !== td) x.classList.remove('is-drop'); });
    td.classList.add('is-drop');
  });
  cal.addEventListener('dragend', function () { drag = null; $$('.is-drop', cal).forEach(function (x) { x.classList.remove('is-drop'); }); });
  cal.addEventListener('drop', function (e) {
    var td = e.target.closest('td[data-day]');
    if (!td || !drag) return;
    e.preventDefault();
    var b = drag, day = td.getAttribute('data-day'), id = td.getAttribute('data-room') || null, patch = { room: id };
    drag = null;
    if (nights(b).indexOf(day) < 0) {
      if (!confirm('Přesunout termín hosta ' + b.guest.name + ' z ' + R.format(b.date) + ' na ' + R.format(day) + '?\nHostovi se tím nic neodešle, potvrzení mu můžete poslat z detailu.')) { renderCalendar(); return; }
      patch.date = day;
    } else if (id === (b.room || null)) { renderCalendar(); return; }
    act({ action: 'update', id: b.id, patch: patch }).then(function (r) { if (r) A.flash(id ? b.guest.name + ': ' + roomName(id) + '.' : b.guest.name + ' je zatím bez pokoje.'); });
  });
  cal.addEventListener('click', function (e) {
    var c = e.target.closest('[data-stay]');
    if (c) { openStay(c.getAttribute('data-stay')); return; }
    var td = e.target.closest('td[data-room]');
    if (td && td.getAttribute('data-room')) openNew({ date: td.getAttribute('data-day'), room: td.getAttribute('data-room') });
  });
  $('[data-st-prev]').addEventListener('click', function () { view.from = R.addDays(startDay(), -Math.min(view.days, 28)); renderCalendar(); });
  $('[data-st-next]').addEventListener('click', function () { view.from = R.addDays(startDay(), Math.min(view.days, 28)); renderCalendar(); });
  $('[data-st-date]').addEventListener('change', function () { if (R.isDay(this.value)) { view.from = this.value; renderCalendar(); } });
  $$('[data-st-days]').forEach(function (b) { b.addEventListener('click', function () { view.from = startDay(); view.days = Number(b.getAttribute('data-st-days')); renderCalendar(); }); });
  $('[data-st-auto]').addEventListener('click', function () {
    var n = S.stays.filter(function (b) { return live(b) && needsRoom(b) && !b.room; }).length;
    if (!n) { A.flash('Všichni hosté už mají pokoj.'); return; }
    if (!confirm('Bez pokoje: ' + n + '. Rozdělit hosty do volných pokojů? Přiřazení pak můžete ručně změnit.')) return;
    act({ action: 'autoAssign' }).then(function (r) {
      if (!r) return;
      var f = r.result.failed;
      A.flash('Rozděleno: ' + r.result.assigned + '.' + (f.length ? ' Nevešli se: ' + f.map(function (x) { return x.name + ' (' + R.format(x.date) + ')'; }).join(', ') : ''), f.length > 0);
    });
  });

  /* ---------- Seznam rezervací ---------- */
  function filtered() {
    var q = A.plain($('[data-st-search]').value.trim()), st = $('[data-st-fstatus]').value, ty = $('[data-st-ftype]').value;
    return S.stays.filter(function (b) {
      if (st === 'live' ? !live(b) : st === 'noroom' ? !(live(b) && needsRoom(b) && !b.room) : st && b.status !== st) return false;
      if (ty && b.type !== ty) return false;
      return !q || A.plain([b.guest.name, b.guest.email, b.guest.phone, b.code, b.id, b.order, roomName(b.room), b.note, b.internal].join(' ')).indexOf(q) !== -1;
    }).sort(function (a, b) { return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt); });
  }
  function renderList() {
    var list = filtered();
    $('[data-st-sum]').innerHTML = 'Zobrazeno <strong>' + num(list.length) + '</strong> z ' + num(S.stays.length) + ' rezervací.';
    A.table($('[data-st-list]'), [{ t: 'Příjezd' }, { t: 'Host' }, { t: 'Voucher' }, { t: 'Pokoj' }, { t: 'Stav' }, { t: 'Poznámka' }], list.map(function (b) {
      return '<tr data-stay="' + esc(b.id) + '"><td><strong>' + R.weekday(b.date, true) + ' ' + R.format(b.date) + '</strong>' + (b.nights > 1 ? '<br><span class="muted">' + nightsText(b.nights) + '</span>' : '') + '</td>' +
        '<td>' + esc(b.guest.name) + test(b) + '<br><span class="muted">' + esc([b.guest.phone, b.guest.email].filter(Boolean).join(' · ')) + '</span></td>' +
        '<td>' + typeTag(b.type) + '<br><span class="muted">' + esc(b.code) + '</span></td>' +
        '<td>' + (b.room ? esc(roomName(b.room)) : live(b) && needsRoom(b) ? '<span class="st-miss">bez pokoje</span>' : '—') + '</td><td>' + badge(b.status) + '</td>' +
        '<td>' + esc(b.note || '') + (b.internal ? (b.note ? '<br>' : '') + '<span class="muted">Hotel: ' + esc(b.internal) + '</span>' : '') + '</td></tr>';
    }), S.stays.length ? 'Nic neodpovídá filtru.' : 'Zatím žádné rezervace.');
  }
  ['[data-st-search]', '[data-st-fstatus]', '[data-st-ftype]'].forEach(function (s) { $(s).addEventListener('input', renderList); });
  $('[data-st-list]').addEventListener('click', function (e) { var tr = e.target.closest('[data-stay]'); if (tr) openStay(tr.getAttribute('data-stay')); });
  $('#st-csv').addEventListener('click', function () {
    var rows = [['Příjezd', 'Odjezd', 'Nocí', 'Pokoj', 'Typ voucheru', 'Kód', 'Host', 'E-mail', 'Telefon', 'Stav', 'Poznámka hosta', 'Poznámka hotelu', 'Rezervace']];
    filtered().forEach(function (b) { rows.push([R.format(b.date), R.format(leaves(b)), b.nights || 1, roomName(b.room), (TYPE[b.type] || {}).short || b.type, b.code, b.guest.name, b.guest.email, b.guest.phone, LABEL[b.status], b.note || '', b.internal || '', b.id]); });
    A.downloadCsv(rows, 'pobyty-' + today() + '.csv');
  });

  /* ---------- Kdo má jaký voucher ---------- */
  function vfiltered() {
    var q = A.plain($('[data-sv-search]').value.trim()), ty = $('[data-sv-type]').value, st = $('[data-sv-state]').value, map = byCode();
    return S.vouchers.map(function (v) { var b = map[v.code]; return { v: v, b: b, s: vstate(v, b) }; }).filter(function (x) {
      if (ty && x.v.type !== ty) return false;
      if (st && x.s !== st) return false;
      return !q || A.plain([x.v.code, x.v.recipient, x.v.buyer, x.v.email, x.v.phone, x.v.order, x.b && x.b.guest.name].join(' ')).indexOf(q) !== -1;
    }).sort(function (a, b) { return ORDER.indexOf(a.v.type) - ORDER.indexOf(b.v.type) || (a.v.recipient || a.v.buyer).localeCompare(b.v.recipient || b.v.buyer, 'cs'); });
  }
  function renderVouchers() {
    var map = byCode(), sum = {};
    ORDER.forEach(function (t) { sum[t] = { all: 0, free: 0, new: 0, confirmed: 0, used: 0, cancelled: 0 }; });
    S.vouchers.forEach(function (v) { var s = sum[v.type]; if (s) { s.all++; s[vstate(v, map[v.code])]++; } });
    var total = { all: 0, free: 0, new: 0, confirmed: 0, used: 0, cancelled: 0 };
    A.table($('[data-sv-sum]'), [{ t: 'Typ voucheru' }, { t: 'Prodáno', num: 1 }, { t: 'Bez termínu', num: 1 }, { t: 'Čeká', num: 1 }, { t: 'Potvrzeno', num: 1 }, { t: 'Uplatněno', num: 1 }, { t: 'Zrušeno', num: 1 }],
      ORDER.map(function (t) {
        var s = sum[t];
        Object.keys(total).forEach(function (k) { total[k] += s[k]; });
        return '<tr data-sv-pick="' + t + '"><td>' + typeTag(t) + '</td>' + ['all', 'free', 'new', 'confirmed', 'used', 'cancelled'].map(function (k) { return '<td class="num">' + num(s[k]) + '</td>'; }).join('') + '</tr>';
      }).concat('<tr class="sum-row"><td>Celkem</td>' + ['all', 'free', 'new', 'confirmed', 'used', 'cancelled'].map(function (k) { return '<td class="num">' + num(total[k]) + '</td>'; }).join('') + '</tr>'));
    var list = vfiltered();
    $('[data-sv-count]').innerHTML = 'Zobrazeno <strong>' + num(list.length) + '</strong> z ' + num(S.vouchers.length) + ' voucherů.';
    A.table($('[data-sv-list]'), [{ t: 'Typ' }, { t: 'Pro koho' }, { t: 'Koupil' }, { t: 'Kód' }, { t: 'Stav' }, { t: 'Termín a pokoj' }, { t: '' }], list.map(function (x) {
      var v = x.v, b = x.b;
      return '<tr><td>' + typeTag(v.type) + (v.type === 'hodnotovy' ? '<br><span class="muted">' + A.czk(v.value) + '</span>' : '') + '</td>' +
        '<td>' + (v.recipient ? esc(v.recipient) : '<span class="muted">neuvedeno</span>') + '</td>' +
        '<td>' + esc(v.buyer || '—') + '<br><span class="muted">' + esc([v.phone, v.email].filter(Boolean).join(' · ')) + '</span></td>' +
        '<td><a class="code" target="_blank" rel="noopener" href="/api/admin/voucher-pdf?code=' + encodeURIComponent(v.code) + '">' + esc(v.code) + '</a></td>' +
        '<td><span class="badge badge--' + VBADGE[x.s] + '">' + VSTATE[x.s] + '</span></td>' +
        '<td>' + (b ? R.format(b.date) + '<br><span class="muted">' + esc(roomName(b.room) || (needsRoom(b) ? 'bez pokoje' : '')) + '</span>' : x.s === 'used' ? '<span class="muted">' + esc(v.usedNote || A.dt(v.usedAt)) + '</span>' : '—') + '</td>' +
        '<td>' + (b ? '<button type="button" class="a-btn" data-stay="' + esc(b.id) + '">Otevřít</button>' : x.s === 'free' ? '<button type="button" class="a-btn" data-sv-new="' + esc(v.code) + '">Zapsat termín</button>' : '') + '</td></tr>';
    }), 'Žádné vouchery.');
  }
  ['[data-sv-search]', '[data-sv-type]', '[data-sv-state]'].forEach(function (s) { $(s).addEventListener('input', renderVouchers); });
  $('[data-sv-sum]').addEventListener('click', function (e) { var tr = e.target.closest('[data-sv-pick]'); if (tr) { $('[data-sv-type]').value = tr.getAttribute('data-sv-pick'); renderVouchers(); } });
  $('[data-sv-list]').addEventListener('click', function (e) {
    var o = e.target.closest('[data-stay]'), n = e.target.closest('[data-sv-new]');
    if (o) openStay(o.getAttribute('data-stay'));
    else if (n) openNew({ code: n.getAttribute('data-sv-new') });
  });
  $('#sv-csv').addEventListener('click', function () {
    var rows = [['Typ', 'Hodnota Kč', 'Kód', 'Pro koho', 'Koupil', 'E-mail', 'Telefon', 'Objednávka', 'Stav', 'Termín', 'Pokoj']];
    vfiltered().forEach(function (x) { rows.push([(TYPE[x.v.type] || {}).short || x.v.type, x.v.value, x.v.code, x.v.recipient, x.v.buyer, x.v.email, x.v.phone, x.v.order, VSTATE[x.s], x.b ? R.format(x.b.date) : '', x.b ? roomName(x.b.room) : '']); });
    A.downloadCsv(rows, 'kdo-ma-jaky-voucher-' + today() + '.csv');
  });

  /* ---------- Detail rezervace ---------- */
  function roomOptions(date, n, selected, selfId, type) {
    var days = R.isDay(date) ? nights({ date: date, nights: n }) : [];
    return '<option value="">bez pokoje</option>' + rooms().filter(function (r) { return r.active || r.id === selected; }).map(function (r) {
      var clash = S.stays.find(function (b) { return b.id !== selfId && b.status !== 'cancelled' && b.room === r.id && nights(b).some(function (d) { return days.indexOf(d) >= 0; }); });
      var bl = days.some(function (d) { return blockAt(d, r.id); });
      var note = clash ? ' – obsazeno: ' + surname(clash.guest.name) : bl ? ' – blokováno' : type && type !== 'hodnotovy' && r.types.length && r.types.indexOf(type) < 0 ? ' – pro jiný voucher' : r.note ? ' – ' + r.note : '';
      return '<option value="' + esc(r.id) + '"' + (r.id === selected ? ' selected' : '') + (clash ? ' disabled' : '') + '>' + esc(r.name + note) + '</option>';
    }).join('');
  }
  var fld = function (label, inner, full) { return '<label' + (full ? ' class="full"' : '') + '><span>' + label + '</span>' + inner + '</label>'; };
  function formFields(b) {
    return '<div class="st-form">' +
      fld('Příjezd', '<input type="date" name="date" value="' + esc(b.date || '') + '" min="' + R.FROM + '" max="' + R.TO + '" required>') +
      fld('Počet nocí', '<input type="number" name="nights" min="1" max="14" value="' + (b.nights || 1) + '">') +
      fld('Pokoj', '<select name="room">' + roomOptions(b.date, b.nights || 1, b.room, b.id, b.type) + '</select>') +
      fld('Host', '<input name="name" maxlength="120" value="' + esc(b.guest.name || '') + '" required>') +
      fld('E-mail', '<input name="email" type="email" maxlength="200" value="' + esc(b.guest.email || '') + '">') +
      fld('Telefon', '<input name="phone" maxlength="30" value="' + esc(b.guest.phone || '') + '">') +
      fld('Poznámka hotelu (host ji nevidí)', '<textarea name="internal" rows="2" maxlength="1000">' + esc(b.internal || '') + '</textarea>', true) + '</div>';
  }
  function readForm(f) {
    var e = f.elements;
    return { date: e.date.value, nights: Number(e.nights.value) || 1, room: e.room.value || null, guest: { name: e.name.value, email: e.email.value, phone: e.phone.value }, internal: e.internal.value };
  }
  function openModal(html) { $('[data-modal-body]').innerHTML = html; A.modal.hidden = false; return $('[data-modal-body]'); }
  function hint(date) {
    if (!R.isDay(date)) return '';
    var h = R.holiday(date);
    return !R.inPeriod(date) ? 'Mimo platnost voucherů (1. 7. 2027 – 31. 12. 2028).' : h ? h + ' – podle podmínek voucher uplatnit nejde.' : blockAt(date) ? 'V nastavení máte tento den zavřeno.' : '';
  }
  function wireDate(f, id, typeOf) {
    var up = function () {
      f.elements.room.innerHTML = roomOptions(f.elements.date.value, Number(f.elements.nights.value) || 1, f.elements.room.value, id, typeOf());
      $('[data-st-hint]', f).textContent = hint(f.elements.date.value);
    };
    f.elements.date.addEventListener('change', up);
    f.elements.nights.addEventListener('change', up);
    up();
    return up;
  }

  function openStay(id) {
    var b = S.stays.find(function (x) { return x.id === id; });
    if (!b) return;
    var editable = live(b);
    var html = '<div class="detail-head"><h2 id="modal-title">' + esc(b.guest.name) + '</h2>' + badge(b.status) + typeTag(b.type) + test(b) + '</div>' +
      '<dl class="dl"><dt>Termín</dt><dd><strong>' + R.long(b.date) + '</strong> – ' + R.long(leaves(b)) + (b.nights > 1 ? ' (' + nightsText(b.nights) + ')' : '') + '</dd>' +
      '<dt>Voucher</dt><dd>' + esc(b.voucherName) + '<br><span class="code">' + esc(b.code) + '</span>' + (b.order ? ' <button type="button" class="link-btn" data-st-order="' + esc(b.order) + '">objednávka ' + esc(b.order) + '</button>' : '') + '</dd>' +
      (b.note ? '<dt>Poznámka hosta</dt><dd>' + esc(b.note).replace(/\n/g, '<br>') + '</dd>' : '') +
      (editable ? '' : '<dt>Pokoj</dt><dd>' + esc(roomName(b.room) || '—') + '</dd><dt>Kontakt</dt><dd>' + esc([b.guest.phone, b.guest.email].filter(Boolean).join(' · ') || '—') + '</dd>' + (b.cancelReason ? '<dt>Důvod zrušení</dt><dd>' + esc(b.cancelReason) + '</dd>' : '')) + '</dl>' +
      '<form data-st-edit>' + (editable ? formFields(b) + '<p class="st-hint" data-st-hint></p>' : '') +
      (editable ? '<label class="st-form__msg"><span>Zpráva hostovi do e-mailu (nepovinné)</span><textarea name="message" rows="2" maxlength="1000"></textarea></label>' +
        '<label class="st-check"><input type="checkbox" name="mail"' + (b.guest.email ? ' checked' : '') + '> Při potvrzení nebo zrušení poslat hostovi e-mail</label>' : '') +
      '<div class="actions">' +
        (b.status === 'new' ? '<button type="button" class="a-btn a-btn--green" data-st-do="confirmed">Potvrdit termín</button>' : '') +
        (b.status === 'confirmed' ? '<button type="button" class="a-btn a-btn--green" data-st-do="done">Pobyt proběhl, uplatnit voucher</button>' : '') +
        (editable ? '<button type="submit" class="a-btn a-btn--gold">Uložit změny</button>' : '') +
        (b.status === 'confirmed' ? '<button type="button" class="a-btn" data-st-do="resend">Uložit a poslat nové potvrzení</button>' : '') +
        (b.status === 'done' ? '<button type="button" class="a-btn" data-st-do="confirmed">Vrátit mezi potvrzené</button>' : '') +
        (b.status === 'cancelled' ? '<button type="button" class="a-btn" data-st-do="new">Obnovit rezervaci</button>' : '') +
        (editable ? '<button type="button" class="a-btn a-btn--danger" data-st-do="cancelled">' + (b.status === 'new' ? 'Odmítnout' : 'Zrušit rezervaci') + '</button>' : '') +
        (b.status === 'cancelled' || b.test ? '<button type="button" class="a-btn a-btn--danger" data-st-do="delete">Smazat</button>' : '') +
      '</div></form><h3>Historie</h3><ul class="history">' + (b.history || []).slice().reverse().map(function (h) {
        return '<li><time>' + esc(A.dt(h.at)) + '</time>' + esc(h.text) + ' <span class="muted">(' + esc(h.by) + ')</span></li>';
      }).join('') + '</ul>';
    var box = openModal(html), f = $('[data-st-edit]', box);
    if (editable) wireDate(f, b.id, function () { return b.type; });
    var ord = $('[data-st-order]', box);
    if (ord) ord.addEventListener('click', function () { A.openOrder(ord.getAttribute('data-st-order')); });

    var changed = function () {
      var p = readForm(f);
      return JSON.stringify([p.date, p.nights, p.room, p.guest, p.internal]) !== JSON.stringify([b.date, b.nights || 1, b.room || null, { name: b.guest.name, email: b.guest.email, phone: b.guest.phone }, b.internal || '']);
    };
    var saveFirst = function () { return editable && changed() ? act({ action: 'update', id: b.id, patch: readForm(f) }) : Promise.resolve({}); };
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      act({ action: 'update', id: b.id, patch: readForm(f) }).then(function (r) { if (r) { A.closeModal(); said(r, 'Uloženo.'); } });
    });
    $$('[data-st-do]', box).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var what = btn.getAttribute('data-st-do');
        var msg = f.elements.message ? f.elements.message.value.trim() : '', mail = Boolean(f.elements.mail && f.elements.mail.checked);
        if (what === 'delete' && !confirm('Smazat rezervaci ' + b.id + '? Tuto akci nelze vrátit.')) return;
        if (what === 'done' && !confirm('Označit voucher ' + b.code + ' jako uplatněný? Znovu už použít nepůjde.')) return;
        if (what === 'cancelled' && !confirm((b.status === 'new' ? 'Odmítnout žádost' : 'Zrušit rezervaci') + ' (' + b.guest.name + ', ' + R.format(b.date) + ')? Voucher zůstane platný pro jiný termín.' + (mail ? '\nHostovi odejde e-mail.' : '\nHostovi se nic neodešle.'))) return;
        btn.disabled = true;
        var run = what === 'delete' ? act({ action: 'delete', id: b.id })
          : what === 'resend' ? act({ action: 'update', id: b.id, patch: readForm(f), sendEmail: true, message: msg })
          : what === 'cancelled' ? act({ action: 'status', id: b.id, status: what, sendEmail: mail, message: msg })
          : saveFirst().then(function (r) { return r && act({ action: 'status', id: b.id, status: what, sendEmail: what === 'confirmed' && b.status === 'new' && mail, message: msg }); });
        run.then(function (r) {
          btn.disabled = false;
          if (!r) return;
          A.closeModal();
          said(r, { confirmed: 'Termín potvrzen.', done: 'Voucher označen jako uplatněný.', cancelled: 'Rezervace zrušena, voucher je znovu volný.', new: 'Rezervace obnovena.', delete: 'Smazáno.', resend: 'Uloženo.' }[what]);
        });
      });
    });
  }

  /* ---------- Nový termín (host zavolal nebo napsal) ---------- */
  function openNew(pre) {
    pre = pre || {};
    var map = byCode();
    var free = S.vouchers.filter(function (v) { return vstate(v, map[v.code]) === 'free'; });
    var box = openModal('<div class="detail-head"><h2 id="modal-title">Zapsat termín</h2></div>' +
      '<p class="muted">Pro hosty, kteří si termín domluvili po telefonu nebo e-mailem. Vyberte voucher podle kódu nebo jména.</p>' +
      '<form data-st-new><div class="st-form">' + fld('Voucher', '<input name="code" list="st-codes" autocomplete="off" placeholder="PDE-XXXX-XXXX nebo jméno" value="' + esc(pre.code || '') + '" required>', true) + '</div>' +
      '<datalist id="st-codes">' + free.map(function (v) { return '<option value="' + esc(v.code) + '">' + esc((TYPE[v.type] || {}).short + ' · ' + [v.recipient, v.buyer].filter(Boolean).join(' / ')) + '</option>'; }).join('') + '</datalist>' +
      '<p data-st-found class="st-hint"></p>' + formFields({ date: pre.date, room: pre.room, guest: {} }) + '<p class="st-hint" data-st-hint></p>' +
      '<label class="st-check"><input type="checkbox" name="confirmed" checked> Rovnou potvrdit</label>' +
      '<label class="st-check"><input type="checkbox" name="mail" checked> Poslat hostovi potvrzení e-mailem</label>' +
      '<div class="actions"><button type="submit" class="a-btn a-btn--green">Uložit termín</button></div></form>');
    var f = $('[data-st-new]', box), v = null;
    var up = wireDate(f, '', function () { return v && v.type; });
    var pick = function () {
      var c = f.elements.code.value.toUpperCase().trim();
      v = S.vouchers.find(function (x) { return x.code === c; }) || null;
      var used = v && vstate(v, map[v.code]);
      $('[data-st-found]', box).innerHTML = v ? typeTag(v.type) + ' ' + esc(v.recipient ? 'pro ' + v.recipient + ', ' : '') + 'kupující ' + esc(v.buyer) + (used !== 'free' ? ' <strong>– ' + VSTATE[used].toLowerCase() + '</strong>' : '') : '';
      if (v) {
        if (!f.elements.name.value) f.elements.name.value = v.recipient || v.buyer;
        if (!f.elements.email.value) f.elements.email.value = v.email;
        if (!f.elements.phone.value) f.elements.phone.value = v.phone;
      }
      up();
    };
    f.elements.code.addEventListener('input', pick);
    if (pre.code) pick();
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('button[type=submit]', f);
      btn.disabled = true;
      act(Object.assign({ action: 'create', code: f.elements.code.value, confirmed: f.elements.confirmed.checked, sendEmail: f.elements.mail.checked && Boolean(f.elements.email.value) }, readForm(f))).then(function (r) {
        btn.disabled = false;
        if (r) { A.closeModal(); said(r, 'Termín zapsán.'); }
      });
    });
    (pre.code ? f.elements.date : f.elements.code).focus();
  }
  $$('[data-st-add]').forEach(function (b) { b.addEventListener('click', function () { openNew(); }); });

  /* ---------- Pokoje a nastavení ---------- */
  function renderSettings() {
    var c = S.config, form = $('#st-settings');
    $('[data-st-open]').textContent = S.open ? 'Vypnout pro zákazníky' : c.openFrom ? 'Spustit už teď' : 'Spustit pro zákazníky';
    $('[data-st-open]').className = 'a-btn ' + (S.open ? 'a-btn--danger' : 'a-btn--green');
    $('[data-st-openinfo]').innerHTML = S.open
      ? '<strong>Spuštěno.</strong> Hosté si termín vyberou na stránce <a href="/uplatneni-voucheru" target="_blank" rel="noopener">palazzo-d-este.cz/uplatneni-voucheru</a>. ' + (c.auto ? 'Pokoj i potvrzení vyřídí systém sám a každé ráno po 7. hodině vám pošle přehled.' : 'Každou žádost potvrzujete vy.')
      : '<strong>' + (c.openFrom ? 'Zatím vypnuto, spustí se samo ' + R.format(c.openFrom) + '.' : 'Vypnuto.') + '</strong> Zákazníci na stránce <a href="/uplatneni-voucheru" target="_blank" rel="noopener">palazzo-d-este.cz/uplatneni-voucheru</a> vidí jen telefon a e-mail. Vy ji po přihlášení vidíte celou a můžete ji projít se zkušebním kódem.';
    renderMailing();
    var auto = $('#st-auto');
    auto.hidden = S.open;
    if (!auto.contains(document.activeElement)) auto.elements.openFrom.value = c.openFrom;
    if (!form.contains(document.activeElement)) { form.elements.minDays.value = c.minDays; form.elements.perDay.value = c.perDay === null ? '' : c.perDay; form.elements.auto.checked = c.auto; form.elements.changeDays.value = c.changeDays === null ? '' : c.changeDays; ROOM_TYPES.forEach(function (t) { form.elements[t].value = c.perType[t] === null ? '' : c.perType[t]; }); }
    var tbl = $('[data-st-rooms]');
    $('[data-st-roomcount]').textContent = num(c.rooms.filter(function (r) { return r.active; }).length);
    if (!tbl.contains(document.activeElement) || document.activeElement.tagName === 'BUTTON') {
      A.table(tbl, [{ t: 'Název nebo číslo' }, { t: 'Popis' }].concat(ROOM_TYPES.map(function (t) { return { t: TYPE[t].short }; }), [{ t: 'V provozu' }, { t: '' }]), rooms().map(function (r) {
        return '<tr data-room-row="' + esc(r.id) + '"' + (r.active ? '' : ' class="is-offroom"') + '><td><input name="name" maxlength="40" value="' + esc(r.name) + '" aria-label="Název pokoje"></td>' +
          '<td><input name="note" maxlength="120" value="' + esc(r.note) + '" placeholder="např. výhled do parku" aria-label="Popis pokoje ' + esc(r.name) + '"></td>' +
          ROOM_TYPES.map(function (t) { return '<td><input type="checkbox" name="type" value="' + t + '"' + (!r.types.length || r.types.indexOf(t) >= 0 ? ' checked' : '') + ' aria-label="' + esc(r.name + ': ' + TYPE[t].short) + '"></td>'; }).join('') +
          '<td><input type="checkbox" name="active"' + (r.active ? ' checked' : '') + ' aria-label="' + esc(r.name) + ' v provozu"></td>' +
          '<td><button type="button" class="link-btn" data-room-del="' + esc(r.id) + '">smazat</button></td></tr>';
      }), 'Zatím žádné pokoje.');
    }
    var sel = $('#st-block').elements.room, keep = sel.value;
    sel.innerHTML = '<option value="">Celý hotel</option>' + rooms().map(function (r) { return '<option value="' + esc(r.id) + '">' + esc(r.name) + '</option>'; }).join('');
    sel.value = keep;
    A.table($('[data-st-blocks]'), [{ t: 'Od' }, { t: 'Do' }, { t: 'Co' }, { t: 'Důvod' }, { t: '' }], c.blocks.map(function (x) {
      return '<tr><td>' + R.format(x.from) + '</td><td>' + R.format(x.to) + '</td><td>' + esc(x.room ? roomName(x.room) : 'Celý hotel') + '</td><td>' + esc(x.reason || '') + '</td><td><button type="button" class="link-btn" data-block-del="' + esc(x.id) + '">zrušit</button></td></tr>';
    }), 'Žádné další zavřené dny. Státní svátky a Vánoce (24.–26. 12.) jsou zavřené automaticky.');
  }
  /* E-mail kupujícím */
  function renderMailing() {
    var n = S.notice;
    if (!n) return;
    var wait = n.waitUntil && n.waitUntil > today() ? ' Dnešní limit e-mailů je vyčerpaný, pokračuje ' + R.format(n.waitUntil) + '.' : '';
    $('[data-sm-info]').innerHTML = {
      off: 'Zatím neodesláno. Dostane ho <strong>' + num(n.remaining) + '</strong> kupujících s ' + num(n.vouchers) + ' vouchery bez termínu, každý jednou.',
      running: '<strong>Rozesílá se.</strong> Odesláno ' + num(n.sent) + ', zbývá ' + num(n.remaining) + (n.perDay ? ' (nejvýš ' + num(n.perDay) + ' denně)' : '') + '. Chodí 8–20 h.' + wait,
      paused: '<strong>Pozastaveno.</strong> Odesláno ' + num(n.sent) + ', zbývá ' + num(n.remaining) + '.',
      done: '<strong>Hotovo.</strong> Odesláno ' + num(n.sent) + (n.finishedAt ? ', dokončeno ' + A.dt(n.finishedAt) : '') + '.'
    }[n.status] + (n.failed ? ' Nepodařilo se doručit: ' + num(n.failed) + '.' : '') + (n.error && n.status !== 'done' ? '<br><span class="st-miss">' + esc(n.error) + '</span>' : '');
    var m = $('[data-sm-missing]');
    m.hidden = !n.undelivered;
    m.innerHTML = 'Zaplacené objednávky, kterým voucher e-mailem neodešel: <strong>' + num(n.undelivered) + '</strong>. <button type="button" class="a-btn" data-sm-missing-go>Poslat vouchery teď</button>';
    $('[data-sm-start]').hidden = n.status === 'running' || !n.remaining;
    $('[data-sm-start]').textContent = n.status === 'paused' ? 'Pokračovat v rozesílání' : 'Rozeslat kupujícím';
    $('[data-sm-stop]').hidden = n.status !== 'running';
  }
  $('#sm-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var per = this.elements.perDay.value;
    if (!confirm('Rozeslat e-mail ' + num(S.notice.remaining) + ' kupujícím' + (per ? ', nejvýš ' + per + ' denně' : '') + '? Odeslané e-maily už nejde vzít zpět.')) return;
    act({ action: 'noticeStart', perDay: per ? Number(per) : null }).then(function (r) { if (r) A.flash('Rozesílání je spuštěné, první e-maily odejdou do 5 minut.'); });
  });
  $('[data-sm-stop]').addEventListener('click', function () { act({ action: 'noticeStop' }).then(function (r) { if (r) A.flash('Rozesílání je pozastavené.'); }); });
  $('[data-sm-test]').addEventListener('click', function () {
    var to = prompt('Kam ukázku poslat?', 'info@palazzo-d-este.cz');
    if (to) act({ action: 'noticeTest', to: to }).then(function (r) { if (r) A.flash('Ukázka odeslána na ' + r.result.to + '.'); });
  });
  $('[data-sm-missing]').addEventListener('click', function (e) {
    if (!e.target.closest('[data-sm-missing-go]')) return;
    act({ action: 'resendMissing' }).then(function (r) { if (r) A.flash(r.result.now && r.result.now.failed ? 'Resend teď e-mail odmítl, zkusí se to znovu samo.' : 'Vouchery odcházejí, zbytek do několika minut.', Boolean(r.result.now && r.result.now.failed)); });
  });

  $('[data-st-open]').addEventListener('click', function () {
    var on = !S.open;
    if (!confirm(on ? 'Spustit online rezervace? Každý s platným voucherem si pak bude moct na webu vybrat termín.' : 'Vypnout online rezervace? Zákazníci uvidí jen telefon a e-mail. Existující rezervace zůstanou.')) return;
    act({ action: 'settings', open: on }).then(function (r) { if (r) A.flash(on ? 'Online rezervace jsou spuštěné.' : 'Online rezervace jsou vypnuté.'); });
  });
  $('#st-auto').addEventListener('submit', function (e) {
    e.preventDefault();
    var day = this.elements.openFrom.value;
    if (day && day <= today() && !confirm('Datum už nastalo, rezervace se pro zákazníky spustí hned. Pokračovat?')) return;
    if (document.activeElement) document.activeElement.blur();
    act({ action: 'settings', openFrom: day }).then(function (r) { if (r) A.flash(!day ? 'Samy se rezervace nespustí, zapnete je ručně.' : S.open ? 'Online rezervace jsou spuštěné.' : 'Online rezervace se spustí samy ' + R.format(day) + '.'); });
  });
  $('#st-settings').addEventListener('submit', function (e) {
    e.preventDefault();
    if (document.activeElement) document.activeElement.blur();
    var el = this.elements;
    act({ action: 'settings', minDays: el.minDays.value, perDay: el.perDay.value, auto: el.auto.checked, changeDays: el.changeDays.value, perType: ROOM_TYPES.reduce(function (o, t) { o[t] = el[t].value; return o; }, {}) }).then(function (r) { if (r) A.flash('Uloženo.'); });
  });
  $('[data-st-rooms]').addEventListener('change', function (e) {
    var tr = e.target.closest('[data-room-row]');
    if (!tr) return;
    var types = $$('[name=type]', tr).filter(function (x) { return x.checked; }).map(function (x) { return x.value; });
    act({ action: 'roomSave', id: tr.getAttribute('data-room-row'), name: $('[name=name]', tr).value, note: $('[name=note]', tr).value, types: types, active: $('[name=active]', tr).checked }).then(function (r) {
      if (r) { A.flash('Pokoj uložen.'); return; }
      if (document.activeElement) document.activeElement.blur();
      renderSettings();
    });
  });
  $('[data-st-rooms]').addEventListener('click', function (e) {
    var b = e.target.closest('[data-room-del]');
    if (!b || !confirm('Smazat ' + roomName(b.getAttribute('data-room-del')) + '?')) return;
    act({ action: 'roomDelete', id: b.getAttribute('data-room-del') }).then(function (r) { if (r) A.flash('Pokoj smazán.'); });
  });
  $('#st-rooms-add').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = this;
    act({ action: 'roomsAdd', text: f.elements.text.value }).then(function (r) { if (r) { f.reset(); A.flash('Pokoje přidány.'); } });
  });
  $('#st-block').addEventListener('submit', function (e) {
    e.preventDefault();
    var f = this;
    act({ action: 'blockAdd', from: f.elements.from.value, to: f.elements.to.value || f.elements.from.value, room: f.elements.room.value, reason: f.elements.reason.value }).then(function (r) { if (r) { f.reset(); A.flash('Uloženo.'); } });
  });
  $('[data-st-blocks]').addEventListener('click', function (e) {
    var b = e.target.closest('[data-block-del]');
    if (b) act({ action: 'blockDelete', id: b.getAttribute('data-block-del') });
  });

  /* ---------- Záložky ---------- */
  $$('[data-st-sub]').forEach(function (b) { b.addEventListener('click', function () { view.sub = b.getAttribute('data-st-sub'); if (S) render(); }); });
  $('[data-st-notice]').addEventListener('click', function (e) {
    if (!e.target.closest('[data-st-finish]') || !confirm('Označit vouchery proběhlých pobytů jako uplatněné?')) return;
    act({ action: 'finishPast' }).then(function (r) { if (r) A.flash('Hotovo, uplatněných voucherů: ' + r.result.finished + '.'); });
  });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-stay-open]');
    if (!a) return;
    e.preventDefault();
    A.setTab('pobyty');
    if (S) openStay(a.getAttribute('data-stay-open'));
  });
  document.addEventListener('pde:data', load);     // po přihlášení, obnovení a každé změně v administraci
  document.addEventListener('pde:tab', function (e) { if (e.detail === 'pobyty' && S) render(); });
})();
