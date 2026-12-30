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
  var SRC = { facebook: 'Facebook', instagram: 'Instagram', audience: 'Meta Audience Network', messenger: 'Messenger', google: 'Google', seznam: 'Seznam', ai: 'AI asistenti (ChatGPT…)', tiktok: 'TikTok', youtube: 'YouTube', email: 'E-mail', direct: 'Přímý přístup', web: 'Jiný web', other: 'Ostatní' };
  var SRC_ALIAS = { fb: 'facebook', meta: 'facebook', ig: 'instagram', insta: 'instagram', an: 'audience', msg: 'messenger' };
  var srcLabel = function (s) {
    var k = String(s || '').toLowerCase();
    if (/chatgpt|openai|perplexity|claude|gemini|copilot/.test(k)) k = 'ai';
    return SRC[SRC_ALIAS[k] || k] || s || 'Přímý přístup';
  };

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
      renderDbError(d.dbError, d.config);
      maybeRestore(d);
      document.dispatchEvent(new CustomEvent('pde:data'));
      $('[data-updated]').textContent = 'Aktualizováno ' + new Date().toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
    }).catch(function () { /* přesměrováno na přihlášení */ });
  }
  $('#refresh').addEventListener('click', load);

  /* Doplnění objednávky z výpadku databáze: odkaz z e-mailu hotelu vede na /admin#obnovit=… */
  var restoring = false;
  function maybeRestore(d) {
    var m = /^#obnovit=(.+)$/.exec(location.hash || '');
    if (!m || restoring) return;
    if (d.dbError) { flash('Databáze zatím neodpovídá – odkaz z e-mailu otevřete znovu, až bude v pořádku.', true); return; }
    restoring = true;
    api('/api/admin/action', { body: { action: 'restoreOrder', token: m[1] } }).then(function (r) {
      restoring = false;
      if (!r.ok) { flash(r.error || 'Objednávku se nepodařilo doplnit.', true); return; }
      try { history.replaceState(null, '', location.pathname); } catch (e) { location.hash = ''; }
      flash(r.already ? 'Objednávka č. ' + r.number + ' už v administraci je.'
        : 'Objednávka č. ' + r.number + ' doplněna do administrace' + (r.paired ? ' a platba spárována.' : '. Platbu spáruje automatická kontrola Fio.'));
      if (!r.already) load();
    }).catch(function () { restoring = false; });
  }

  /* Nová databáze bez dat: načtení poslední zálohy a novějších objednávek z odeslaných e-mailů (api/admin/recover.js) */
  var recovering = false;
  function renderRecover(box) {
    box.innerHTML = '<strong>Nová databáze je připojená, chybí v ní ještě původní data.</strong>' +
      '<p>Nové objednávky se už ukládají. Kontrola plateb a rozesílání voucherů začne, až se načtou původní objednávky a platby.</p>' +
      '<p><button type="button" class="btn btn--green btn--sm" data-recover>Načíst objednávky, platby a vouchery</button> ' +
      '<label class="muted" style="margin-left:10px">nebo ze souboru zaloha-….json: <input type="file" accept=".json" data-recover-file></label></p>' +
      '<p data-recover-log class="muted"></p>';
    box.hidden = false;
    $('[data-recover]', box).addEventListener('click', function () { recover(box, null); });
    $('[data-recover-file]', box).addEventListener('change', function () {
      var f = this.files[0];
      if (f) f.text().then(function (t) { recover(box, JSON.parse(t)); }).catch(function () { flash('Soubor se nepodařilo přečíst.', true); });
    });
  }
  function recover(box, file) {
    var log = $('[data-recover-log]', box);
    var say = function (t) { log.textContent = t; };
    var step = function (body) {
      return api('/api/admin/recover', { body: body }).then(function (r) {
        if (!r.ok) throw new Error(r.error || 'Krok se nezdařil');
        return r;
      });
    };
    var scan, problems = [], added = {};
    recovering = true;
    $('[data-recover]', box).disabled = true;
    say('Hledám zálohu a novější objednávky v odeslaných e-mailech…');
    step({ step: 'scan' }).then(function (r) {
      scan = r;
      if (!file && !r.backup) throw new Error('V odeslaných e-mailech není denní záloha – nahrajte ji ze souboru.');
      say('Načítám zálohu…');
      return step(file ? { step: 'upload', backup: file } : { step: 'backup', id: r.backup.id });
    }).then(function (r) {
      var list = scan.emails.slice();
      var total = list.length;
      var next = function () {
        if (!list.length) return null;
        var part = list.splice(0, 12);
        say('Záloha: ' + r.result.inBackup.orders + ' objednávek. Doplňuji novější z e-mailů: ' + (total - list.length) + ' z ' + total + '…');
        return step({ step: 'emails', list: part }).then(function (x) {
          x.results.forEach(function (i) { if (i.problem) problems.push(i); if (i.state === 'doplněno') added[i.type] = (added[i.type] || 0) + 1; });
          return next();
        });
      };
      return next();
    }).then(function () {
      if (problems.length) {
        throw new Error('Nepodařilo se doplnit: ' + problems.map(function (i) { return i.type + ' ' + (i.vs || '') + ' (' + i.state + ')'; }).join(', ') + '. Kontrola plateb zůstává vypnutá.');
      }
      return step({ step: 'finish' });
    }).then(function (r) {
      recovering = false;
      flash('Hotovo: v databázi je ' + r.orders + ' objednávek a ' + r.vouchers + ' voucherů. Kontrola plateb běží.');
      return load();
    }).catch(function (e) {
      recovering = false;
      $('[data-recover]', box).disabled = false;
      say(e.message);
    });
  }

  /* Databáze neodpovídá – jasné upozornění místo prázdné administrace */
  function renderDbError(err, config) {
    var box = $('[data-dberror]');
    if (!box || recovering) return;
    if (!err && config && config.dbReady === false) { renderRecover(box); return; }
    if (!err) { box.hidden = true; box.innerHTML = ''; return; }
    var todo = {
      limit: 'Ve Vercelu otevřete Storage → databázi Upstash → <b>Open in Upstash</b> (nebo console.upstash.com) a zvyšte tarif / limit (Pay as you go nebo Fixed). Po navýšení se vše načte samo.',
      auth: 'Ve Vercelu zkontrolujte Storage → Upstash, že je databáze připojená k projektu palazzoweb2 (proměnné KV_REST_API_URL a KV_REST_API_TOKEN), a udělejte Redeploy.',
      config: 'Ve Vercelu připojte databázi Upstash k projektu (Storage → Connect) a udělejte Redeploy.',
      size: 'V Upstash zvyšte tarif (limit velikosti dat).',
      network: 'Zkontrolujte stav na status.upstash.com a v konzoli Upstash, zda databáze existuje.',
      other: 'Zkontrolujte databázi v konzoli Upstash.'
    }[err.kind] || '';
    if (err.backend === 'supabase' || err.kind === 'config') {
      todo = 'Ve Vercelu zkontrolujte Settings → Environment Variables → <b>PALAZZO_DB</b> (hodnota je v Supabase v tabulce palazzo.access, sloupec klic) a že projekt Supabase běží. Po změně proměnné udělejte Redeploy.';
    }
    box.innerHTML = '<strong>Databáze teď neodpovídá – objednávky a platby se nedají načíst.</strong>' +
      '<p>' + esc(err.text) + ' ' + todo + '</p>' +
      '<p>Objednávky z webu se dál přijímají: zákazník dostane QR platbu e-mailem a hotel kopii objednávky. ' +
      'Uložené objednávky nejsou smazané, po obnovení databáze se zase zobrazí.</p>' +
      '<details><summary>Technický detail</summary><code>' + esc(err.detail || '') + '</code></details>';
    box.hidden = false;
  }

  /* ---------- Záložky ---------- */
  var TITLES = { prehled: 'Přehled', trzby: 'Tržby', objednavky: 'Objednávky', zakaznici: 'Zákazníci', platby: 'Platby', vouchery: 'Vouchery', pobyty: 'Pobyty na vouchery', marketing: 'Návštěvnost a sítě', dotazy: 'Dotazy AI' };
  $$('[data-tab]').forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
  });
  function setTab(t) {
    state.tab = t;
    $$('[data-tab]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-tab') === t); });
    $$('[data-panel]').forEach(function (p) { p.hidden = p.getAttribute('data-panel') !== t; });
    $('[data-title]').textContent = TITLES[t];
    try { history.replaceState(null, '', '#' + t); } catch (e) { /* nevadí */ }
    document.dispatchEvent(new CustomEvent('pde:tab', { detail: t }));
  }

  /* ---------- Vykreslení ---------- */
  function render() {
    var d = state.data;
    renderStatus(d);
    renderKpis(d);
    renderIssues(d);
    renderCharts(d);
    renderTypes(d);
    renderPeriod();
    renderOrders();
    renderPayments(d);
    renderVouchers(d);
    renderMarketing(d);
    renderAssistant(d);
    renderCustomers();
    renderQuestions();
    var pending = d.stats.byStatus.pending.count + (d.stats.byStatus.partial ? d.stats.byStatus.partial.count : 0);
    var pc = $('[data-count-pending]'); pc.textContent = pending; pc.hidden = !pending;
    var uc = $('[data-count-unmatched]'); uc.textContent = d.unmatched.length; uc.hidden = !d.unmatched.length;
  }

  function chip(label, ok, warn) {
    return '<span class="chip' + (ok ? '' : warn ? ' chip--warn' : ' chip--off') + '">' + esc(label) + '</span>';
  }
  /* ---------- Chyby v platbách (nedoplatky, přeplatky, nespárované platby) ---------- */
  var plainLow = function (s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); };
  function nameMatch(a, b) {
    var words = function (s) { return plainLow(s).split(/[^a-z]+/).filter(function (w) { return w.length >= 3; }); };
    var tb = words(b);
    return words(a).some(function (w) { return tb.indexOf(w) !== -1; });
  }
  function vsClose(a, b) {
    a = String(a || '').replace(/\D/g, '');
    b = String(b || '');
    if (a.length !== 10 || b.length !== 10 || a === b) return false;
    var n = 0;
    for (var i = 0; i < 10; i++) if (a.charAt(i) !== b.charAt(i)) n++;
    return n <= 2;
  }
  function pairCandidates(p, d) {
    // objednávka vytvořená až po příchodu platby k ní patřit nemůže
    return d.orders.filter(function (o) { return (o.status === 'pending' || o.status === 'partial') && !(p.at && o.createdAt > p.at); }).map(function (o) {
      var why = [];
      var s = 0;
      if (Math.abs(o.total - (o.paidAmount || 0) - p.amount) < 0.01) { s += 2; why.push('sedí částka'); }
      if (vsClose(p.vs, o.number)) { s += 3; why.push('skoro stejný VS'); }
      if (nameMatch(p.name, o.customer.name) || (o.company && nameMatch(p.name, o.company.name))) { s += 2; why.push('sedí jméno'); }
      return { o: o, s: s, why: why };
    }).filter(function (c) { return c.s >= 2 && c.why[0] !== 'sedí jméno'; })
      .sort(function (a, b) { return b.s - a.s || (a.o.createdAt < b.o.createdAt ? 1 : -1); }).slice(0, 3);
  }
  function paymentIssues(d) {
    var byNum = {};
    d.orders.forEach(function (o) { byNum[o.number] = o; });
    var list = [];
    d.orders.forEach(function (o) {
      var pays = o.payments || [];
      var last = pays.length ? pays[pays.length - 1] : null;
      if (o.status === 'partial') list.push({ kind: 'under', o: o, amount: o.total - (o.paidAmount || 0), at: (last && last.at) || o.paidAt || (last ? last.date : o.createdAt) });
      else if (o.status === 'paid' && (o.paidAmount || 0) > o.total + 0.5 && !o.issueResolvedAt) list.push({ kind: 'over', o: o, amount: o.paidAmount - o.total, at: o.paidAt });
    });
    (d.unmatched || []).forEach(function (p) {
      var m = /Objednávka (\d+) už je (zaplacená|stornovaná)/.exec(p.reason || '');
      if (m) list.push({ kind: m[2] === 'zaplacená' ? 'double' : 'cancelled', p: p, o: byNum[m[1]], amount: p.amount, at: p.at || p.date });
      else if (/Jiná měna/.test(p.reason || '')) list.push({ kind: 'currency', p: p, o: byNum[String(p.vs || '').replace(/\D/g, '')], amount: p.amount, at: p.at || p.date });
      else list.push({ kind: 'unpaired', p: p, amount: p.amount, at: p.at || p.date, cands: pairCandidates(p, d) });
    });
    return list.sort(function (a, b) { return String(a.at) < String(b.at) ? 1 : -1; });
  }
  var ISSUE = {
    under: ['Nedoplatek', 'under'], over: ['Přeplatek', 'over'], double: ['Zaplaceno dvakrát', 'over'], cancelled: ['Platba za storno', 'over'],
    currency: ['Jiná měna', 'under'], unpaired: ['Nespárovaná platba', 'unpaired']
  };
  function contactCell(o) {
    if (!o) return '—';
    var c = o.customer || {};
    return esc(c.name) + (c.email ? '<br><a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' : '') + (c.phone ? '<br><a href="tel:' + esc(String(c.phone).replace(/\s/g, '')) + '">' + esc(c.phone) + '</a>' : '');
  }
  function pairButtons(x) {
    var p = x.p;
    return (x.cands || []).map(function (c) {
      return '<button class="a-btn a-btn--gold" data-iss="pair" data-id="' + esc(p.id) + '" data-vs="' + esc(c.o.number) + '" title="' + esc(c.why.join(', ')) + '">Spárovat s ' + esc(c.o.number) + ' · ' + esc((c.o.customer.name || '').split(' ').slice(-1)[0]) + '</button>' +
        '<small class="muted iss-why">' + esc(c.why.join(', ')) + ' · ' + czk(c.o.total) + '</small>';
    }).join('') + '<button class="a-btn" data-iss="pairAsk" data-id="' + esc(p.id) + '">Spárovat s jinou objednávkou…</button>' +
      '<button class="a-btn" data-iss="dismiss" data-id="' + esc(p.id) + '">Skrýt</button>';
  }
  function issueRow(x) {
    var o = x.o;
    var p = x.p;
    var tag = ISSUE[x.kind];
    var when = x.at ? (String(x.at).length > 10 ? dt(x.at) : fmtDay(x.at)) : '';
    var what = '';
    var notice = '—';
    var acts = '';
    if (x.kind === 'under') {
      what = 'Přišlo ' + czk(o.paidAmount) + ' z ' + czk(o.total) + ' – chybí <strong>' + czk(x.amount) + '</strong>';
      notice = (o.reminders ? 'Výzva k doplacení odeslána ' + o.reminders + '× (naposledy ' + esc(dt(o.remindedAt)) + ')' : 'Výzva zatím neodeslána') +
        (o.nextAuto ? '<br><span class="muted">' + (o.nextAuto.step === 'hotel' ? 'Pak upozornění hotelu: ' : 'Další automaticky: ') + esc(dt(o.nextAuto.at)) + '</span>' : '');
      acts = '<button class="a-btn a-btn--gold" data-iss="remind" data-vs="' + esc(o.number) + '">Poslat výzvu k doplacení</button>' +
        '<button class="a-btn" data-iss="paid" data-vs="' + esc(o.number) + '">Uznat jako zaplacené</button>';
    } else if (x.kind === 'over') {
      what = 'Přišlo ' + czk(o.paidAmount) + ', cena ' + czk(o.total) + ' – přeplatek <strong>' + czk(x.amount) + '</strong> (vrátit nebo domluvit)';
      acts = '<button class="a-btn" data-iss="resolved" data-vs="' + esc(o.number) + '">Vyřešeno</button>';
    } else if (x.kind === 'double' || x.kind === 'cancelled') {
      what = (x.kind === 'double' ? 'Objednávka už byla zaplacená a přišla další platba ' : 'Platba za stornovanou objednávku ') + '<strong>' + czk(p.amount) + '</strong> – vrátit nebo domluvit další voucher';
      acts = '<button class="a-btn" data-iss="dismiss" data-id="' + esc(p.id) + '">Vyřešeno</button>';
    } else if (x.kind === 'currency') {
      what = 'Platba v jiné měně: <strong>' + esc(p.amount + ' ' + (p.currency || '')) + '</strong> – zkontrolujte ručně';
      acts = '<button class="a-btn" data-iss="dismiss" data-id="' + esc(p.id) + '">Vyřešeno</button>';
    } else {
      what = 'Platba <strong>' + czk(p.amount) + '</strong> od ' + esc(p.name || 'neznámého plátce') + ', VS ' + esc(p.vs || '—') + (p.message ? '<br><span class="muted">' + esc(p.message) + '</span>' : '') +
        '<br><span class="muted">' + esc(p.reason || '') + '</span>';
      acts = pairButtons(x);
    }
    var orderCell = o ? '<a href="#" data-open="' + esc(o.number) + '">' + esc(o.number) + '</a><br><span class="muted">objednáno ' + esc(dt(o.createdAt)) + '</span>' : '<span class="muted">nepřiřazeno</span>';
    var who = x.kind === 'unpaired' ? esc(p.name || '—') + '<br><span class="muted">účet ' + esc(p.account || '—') + '</span>' : contactCell(o);
    return '<tr><td><span class="iss-tag iss-tag--' + tag[1] + '">' + tag[0] + '</span><br><span class="muted">' + esc(when) + '</span></td><td>' + who + '</td><td>' + orderCell + '</td><td>' + what + '</td><td>' + notice + '</td><td class="iss-acts">' + acts + '</td></tr>';
  }
  function renderIssues(d) {
    var list = paymentIssues(d);
    var wrap = $('[data-issues-wrap]');
    wrap.hidden = !list.length;
    $('[data-issues-count]').textContent = list.length;
    var unpaired = list.filter(function (x) { return x.kind === 'unpaired'; });
    var under = list.filter(function (x) { return x.kind === 'under'; });
    var info = [];
    if (under.length) info.push('Nedoplatky: ' + objednavek(under.length) + ', chybí ' + czk(sumAmount(under)) + '.');
    if (unpaired.length) info.push('Nespárované platby: ' + czk(sumAmount(unpaired)) + ' – po spárování se započítají do tržeb a zákazníkovi odejdou vouchery.');
    $('[data-issues-info]').textContent = info.join(' ');
    table($('[data-issues]'), [{ t: 'Co' }, { t: 'Klient' }, { t: 'Objednávka' }, { t: 'Co je špatně' }, { t: 'Upozornění' }, { t: '' }], list.map(issueRow), 'Žádné chyby v platbách.');
  }
  function onIssueClick(e) {
    var link = e.target.closest('[data-open]');
    if (link) { e.preventDefault(); return openOrder(link.getAttribute('data-open')); }
    var b = e.target.closest('[data-iss]');
    if (!b) return;
    var kind = b.getAttribute('data-iss');
    var vs = b.getAttribute('data-vs');
    var id = b.getAttribute('data-id');
    var d = state.data;
    if (kind === 'pairAsk') {
      vs = String(prompt('Číslo objednávky (VS), ke které platba patří:', '') || '').replace(/\D/g, '');
      if (!vs) return;
      kind = 'pair';
    }
    var o = vs ? d.orders.filter(function (x) { return x.number === vs; })[0] : null;
    var p = id ? (d.unmatched || []).filter(function (x) { return String(x.id) === id; })[0] : null;
    if (kind === 'pair' && !o) return flash('Objednávka ' + vs + ' neexistuje.', true);
    if (kind === 'pair' && o.status !== 'pending' && o.status !== 'partial') return flash('Objednávka ' + vs + ' už je zaplacená nebo stornovaná.', true);
    if ((kind !== 'dismiss' && !o) || ((kind === 'pair' || kind === 'dismiss') && !p)) return flash('Údaje se mezitím změnily – klikněte na Obnovit.', true);
    var body;
    var done;
    if (kind === 'pair') {
      var rest = o.total - (o.paidAmount || 0);
      if (!confirm('Spárovat platbu ' + czk(p.amount) + ' od ' + (p.name || 'neznámého plátce') + ' s objednávkou ' + o.number + ' (' + o.customer.name + ', ' + czk(o.total) + ')?\n\n' +
        (p.amount + 0.001 >= rest ? 'Objednávka tím bude zaplacená – zákazníkovi (' + o.customer.email + ') se hned vystaví a pošlou vouchery.' : 'Pořád bude chybět ' + czk(rest - p.amount) + ' – objednávka zůstane částečně zaplacená.'))) return;
      body = { action: 'pairPayment', id: id, vs: vs };
      done = 'Platba spárována s objednávkou ' + vs + '.';
    } else if (kind === 'dismiss') {
      if (!confirm('Skrýt platbu ' + czk(p.amount) + ' od ' + (p.name || 'neznámého plátce') + ' z chyb? Do tržeb se nezapočítá.')) return;
      body = { action: 'dismissUnmatched', id: id };
      done = 'Hotovo.';
    } else if (kind === 'remind') {
      if (!confirm('Poslat zákazníkovi (' + o.customer.email + ') výzvu k doplacení ' + czk(o.total - (o.paidAmount || 0)) + ' s QR kódem?' + (o.remindedAt ? '\nPoslední výzva: ' + dt(o.remindedAt) : ''))) return;
      body = { action: 'paymentReminder', vs: vs };
      done = 'Výzva k doplacení odeslána.';
    } else if (kind === 'paid') {
      if (!confirm('Uznat objednávku ' + vs + ' jako zaplacenou, i když chybí ' + czk(o.total - (o.paidAmount || 0)) + '? Zákazníkovi se hned vystaví a pošlou vouchery.')) return;
      body = { action: 'markPaid', vs: vs };
      done = 'Objednávka označena jako zaplacená, vouchery odeslány.';
    } else if (kind === 'resolved') {
      var text = prompt('Jak se to vyřešilo? (např. vráceno na účet 18. 12.)', '');
      if (text === null) return;
      body = { action: 'issueResolved', vs: vs, text: text };
      done = 'Označeno jako vyřešené.';
    } else return;
    b.disabled = true;
    action(body).then(function (r) {
      if (!r.ok) { b.disabled = false; return flash(r.error || 'Nepodařilo se.', true); }
      flash(done);
      load();
    }).catch(function () { b.disabled = false; flash('Nepodařilo se.', true); });
  }
  $('[data-issues]').addEventListener('click', onIssueClick);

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
    var open = d.orders.filter(function (o) { return o.status === 'pending' || o.status === 'partial'; });
    var openDue = open.reduce(function (t, o) { return t + Math.max(0, o.total - (o.paidAmount || 0)); }, 0);
    $('[data-kpis]').innerHTML =
      kpi('Přijato celkem', czk(sumAmount(moneyRows(d))), num(s.byStatus.paid.count) + ' zaplacených objednávek', true) +
      kpiToday(d) +
      kpi('Čeká na platbu', czk(openDue), objednavek(open.length)) +
      kpi('Objednávky celkem', num(active), s.byStatus.cancelled.count ? s.byStatus.cancelled.count + ' stornováno' : '') +
      kpi('Prodané vouchery', num(s.vouchersSold) + ' ks', 'zaplacené') +
      kpi('Návštěvy (30 dní)', num(m.sum.visit), num(m.sum.pv) + ' zobrazení stránek') +
      kpi('Konverze (30 dní)', pct(m.sum.order, m.sum.visit), num(m.sum.order) + ' objednávek z webu');
  }

  function bars(rows, series, opts) {
    var W = 600, H = 190, P = 22;
    var max = 0;
    rows.forEach(function (r) { series.forEach(function (s) { max = Math.max(max, r[s.key] || 0); }); });
    var top = max;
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
        out += '<rect x="' + x.toFixed(1) + '" y="' + (H - P - h).toFixed(1) + '" width="' + Math.max(1, w).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + s.color + '"><title>' + esc(r.title || r.day) + ': ' + esc(s.fmt(v)) + '</title></rect>';
      });
      var tick = opts.tick ? opts.tick(r, i) : i % 5 === 0 ? Number(r.day.split('-')[2]) + '. ' + Number(r.day.split('-')[1]) + '.' : '';
      if (tick) out += '<text x="' + (i * bw + 2).toFixed(1) + '" y="' + (H - 6) + '" font-size="11" fill="#6b6a5e">' + esc(tick) + '</text>';
    });
    out += '<text x="' + (W - 2) + '" y="12" font-size="11" text-anchor="end" fill="#6b6a5e">max ' + esc(opts.fmt(top)) + '</text>';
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

  /* ---------- Tržby podle období (vše v českém čase) ---------- */
  var PRG = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function prg(iso) {
    var p = {};
    PRG.formatToParts(iso ? new Date(iso) : new Date()).forEach(function (x) { p[x.type] = x.value; });
    var hh = p.hour === '24' ? '00' : p.hour;
    return { day: p.year + '-' + p.month + '-' + p.day, hm: hh + ':' + p.minute, h: Number(hh) };
  }
  var MONTHS = ['Leden', 'Únor', 'Březen', 'Duben', 'Květen', 'Červen', 'Červenec', 'Srpen', 'Září', 'Říjen', 'Listopad', 'Prosinec'];
  var MON = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
  var ymd = function (d) { return d.toISOString().slice(0, 10); };
  var dparts = function (day) { return day.split('-').map(Number); };
  var addDays = function (day, n) { var d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
  var monthStart = function (day) { return day.slice(0, 8) + '01'; };
  var monthEnd = function (day) { var p = dparts(day); return ymd(new Date(Date.UTC(p[0], p[1], 0, 12))); };
  var shiftMonth = function (day, n) {
    var p = dparts(day);
    var last = new Date(Date.UTC(p[0], p[1] + n, 0, 12));
    return ymd(new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(p[2], last.getUTCDate()), 12)));
  };
  var fmtDay = function (day, noYear) { var p = dparts(day); return p[2] + '. ' + p[1] + '.' + (noYear ? '' : ' ' + p[0]); };
  var weekday = function (day) { return new Date(day + 'T12:00:00Z').toLocaleDateString('cs-CZ', { weekday: 'long', timeZone: 'UTC' }); };
  var cap = function (t) { return t.charAt(0).toUpperCase() + t.slice(1); };
  function plural(n, one, few, many) { return num(n) + ' ' + (n === 1 ? one : n >= 2 && n <= 4 ? few : many); }
  var objednavek = function (n) { return plural(n, 'objednávka', 'objednávky', 'objednávek'); };

  // období = mode (day | week | month | year) + anchor (den, ke kterému se období vztahuje)
  var period = { mode: 'day', anchor: null };

  function periodRange(mode, a, today) {
    if (mode === 'week') return { from: addDays(a, -6), to: a };
    if (mode === 'month') { var me = monthEnd(a); return { from: monthStart(a), to: me < today ? me : today }; }
    if (mode === 'year') { var ye = a.slice(0, 4) + '-12-31'; return { from: a.slice(0, 4) + '-01-01', to: ye < today ? ye : today }; }
    return { from: a, to: a };
  }
  // srovnatelné předchozí období (dnešek se porovnává se včerejškem do stejné hodiny)
  function prevRange(mode, r, today, nowHm) {
    if (mode === 'day') {
      var y = addDays(r.from, -1);
      return r.from === today ? { from: y, to: y, until: nowHm, label: 'Včera do ' + nowHm } : { from: y, to: y, label: 'Předchozí den' };
    }
    if (mode === 'week') return { from: addDays(r.from, -7), to: addDays(r.to, -7), label: 'Předchozích 7 dní' };
    if (mode === 'month') {
      var pf = shiftMonth(r.from, -1);
      var pm = MONTHS[dparts(pf)[1] - 1];
      if (r.to === monthEnd(r.to)) return { from: pf, to: monthEnd(pf), label: pm + ' ' + pf.slice(0, 4) };
      var pt = shiftMonth(r.to, -1);
      return { from: pf, to: pt, label: pm + ' do ' + fmtDay(pt, true) };
    }
    var py = String(Number(r.from.slice(0, 4)) - 1);
    var pto = py + r.to.slice(4);
    return { from: py + '-01-01', to: pto, label: r.to.slice(5) === '12-31' ? 'Rok ' + py : 'Rok ' + py + ' do ' + fmtDay(pto, true) };
  }
  var inRange = function (x, r) { return Boolean(x) && x.day >= r.from && x.day <= r.to && (!r.until || x.hm <= r.until); };
  var sumTotal = function (list) { return list.reduce(function (s, x) { return s + (x.o.total || 0); }, 0); };
  var sumQty = function (list) { return list.reduce(function (s, x) { return s + x.o.items.reduce(function (t, i) { return t + (i.qty || 0); }, 0); }, 0); };
  // zaplacené = stav „zaplaceno" a čas spárování platby; stornované se nepočítají
  function orderRows(d) {
    return d.orders.map(function (o) {
      return { o: o, c: prg(o.createdAt), p: o.status === 'paid' && o.paidAt ? prg(o.paidAt) : null };
    });
  }

  // Skutečně přijaté peníze: každá platba z Fio (i částečná) v okamžiku, kdy ji systém spároval.
  // Objednávka označená jako zaplacená ručně (bez platby z Fio) se počítá celou cenou v okamžiku označení.
  var PAY_RE = /^(Přijata (částečná )?platba|Platba v jiné měně)/;
  function moneyRows(d) {
    var out = [];
    d.orders.forEach(function (o) {
      if (o.status === 'cancelled') return;
      var c = prg(o.createdAt);
      var pays = o.payments || [];
      var hist = (o.history || []).filter(function (h) { return PAY_RE.test(h.text || ''); });
      var exact = hist.length === pays.length;
      var got = 0;
      pays.forEach(function (p, i) {
        if (p.currency && p.currency !== 'CZK') return;
        var at = p.at || (exact ? hist[i].at : i === pays.length - 1 && o.paidAt ? o.paidAt : null);
        var amount = Number(p.amount) || 0;
        got += amount;
        out.push({ o: o, c: c, p: at ? prg(at) : { day: p.date, hm: '', h: 12 }, amount: amount, part: !(o.status === 'paid' && i === pays.length - 1), manual: false });
      });
      if (o.status === 'paid' && o.paidAt && !got) out.push({ o: o, c: c, p: prg(o.paidAt), amount: o.total || 0, part: false, manual: true });
    });
    return out;
  }
  var sumAmount = function (list) { return list.reduce(function (s, x) { return s + x.amount; }, 0); };
  var plateb = function (n) { return plural(n, 'platba', 'platby', 'plateb'); };
  var byPaidDesc = function (a, b) { var ka = a.p.day + ' ' + a.p.hm, kb = b.p.day + ' ' + b.p.hm; return ka < kb ? 1 : ka > kb ? -1 : 0; };
  function receivedByOrder(d) {
    var m = {};
    moneyRows(d).forEach(function (x) { m[x.o.number] = (m[x.o.number] || 0) + x.amount; });
    return m;
  }

  function kpiToday(d) {
    var now = prg();
    var yd = addDays(now.day, -1);
    var rows = moneyRows(d);
    var t = rows.filter(function (x) { return inRange(x.p, { from: now.day, to: now.day }); });
    var y = rows.filter(function (x) { return inRange(x.p, { from: yd, to: yd }); });
    return kpi('Dnes přijato', czk(sumAmount(t)), plateb(t.length) + ' · včera ' + czk(sumAmount(y)));
  }

  function renderPeriod() {
    var d = state.data;
    if (!d) return;
    var now = prg();
    var today = now.day;
    if (!period.anchor || period.anchor > today) period.anchor = today;
    var mode = period.mode;
    var r = periodRange(mode, period.anchor, today);
    var pr = prevRange(mode, r, today, now.hm);

    // přepínače
    var preset = mode !== 'day' ? mode : r.from === today ? 'today' : r.from === addDays(today, -1) ? 'yesterday' : '';
    $$('[data-period]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-period') === preset); });
    var dayInput = $('[data-period-day]');
    dayInput.max = today;
    dayInput.value = mode === 'day' ? r.from : '';
    dayInput.classList.toggle('is-active', mode === 'day' && !preset);
    $('[data-period-step="1"]').disabled = r.to >= today;

    // popisek období
    var title, detail = '';
    if (mode === 'day') { title = (preset === 'today' ? 'Dnes' : preset === 'yesterday' ? 'Včera' : cap(weekday(r.from))) + ' ' + fmtDay(r.from); if (preset) detail = weekday(r.from); }
    else if (mode === 'week') { title = fmtDay(r.from, true) + ' – ' + fmtDay(r.to); detail = '7 dní'; }
    else if (mode === 'month') { title = MONTHS[dparts(r.from)[1] - 1] + ' ' + r.from.slice(0, 4); detail = fmtDay(r.from, true) + ' – ' + fmtDay(r.to, true); }
    else { title = 'Rok ' + r.from.slice(0, 4); detail = fmtDay(r.from, true) + ' – ' + fmtDay(r.to); }
    $('[data-period-range]').innerHTML = esc(title) + (detail ? ' <small>' + esc(detail) + '</small>' : '');

    // čísla
    var rows = orderRows(d);
    var allMoney = moneyRows(d);
    var money = allMoney.filter(function (x) { return inRange(x.p, r); }).sort(byPaidDesc);
    var prevMoney = allMoney.filter(function (x) { return inRange(x.p, pr); });
    var received = {};
    allMoney.forEach(function (x) { received[x.o.number] = (received[x.o.number] || 0) + x.amount; });
    var paid = rows.filter(function (x) { return inRange(x.p, r); });
    var created = rows.filter(function (x) { return x.o.status !== 'cancelled' && inRange(x.c, r); });
    var cancelled = rows.filter(function (x) { return x.o.status === 'cancelled' && inRange(x.c, r); }).length;
    var open = created.filter(function (x) { return x.o.status === 'pending' || x.o.status === 'partial'; });
    var due = open.reduce(function (s, x) { return s + x.o.total - (x.o.paidAmount || 0); }, 0);
    var paidSum = sumAmount(money);
    var prevSum = sumAmount(prevMoney);
    var diff = prevSum ? Math.round(((paidSum - prevSum) / prevSum) * 100) : null;
    var older = money.filter(function (x) { return x.c.day < r.from; });
    var createdPaid = created.reduce(function (s, x) { return s + (received[x.o.number] || 0); }, 0);

    $('[data-period-kpis]').innerHTML =
      kpi('Přijato na účet', czk(paidSum), plateb(money.length) + (older.length ? ' · z toho ' + czk(sumAmount(older)) + ' za starší objednávky' : ''), true) +
      kpi(pr.label, czk(prevSum), plateb(prevMoney.length) + (diff === null ? '' : ' · <b class="' + (diff >= 0 ? 'up' : 'down') + '">teď ' + (diff >= 0 ? '+' : '−') + num(Math.abs(diff)) + ' %</b>')) +
      kpi('Nové objednávky', num(created.length), 'hodnota ' + czk(sumTotal(created)) + ' · už zaplaceno ' + czk(createdPaid) + (cancelled ? ' · ' + num(cancelled) + ' storno' : '')) +
      kpi('Z nich čeká na platbu', czk(due), objednavek(open.length)) +
      kpi('Průměrná objednávka', paid.length ? czk(sumTotal(paid) / paid.length) : '—', objednavek(paid.length) + ' zaplaceno · ' + plural(sumQty(paid), 'voucher', 'vouchery', 'voucherů'));

    // graf
    var buckets = [];
    var key;
    if (mode === 'day') {
      for (var h = 0; h < 24; h++) buckets.push({ title: h + ':00–' + h + ':59', tick: h % 3 === 0 ? h + ' h' : '', paid: 0, ordered: 0 });
      key = function (x) { return x.h; };
      $('[data-period-chart-title]').textContent = 'Průběh po hodinách';
    } else if (mode === 'year') {
      for (var m = 0; m < dparts(r.to)[1]; m++) buckets.push({ title: MONTHS[m] + ' ' + r.from.slice(0, 4), tick: MON[m], paid: 0, ordered: 0 });
      key = function (x) { return dparts(x.day)[1] - 1; };
      $('[data-period-chart-title]').textContent = 'Průběh po měsících';
    } else {
      var idx = {};
      for (var day = r.from, i = 0; day <= r.to; day = addDays(day, 1), i++) {
        idx[day] = i;
        buckets.push({ title: weekday(day) + ' ' + fmtDay(day, true), tick: mode === 'week' || i % 5 === 0 ? fmtDay(day, true) : '', paid: 0, ordered: 0 });
      }
      key = function (x) { return idx[x.day]; };
      $('[data-period-chart-title]').textContent = 'Průběh po dnech';
    }
    money.forEach(function (x) { var b = buckets[key(x.p)]; if (b) b.paid += x.amount; });
    created.forEach(function (x) { var b = buckets[key(x.c)]; if (b) b.ordered += x.o.total; });
    $('[data-period-chart]').innerHTML = bars(buckets, [
      { key: 'ordered', color: '#d9c79f', fmt: czk },
      { key: 'paid', color: '#2f6b4f', fmt: czk }
    ], { label: 'Tržby ve vybraném období', fmt: czk, tick: function (b) { return b.tick; } });

    // podle voucherů a zdrojů
    var types = {};
    var sources = {};
    paid.forEach(function (x) {
      x.o.items.forEach(function (it) {
        var t = types[it.name] || (types[it.name] = { name: it.name, qty: 0, sum: 0 });
        t.qty += it.qty || 0;
        t.sum += it.total || 0;
      });
      var src = srcLabel(x.o.source && x.o.source.src);
      var s = sources[src] || (sources[src] = { name: src, count: 0, sum: 0 });
      s.count++;
      s.sum += x.o.total || 0;
    });
    var list = function (o) { return Object.keys(o).map(function (k) { return o[k]; }).sort(function (a, b) { return b.sum - a.sum; }); };
    table($('[data-period-types]'), [{ t: 'Voucher' }, { t: 'Ks', num: 1 }, { t: 'Tržba', num: 1 }],
      list(types).map(function (t) {
        return '<tr><td>' + esc(t.name) + '</td><td class="num">' + num(t.qty) + '</td><td class="num">' + czk(t.sum) + '</td></tr>';
      }), 'V tomto období nic zaplaceno.');
    table($('[data-period-sources]'), [{ t: 'Zdroj' }, { t: 'Objednávky', num: 1 }, { t: 'Tržba', num: 1 }],
      list(sources).map(function (s) {
        return '<tr><td>' + esc(s.name) + '</td><td class="num">' + num(s.count) + '</td><td class="num">' + czk(s.sum) + '</td></tr>';
      }), 'V tomto období nic zaplaceno.');

    // přijaté platby (součet sloupce Přijato = dlaždice Přijato na účet)
    var payRows = money.map(function (x) {
      var o = x.o;
      var items = o.items.map(function (i) { return i.qty + '× ' + esc(i.name); }).join('<br>');
      var note = x.part ? 'částečná platba z ' + czk(o.total) : x.amount !== o.total ? 'cena ' + czk(o.total) : '';
      return '<tr data-vs="' + esc(o.number) + '"><td>' + (mode === 'day' ? '' : esc(fmtDay(x.p.day, true)) + ' ') + '<strong>' + esc(x.p.hm || '—') + '</strong></td><td>' + esc(o.number) + '</td><td>' + esc(o.customer.name) + '</td>' +
        '<td' + (x.c.day < r.from ? ' class="older"' : '') + '>' + esc(fmtDay(x.c.day, x.c.day.slice(0, 4) === x.p.day.slice(0, 4))) + ' ' + esc(x.c.hm) + '</td><td>' + items + '</td>' +
        '<td class="num"><strong>' + czk(x.amount) + '</strong>' + (note ? '<br><span class="muted">' + note + '</span>' : '') + '</td><td>' + (x.manual ? 'ručně' : 'Fio automaticky') + '</td><td>' + esc(srcLabel(o.source && o.source.src)) + '</td></tr>';
    });
    if (payRows.length) payRows.push('<tr class="sum-row"><td colspan="5">Celkem přijato</td><td class="num">' + czk(paidSum) + '</td><td colspan="2"></td></tr>');
    table($('[data-period-paid]'), [{ t: 'Přijato' }, { t: 'Číslo / VS' }, { t: 'Zákazník' }, { t: 'Objednáno' }, { t: 'Vouchery' }, { t: 'Přijato Kč', num: 1 }, { t: 'Spárování' }, { t: 'Zdroj' }],
      payRows, 'V tomto období zatím nepřišla žádná platba.');
    state.periodPaid = money;
    state.periodRange = r;
  }

  $$('[data-period]').forEach(function (b) {
    b.addEventListener('click', function () {
      var today = prg().day;
      var p = b.getAttribute('data-period');
      period.mode = p === 'today' || p === 'yesterday' ? 'day' : p;
      period.anchor = p === 'yesterday' ? addDays(today, -1) : today;
      renderPeriod();
    });
  });
  $$('[data-period-step]').forEach(function (b) {
    b.addEventListener('click', function () {
      var n = Number(b.getAttribute('data-period-step'));
      var a = period.anchor || prg().day;
      period.anchor = period.mode === 'week' ? addDays(a, 7 * n) : period.mode === 'month' ? shiftMonth(a, n)
        : period.mode === 'year' ? shiftMonth(a, 12 * n) : addDays(a, n);
      renderPeriod();
    });
  });
  $('[data-period-day]').addEventListener('change', function () {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.value)) return;
    period.mode = 'day';
    period.anchor = this.value;
    renderPeriod();
  });
  $('[data-period-paid]').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-vs]');
    if (tr) openOrder(tr.getAttribute('data-vs'));
  });
  $('#period-csv').addEventListener('click', function () {
    var r = state.periodRange;
    if (!r) return;
    var rows = [['Přijato (datum)', 'Přijato (čas)', 'Číslo / VS', 'Jméno', 'E-mail', 'Firma', 'IČO', 'Objednáno (datum)', 'Položky', 'Cena objednávky', 'Přijatá částka', 'Platba', 'Spárování', 'Zdroj', 'Kampaň']];
    state.periodPaid.forEach(function (x) {
      var o = x.o;
      rows.push([fmtDay(x.p.day), x.p.hm, o.number, o.customer.name, o.customer.email, o.company ? o.company.name : '', o.company ? o.company.ico : '',
        fmtDay(x.c.day) + ' ' + x.c.hm, o.items.map(function (i) { return i.qty + '× ' + i.name; }).join('; '), o.total, x.amount,
        x.part ? 'částečná' : 'doplacení / celá', x.manual ? 'ručně' : 'Fio automaticky', srcLabel(o.source && o.source.src), (o.source && o.source.camp) || '']);
    });
    downloadCsv(rows, 'trzby-' + r.from + (r.to !== r.from ? '_' + r.to : '') + '.csv');
  });

  /* ---------- Objednávky ---------- */
  function whenFilter() {
    var v = ($('[data-filter-when]') || {}).value || '';
    if (!v) return null;
    var w = { kind: v.charAt(0), day: addDays(prg().day, -Number(v.slice(1))), paidOn: {} };
    if (w.kind === 'p') moneyRows(state.data).forEach(function (x) { if (x.p.day === w.day) w.paidOn[x.o.number] = (w.paidOn[x.o.number] || 0) + x.amount; });
    return w;
  }
  function filteredOrders(w) {
    var q = ($('[data-search]').value || '').toLowerCase().trim();
    var st = $('[data-filter-status]').value;
    if (w === undefined) w = whenFilter();
    return state.data.orders.filter(function (o) {
      if (st && o.status !== st) return false;
      if (w && w.kind === 'c' && prg(o.createdAt).day !== w.day) return false;
      if (w && w.kind === 'p' && !w.paidOn[o.number]) return false;
      if (!q) return true;
      var hay = [o.number, o.customer.name, o.customer.email, o.customer.phone, o.company && o.company.name, o.recipientName].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }
  function renderOrders() {
    var w = whenFilter();
    var list = filteredOrders(w);
    var received = receivedByOrder(state.data);
    var live = list.filter(function (o) { return o.status !== 'cancelled'; });
    var value = live.reduce(function (s, o) { return s + (o.total || 0); }, 0);
    var got = live.reduce(function (s, o) { return s + (received[o.number] || 0); }, 0);
    var due = live.reduce(function (s, o) { return s + (o.status === 'pending' || o.status === 'partial' ? Math.max(0, o.total - (o.paidAmount || 0)) : 0); }, 0);
    var dayWord = w ? (w.day === prg().day ? 'dnes' : 'včera') : '';
    var sumEl = $('[data-orders-sum]');
    if (sumEl) {
      sumEl.innerHTML = '<strong>' + esc(objednavek(list.length)) + '</strong> · hodnota <strong>' + czk(value) + '</strong> · zaplaceno <strong>' + czk(got) + '</strong> · čeká <strong>' + czk(due) + '</strong>' +
        (w && w.kind === 'p' ? ' · přijato ' + dayWord + ' <strong>' + czk(Object.keys(w.paidOn).reduce(function (s, k) { return s + w.paidOn[k]; }, 0)) + '</strong>' : '');
    }
    table($('[data-orders]'), [{ t: 'Číslo / VS' }, { t: 'Objednáno' }, { t: 'Zákazník' }, { t: 'Vouchery' }, { t: 'Částka', num: 1 }, { t: 'Stav' }, { t: 'Zaplaceno' }, { t: 'Zdroj' }],
      list.map(function (o) {
        var items = o.items.map(function (i) { return i.qty + '× ' + esc(i.name); }).join('<br>');
        var paidCell = o.status === 'paid' ? esc(dt(o.paidAt)) + (o.paidManually ? '<br><span class="muted">ručně</span>' : '')
          : o.paidAmount ? czk(o.paidAmount) + '<br><span class="muted">z ' + czk(o.total) + '</span>' : '—';
        return '<tr data-vs="' + esc(o.number) + '"><td><strong>' + esc(o.number) + '</strong></td><td>' + esc(dt(o.createdAt)) + '</td><td>' + esc(o.customer.name) + '<br><span class="muted">' + esc(o.customer.email) + '</span></td><td>' + items + '</td><td class="num">' + czk(o.total) + '</td><td>' + badge(o.status) + '</td><td>' + paidCell + '</td><td>' + esc(srcLabel(o.source && o.source.src)) + (o.source && o.source.camp ? '<br><span class="muted">' + esc(o.source.camp) + '</span>' : '') + '</td></tr>';
      }), 'Žádné objednávky.');
  }
  $('[data-search]').addEventListener('input', renderOrders);
  $('[data-filter-status]').addEventListener('change', renderOrders);
  $('[data-filter-when]').addEventListener('change', renderOrders);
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
    downloadCsv(rows, 'objednavky-' + new Date().toISOString().slice(0, 10) + '.csv');
  });
  function downloadCsv(rows, name) {
    var csv = '﻿' + rows.map(function (r) { return r.map(function (c) { return '"' + String(c).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    a.click();
  }

  /* ---------- Detail objednávky ---------- */
  var modal = $('[data-modal]');
  function closeModal() { modal.hidden = true; }
  modal.addEventListener('click', function (e) { if (e.target === modal || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeModal(); });

  /* Jméno na voucheru: vlastní (upravené v administraci), jinak společné z objednávky */
  function vRecipient(v, o) { return v.recipientName != null ? v.recipientName : (o.recipientName || ''); }

  function openOrder(vs) {
    var o = state.data.orders.find(function (x) { return x.number === vs; });
    if (!o) return;
    var c = o.customer;
    var f = o.company;
    var html = '<div class="detail-head"><h2 id="modal-title">Objednávka ' + esc(o.number) + '</h2>' + badge(o.status) + '</div>';
    if (o.status === 'paid' && !o.voucherEmailSentAt) html += '<div class="warn">Vouchery zatím nebyly zákazníkovi odeslány' + (o.voucherEmailError ? ' – ' + esc(o.voucherEmailError) : '') + '.</div>';
    var tip = window.PDE_EMAIL ? window.PDE_EMAIL.suggest(c.email) : '';
    if (tip) html += '<div class="warn">E-mail zákazníka vypadá jako překlep. Nemá to být <strong>' + esc(tip) + '</strong>?</div>';
    html += '<form class="mail-edit" data-mail-form hidden>' +
      '<label for="mail-new">Správný e-mail zákazníka</label>' +
      '<input id="mail-new" type="email" required maxlength="200" autocomplete="off" value="' + esc(tip || c.email) + '">' +
      '<div class="actions">' +
      (o.status === 'paid' ? '<button type="submit" class="a-btn a-btn--green" data-send>Uložit a poslat vouchery</button>' : '') +
      '<button type="submit" class="a-btn">' + (o.status === 'paid' ? 'Jen uložit' : 'Uložit') + '</button>' +
      '<button type="button" class="a-btn" data-mail-cancel>Zrušit</button></div></form>';
    html += '<dl class="dl">' +
      '<dt>Vytvořeno</dt><dd>' + esc(dt(o.createdAt)) + '</dd>' +
      '<dt>Zákazník</dt><dd>' + esc(c.name) + '<br><a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a> <button type="button" class="link-btn" data-mail-edit>opravit e-mail</button>' + (c.phone ? '<br><a href="tel:' + esc(c.phone.replace(/\s/g, '')) + '">' + esc(c.phone) + '</a>' : '') + '</dd>' +
      (f ? '<dt>Firma</dt><dd>' + esc(f.name) + '<br>IČO ' + esc(f.ico) + (f.dic ? ', DIČ ' + esc(f.dic) : '') + '<br>' + esc([f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')) + '</dd>' : '') +
      '<dt>Novinky e-mailem</dt><dd>' + (o.marketing && o.marketing.consent ? 'souhlas ' + esc(dt(o.marketing.at)) + ((state.data.marketingOptOut || []).indexOf(String(c.email || '').toLowerCase()) !== -1 ? ' · <strong>později odvolán</strong>' : '') : '<span class="muted">bez souhlasu</span>') + '</dd>' +
      '<dt>Vouchery</dt><dd>' + o.items.map(function (i) { return i.qty + '× ' + esc(i.name) + ' – ' + czk(i.total); }).join('<br>') + '</dd>' +
      '<dt>Celkem</dt><dd><strong>' + czk(o.total) + '</strong>' + (o.paidAmount ? ' · zaplaceno ' + czk(o.paidAmount) : '') + '</dd>' +
      '<dt>Variabilní symbol</dt><dd>' + esc(o.number) + '</dd>' +
      (o.recipientName ? '<dt>Obdarovaný</dt><dd>' + esc(o.recipientName) + '</dd>' : '') +
      (o.dedication ? '<dt>Věnování</dt><dd>' + esc(o.dedication) + '</dd>' : '') +
      (o.note ? '<dt>Poznámka zákazníka</dt><dd>' + esc(o.note) + '</dd>' : '') +
      '<dt>Zdroj</dt><dd>' + esc(srcLabel(o.source && o.source.src)) + (o.source && o.source.camp ? ' · kampaň ' + esc(o.source.camp) : '') + '</dd>' +
      ((o.vouchers || []).length ? '<dt>Kódy voucherů</dt><dd class="voucher-list">' + o.vouchers.map(function (v) {
        return '<div><a class="code" target="_blank" rel="noopener" title="PDF voucheru" href="/api/admin/voucher-pdf?code=' + encodeURIComponent(v.code) + '">' + esc(v.code) + ' ↗</a> ' +
          '<span class="muted">pro</span> ' + esc(vRecipient(v, o) || '—') + ' <button type="button" class="link-btn" data-vdet="' + esc(v.code) + '">upravit jméno</button></div>';
      }).join('') + '</dd>' : '') +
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

    var mf = $('[data-mail-form]', modal);
    $('[data-mail-edit]', modal).addEventListener('click', function () { mf.hidden = false; mf.scrollIntoView({ block: 'nearest' }); $('#mail-new').focus(); });
    $('[data-mail-cancel]', mf).addEventListener('click', function () { mf.hidden = true; });
    mf.addEventListener('submit', function (e) {
      e.preventDefault();
      var sending = Boolean(e.submitter && e.submitter.hasAttribute('data-send'));
      var btns = $$('button', mf);
      btns.forEach(function (x) { x.disabled = true; });
      action({ action: 'customerEmail', vs: o.number, email: $('#mail-new').value, send: sending }).then(function (r) {
        if (!r.ok) flash(r.error || 'Uložení se nezdařilo.', true);
        if (!r.ok && !r.saved) { btns.forEach(function (x) { x.disabled = false; }); return; }
        if (r.ok) flash(sending ? 'E-mail je opravený a vouchery odešly na ' + r.order.customer.email + '.' : 'E-mail je opravený. Zákazníkovi se zatím nic neposlalo.');
        closeModal();
        load().then(function () { openOrder(o.number); });
      }).catch(function () { btns.forEach(function (x) { x.disabled = false; }); });
    });

    $$('[data-vdet]', modal).forEach(function (b) {
      b.addEventListener('click', function () {
        var v = o.vouchers.find(function (x) { return x.code === b.getAttribute('data-vdet'); });
        var name = prompt('Pro koho je voucher ' + v.code + ' (jméno na voucheru):', vRecipient(v, o));
        if (name === null || !name.trim()) return;
        var ded = prompt('Věnování na voucheru ' + v.code + ' (může zůstat prázdné):', v.dedication != null ? v.dedication : (o.dedication || ''));
        if (ded === null) return;
        action({ action: 'voucherDetails', code: v.code, recipientName: name, dedication: ded }).then(function (r) {
          if (!r.ok) { flash(r.error || 'Uložení se nezdařilo.', true); return; }
          flash('Uloženo. Zákazníkovi se zatím nic neposlalo – opravené vouchery pošlete tlačítkem „Znovu poslat vouchery“.');
          closeModal();
          load().then(function () { openOrder(o.number); });
        });
      });
    });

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
      (f.ok ? 'v pořádku · pohybů ' + num(f.fetched) + ', nových příchozích ' + num(f.new) + ', spárováno ' + num(f.matched) + (f.ignored ? ', jiných plateb ' + num(f.ignored) : '') + (f.svetObru ? ', Svět obrů ' + num(f.svetObru) : '') + (f.partial ? ', částečných ' + num(f.partial) : '') + (f.unmatched ? ', nespárováno ' + num(f.unmatched) : '') : '<span style="color:#a13d3d">chyba: ' + esc(f.error) + '</span>') + '</p>';
    table($('[data-unmatched]'), [{ t: 'Datum' }, { t: 'Částka', num: 1 }, { t: 'Plátce' }, { t: 'VS' }, { t: 'Zpráva' }, { t: 'Důvod' }, { t: '' }],
      d.unmatched.map(function (p) {
        var pairable = !/už je (zaplacená|stornovaná)|Jiná měna/.test(p.reason || '');
        return '<tr><td>' + esc(p.date) + '</td><td class="num">' + czk(p.amount) + '</td><td>' + esc(p.name) + '<br><span class="muted">' + esc(p.account) + '</span></td><td>' + esc(p.vs || '—') + '</td><td>' + esc(p.message || '') + '</td><td>' + esc(p.reason) + '</td><td class="iss-acts">' +
          (pairable ? pairButtons({ p: p, cands: pairCandidates(p, d) }) : '<button class="a-btn" data-iss="dismiss" data-id="' + esc(p.id) + '">Skrýt</button>') + '</td></tr>';
      }), 'Žádné nespárované platby.');
    renderSvetObru(d.svetObru || { items: [], total: 0 });
  }
  /* Platby parku Svět obrů – jen k nahlédnutí, bez akcí */
  function renderSvetObru(so) {
    var c = $('[data-so-count]'); c.textContent = num(so.total); c.hidden = !so.total;
    var info = [];
    if (so.lastSweep && so.lastSweep.moved) info.push('Naposledy přesunuto z nespárovaných: ' + num(so.lastSweep.moved) + ' (' + dt(so.lastSweep.at) + ').');
    if (so.pending) info.push(num(so.pending) + ' z nich ještě fyzicky leží mezi nespárovanými – při příští automatické kontrole plateb se přesunou sem (už teď se tam nezobrazují).');
    if (so.items.length < so.total) info.push('Zobrazeno posledních ' + num(so.items.length) + ' z ' + num(so.total) + '.');
    $('[data-so-info]').innerHTML = info.length ? '<p class="muted">' + info.map(esc).join('<br>') + '</p>' : '';
    table($('[data-svetobru]'), [{ t: 'Datum' }, { t: 'Částka', num: 1 }, { t: 'Plátce' }, { t: 'VS' }, { t: 'Zpráva' }],
      so.items.map(function (p) {
        return '<tr><td>' + esc(p.date) + '</td><td class="num">' + czk(p.amount) + '</td><td>' + esc(p.name) + '<br><span class="muted">' + esc(p.account) + '</span></td><td>' + esc(p.vs || '—') + '</td><td>' + esc(p.message || '') + '</td></tr>';
      }), 'Žádné platby Světa obrů.');
  }
  $('#dismiss-all').addEventListener('click', function () {
    if (!confirm('Skrýt všechny nespárované platby?')) return;
    action({ action: 'dismissAllUnmatched' }).then(load);
  });
  $('[data-unmatched]').addEventListener('click', onIssueClick);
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
        rows.push('<tr><td><a class="code" target="_blank" rel="noopener" href="/api/admin/voucher-pdf?code=' + encodeURIComponent(v.code) + '">' + esc(v.code) + ' ↗</a></td><td>' + esc(v.name) + '</td><td>' + esc(vRecipient(v, o) || o.customer.name) + '</td><td>' + esc(o.number) + '</td><td>' + badge(o.status) + '</td></tr>');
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
        (vRecipient(v, o) ? '<dt>Obdarovaný</dt><dd>' + esc(vRecipient(v, o)) + '</dd>' : '') +
        '<dt>Platnost</dt><dd>1. 7. 2027 – 31. 12. 2028</dd>' +
        (r.stay ? '<dt>Termín</dt><dd><a href="#pobyty" data-stay-open="' + esc(r.stay.id) + '">' + esc(r.stay.date.split('-').reverse().map(Number).join('. ')) + '</a> – ' + esc(r.stay.guest) + ' (' + esc({ new: 'čeká na potvrzení', confirmed: 'potvrzeno', done: 'pobyt proběhl' }[r.stay.status] || r.stay.status) + ')</dd>' : '') + (v.usedAt ? '<dt>Uplatněno</dt><dd>' + esc(dt(v.usedAt)) + (v.usedNote ? ' – ' + esc(v.usedNote) : '') + '</dd>' : '') + '</dl>' +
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
      kpi('Začali vyplňovat pokladnu', num(s.cform), pct(s.cform, s.checkout) + ' z otevřených pokladen (měříme od 21. 12.)') +
      kpi('Odeslání s chybou', num(s.cfail), 'nevyplněné povinné pole (měříme od 21. 12.)') +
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
    var PAGE = { '/': 'Úvod / vouchery', '/o-zamku': 'O zámku', '/pokladna': 'Pokladna', '/obchodni-podminky': 'Obchodní podmínky', '/ochrana-osobnich-udaju': 'Ochrana osobních údajů', '/reklamace': 'Reklamace', '/uplatneni-voucheru': 'Uplatnění voucheru', '/zamecky-pobyt-pro-dva': 'Zámecký pobyt', '/wellness-pobyt-pro-dva': 'Wellness pobyt', '/romanticky-pobyt-pro-dva': 'Romantika', jine: 'Ostatní' };
    table($('[data-pages]'), [{ t: 'Stránka' }, { t: 'Zobrazení', num: 1 }],
      m.pages.map(function (r) { return '<tr><td>' + esc(PAGE[r.page] || r.page) + '</td><td class="num">' + num(r.pv) + '</td></tr>'; }));
    var mi = d.config.meta || {};
    $('[data-meta-info]').innerHTML = '<p>Pixel (dataset) <strong>' + esc(mi.pixelId || '—') + '</strong> se na webu spouští jen po souhlasu s marketingovými cookies. Události: PageView, ViewContent, AddToCart, InitiateCheckout, AddPaymentInfo (odeslaná objednávka) a Purchase (až po zaplacení, jen ze serveru).</p>' +
      (mi.capi ? '<p>Conversions API: <strong>aktivní</strong> (stejné události ze serveru se stejným event_id).</p>' : '<div class="warn">Conversions API není aktivní – ve Vercelu chybí META_CAPI_TOKEN. Pixel v prohlížeči funguje i bez něj.</div>');
    $('[data-social]').innerHTML = d.config.social.meta
      ? '<p class="muted">Napojení na Meta je nastavené.</p>'
      : '<p class="muted">Statistiky samotných účtů (sledující, dosah příspěvků) lze doplnit napojením na Meta Graph API – je potřeba přístupový token stránky Facebook a propojený Instagram Business účet.</p>';
  }

  /* AI asistent na webu */
  function renderAssistant(d) {
    var a = d.assistant;
    var box = $('[data-assistant-info]');
    var btn = $('[data-assistant-toggle]');
    if (!a) { box.innerHTML = '<p class="muted">Údaje o asistentovi se nepodařilo načíst.</p>'; btn.hidden = true; return; }
    var t = a.today || {}, w = a.week || {};
    var n = function (v) { return num(Number(v) || 0); };
    var errs = function (o) { return (Number(o.errors) || 0) + (Number(o.err_api) || 0) + (Number(o.err_auth) || 0) + (Number(o.err_ratelimit) || 0); };
    var state = !a.configured
      ? '<div class="warn">Asistent je vypnutý – ve Vercelu chybí proměnná ANTHROPIC_API_KEY. Po jejím přidání a novém nasazení se na webu objeví tlačítko „Zeptejte se“.</div>'
      : a.off
        ? '<div class="warn">Asistent je <strong>vypnutý</strong> – na webu se nezobrazuje.</div>'
        : '<p>Asistent je <strong>zapnutý</strong> – na webu je tlačítko „Zeptejte se“ (model ' + esc(a.model) + ').</p>';
    box.innerHTML = state +
      '<p>Dnes: <strong>' + n(t.answers) + '</strong> odpovědí' + (errs(t) ? ', chyby: ' + n(errs(t)) : '') + (Number(t.refusals) ? ', odmítnuto: ' + n(t.refusals) : '') +
      ' · 7 dní: <strong>' + n(w.answers) + '</strong> odpovědí' + (errs(w) ? ', chyby: ' + n(errs(w)) : '') + '.</p>' +
      (Number(t.err_auth) ? '<div class="warn">Anthropic odmítl API klíč – zkontrolujte ANTHROPIC_API_KEY ve Vercelu.</div>' : '') +
      '<p class="muted">Asistent odpovídá jen o cenách, obsahu voucherů, platnosti a termínech; co neví, odkazuje na telefon +420 777 268 888. Obsah konverzací se neukládá, počítají se jen dotazy.</p>';
    btn.hidden = !a.configured;
    btn.textContent = a.off ? 'Zapnout asistenta' : 'Vypnout asistenta';
    btn.dataset.off = a.off ? '0' : '1';
  }

  $('[data-assistant-toggle]').addEventListener('click', function () {
    var btn = this;
    var off = btn.dataset.off === '1';
    if (off && !confirm('Vypnout AI asistenta na webu? Tlačítko zmizí do minuty.')) return;
    btn.disabled = true;
    action({ action: 'assistantToggle', off: off }).then(function (r) {
      if (!r.ok) { flash(r.error || 'Změna se nezdařila.', true); return; }
      flash(off ? 'Asistent je vypnutý.' : 'Asistent je zapnutý.');
      if (state.data && state.data.assistant) { state.data.assistant.off = r.off; renderAssistant(state.data); }
    }).finally(function () { btn.disabled = false; });
  });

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

  /* ---------- Zákazníci (sloučení objednávek podle e-mailu) ---------- */
  function customerList() {
    var d = state.data, map = {}, opt = {};
    (d.marketingOptOut || []).forEach(function (e) { opt[String(e).toLowerCase()] = true; });
    d.orders.forEach(function (o) {
      var c = o.customer || {};
      var key = String(c.email || '').trim().toLowerCase();
      if (!key) return;
      var x = map[key] || (map[key] = { email: key, name: '', phone: '', company: '', ico: '', orders: 0, cancelled: 0, paidOrders: 0, paidSum: 0, ordered: 0, vouchers: 0,
        first: o.createdAt, last: '', lastVs: '', src: '', camp: '', consent: false, consentAt: '', optOut: !!opt[key], products: {} });
      if (!x.first || o.createdAt < x.first) x.first = o.createdAt;
      if (o.createdAt >= x.last) {
        x.last = o.createdAt; x.lastVs = o.number; x.name = c.name || x.name;
        if (c.phone) x.phone = c.phone;
        if (o.company) { x.company = o.company.name || ''; x.ico = o.company.ico || ''; }
        if (o.source && o.source.src) { x.src = o.source.src; x.camp = o.source.camp || ''; }
      }
      if (!x.phone && c.phone) x.phone = c.phone;
      if (!x.company && o.company) { x.company = o.company.name || ''; x.ico = o.company.ico || ''; }
      if (o.marketing && o.marketing.consent) { x.consent = true; if (String(o.marketing.at || '') > x.consentAt) x.consentAt = o.marketing.at; }
      if (o.status === 'cancelled') { x.cancelled++; return; }
      x.orders++;
      x.ordered += o.total || 0;
      (o.items || []).forEach(function (i) { x.products[i.name] = (x.products[i.name] || 0) + (i.qty || 0); });
      if (o.status === 'paid') {
        x.paidOrders++;
        x.paidSum += o.total || 0;
        (o.items || []).forEach(function (i) { x.vouchers += i.qty || 0; });
      }
    });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return String(b.last).localeCompare(String(a.last)); });
  }
  var hasConsent = function (x) { return x.consent && !x.optOut; };
  function filteredCustomers() {
    var q = plainLow(($('[data-cust-search]').value || '').trim());
    var f = $('[data-cust-filter]').value;
    return customerList().filter(function (x) {
      if (f === 'paid' && !x.paidOrders) return false;
      if (f === 'unpaid' && (x.paidOrders || !x.orders)) return false;
      if (f === 'repeat' && x.orders < 2) return false;
      if (f === 'consent' && !hasConsent(x)) return false;
      if (f === 'company' && !x.company) return false;
      if (!q) return true;
      return plainLow([x.name, x.email, x.phone, x.company, x.ico].join(' ')).indexOf(q) !== -1;
    });
  }
  var productText = function (x) { return Object.keys(x.products).map(function (n) { return x.products[n] + '× ' + n; }).join(', '); };
  function renderCustomers() {
    if (!state.data) return;
    var all = customerList();
    var list = filteredCustomers();
    var paid = all.filter(function (x) { return x.paidOrders; }).length;
    var repeat = all.filter(function (x) { return x.orders >= 2; }).length;
    var consent = all.filter(hasConsent).length;
    $('[data-cust-sum]').innerHTML = '<strong>' + num(all.length) + '</strong> zákazníků · zaplatilo <strong>' + num(paid) + '</strong> · objednali víckrát <strong>' + num(repeat) + '</strong> · souhlas s novinkami <strong>' + num(consent) + '</strong>' +
      (list.length !== all.length ? ' · zobrazeno ' + num(list.length) : '');
    table($('[data-customers]'), [{ t: 'Zákazník' }, { t: 'Objednávky', num: 1 }, { t: 'Co kupuje' }, { t: 'Zaplaceno', num: 1 }, { t: 'Poslední objednávka' }, { t: 'Zdroj' }, { t: 'Novinky e-mailem' }],
      list.map(function (x) {
        var news = x.optOut ? 'odvolal' + (x.consent ? ' <button type="button" class="link" data-optout="' + esc(x.email) + '" data-v="0">vrátit</button>' : '')
          : x.consent ? '<strong>ano</strong><br><span class="muted">od ' + esc(dt(x.consentAt)) + '</span><br><button type="button" class="link" data-optout="' + esc(x.email) + '" data-v="1">odvolat</button>'
          : '<span class="muted">ne</span>';
        return '<tr data-vs="' + esc(x.lastVs) + '"><td><strong>' + esc(x.name) + '</strong><br><span class="muted">' + esc(x.email) + (x.phone ? ' · ' + esc(x.phone) : '') + (x.company ? '<br>' + esc(x.company) + ' (IČO ' + esc(x.ico) + ')' : '') + '</span></td>' +
          '<td class="num">' + num(x.orders) + (x.orders ? '<br><span class="muted">zapl. ' + num(x.paidOrders) + '</span>' : '') + (x.cancelled ? '<br><span class="muted">storno ' + num(x.cancelled) + '</span>' : '') + '</td>' +
          '<td>' + esc(productText(x)) + '</td>' +
          '<td class="num">' + czk(x.paidSum) + (x.ordered > x.paidSum ? '<br><span class="muted">objednáno ' + czk(x.ordered) + '</span>' : '') + '</td>' +
          '<td>' + esc(dt(x.last)) + '<br><span class="muted">' + esc(x.lastVs) + '</span></td>' +
          '<td>' + esc(srcLabel(x.src)) + (x.camp ? '<br><span class="muted">' + esc(x.camp) + '</span>' : '') + '</td>' +
          '<td>' + news + '</td></tr>';
      }), 'Žádní zákazníci.');
  }
  $('[data-cust-search]').addEventListener('input', renderCustomers);
  $('[data-cust-filter]').addEventListener('change', renderCustomers);
  $('[data-customers]').addEventListener('click', function (e) {
    var b = e.target.closest('[data-optout]');
    if (b) {
      var addr = b.getAttribute('data-optout'), out = b.getAttribute('data-v') === '1';
      if (out && !confirm('Označit, že ' + addr + ' nechce dostávat novinky? E-mail se pak nebude kopírovat ani exportovat jako souhlas.')) return;
      b.disabled = true;
      action({ action: 'marketingOptOut', email: addr, optOut: out }).then(function (r) {
        if (!r.ok) { flash(r.error || 'Změna se nezdařila.', true); b.disabled = false; return; }
        var set = state.data.marketingOptOut = (state.data.marketingOptOut || []).filter(function (e) { return e !== addr; });
        if (out) set.push(addr);
        flash(out ? 'Souhlas odvolán – ' + addr : 'Souhlas vrácen – ' + addr);
        renderCustomers();
      }).catch(function () { b.disabled = false; flash('Změna se nezdařila.', true); });
      return;
    }
    var tr = e.target.closest('tr[data-vs]');
    if (tr) openOrder(tr.getAttribute('data-vs'));
  });
  $('#cust-csv').addEventListener('click', function () {
    var rows = [['Jméno', 'E-mail', 'Telefon', 'Firma', 'IČO', 'Objednávky', 'Zaplacené objednávky', 'Stornované', 'Zaplacené vouchery (ks)', 'Zaplaceno Kč', 'Objednáno Kč', 'Co kupuje', 'První objednávka', 'Poslední objednávka', 'Poslední VS', 'Zdroj', 'Kampaň', 'Souhlas s novinkami', 'Souhlas od']];
    filteredCustomers().forEach(function (x) {
      rows.push([x.name, x.email, x.phone, x.company, x.ico, x.orders, x.paidOrders, x.cancelled, x.vouchers, x.paidSum, x.ordered, productText(x),
        x.first, x.last, x.lastVs, srcLabel(x.src), x.camp, hasConsent(x) ? 'ano' : x.optOut ? 'odvolal' : 'ne', hasConsent(x) ? x.consentAt : '']);
    });
    downloadCsv(rows, 'zakaznici-' + new Date().toISOString().slice(0, 10) + '.csv');
  });
  $('#cust-emails').addEventListener('click', function () {
    var emails = customerList().filter(hasConsent).map(function (x) { return x.email; });
    if (!emails.length) return flash('Zatím nikdo nedal souhlas s novinkami – souhlas je v pokladně od 21. 12. 2026.', true);
    var v = emails.join(', ');
    (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(function () { flash('Zkopírováno ' + emails.length + ' e-mailů se souhlasem.'); })
      .catch(function () { window.prompt('E-maily se souhlasem:', v); });
  });

  /* ---------- Dotazy z AI asistenta ---------- */
  var Q_OUT = { ok: 'odpověděl', refusal: 'odmítl', empty: 'bez odpovědi', error: 'chyba' };
  var qTopicsFilled = false;
  function filteredQuestions() {
    var L = state.data.assistantLog;
    if (!L) return [];
    var q = plainLow(($('[data-q-search]').value || '').trim());
    var t = $('[data-q-topic]').value, only = $('[data-q-only]').value;
    return L.items.filter(function (x) {
      if (t && x.topic !== t) return false;
      if (only === 'phone' && !x.phone) return false;
      if (only === 'first' && x.turn !== 1) return false;
      if (only === 'fail' && x.outcome === 'ok') return false;
      return !q || plainLow(x.q + ' ' + x.a).indexOf(q) !== -1;
    });
  }
  function renderQuestions() {
    var L = state.data && state.data.assistantLog;
    if (!L) {
      $('[data-q-kpis]').innerHTML = '';
      table($('[data-q-topics]'), [{ t: 'Téma' }], [], 'Záznam dotazů není k dispozici.');
      table($('[data-q-list]'), [{ t: 'Dotaz' }], [], 'Záznam dotazů není k dispozici.');
      return;
    }
    if (!qTopicsFilled && L.labels) {
      $('[data-q-topic]').innerHTML = '<option value="">Všechna témata</option>' + Object.keys(L.labels).map(function (k) { return '<option value="' + esc(k) + '">' + esc(L.labels[k]) + '</option>'; }).join('');
      qTopicsFilled = true;
    }
    var items = L.items;
    var convs = {};
    items.forEach(function (x) { if (x.cid) convs[x.cid] = 1; });
    var phone = items.filter(function (x) { return x.phone; }).length;
    var fail = items.filter(function (x) { return x.outcome !== 'ok'; }).length;
    var week = L.topics.reduce(function (s, t) { return s + t.week; }, 0);
    $('[data-q-kpis]').innerHTML =
      kpi('Dotazy za 30 dní', num(L.total), num(week) + ' za posledních 7 dní', true) +
      kpi('Konverzace', num(Object.keys(convs).length), 'z načtených ' + num(items.length) + ' dotazů') +
      kpi('Odkázal na telefon', pct(phone, items.length), num(phone) + ' dotazů') +
      kpi('Bez odpovědi', num(fail), 'chyba nebo odmítnutí');
    table($('[data-q-topics]'), [{ t: 'Téma' }, { t: '7 dní', num: 1 }, { t: '30 dní', num: 1 }, { t: 'Podíl', num: 1 }],
      L.topics.filter(function (t) { return t.count; }).map(function (t) {
        return '<tr><td>' + esc(t.label) + '</td><td class="num">' + num(t.week) + '</td><td class="num">' + num(t.count) + '</td><td class="num">' + pct(t.count, L.total) + '</td></tr>';
      }), 'Zatím žádné dotazy – ukládají se od 21. 12. 2026.');
    var list = filteredQuestions();
    $('[data-q-sum]').innerHTML = 'Zobrazeno <strong>' + num(list.length) + '</strong> z ' + num(items.length) + ' posledních dotazů (30 dní).';
    var PAGE = { '/': 'Úvod', '/o-zamku': 'O zámku', '/pokladna': 'Pokladna', '/obchodni-podminky': 'Obch. podmínky', '/ochrana-osobnich-udaju': 'Ochrana údajů', '/reklamace': 'Reklamace', '/uplatneni-voucheru': 'Uplatnění voucheru', '/zamecky-pobyt-pro-dva': 'Zámecký pobyt', '/wellness-pobyt-pro-dva': 'Wellness pobyt', '/romanticky-pobyt-pro-dva': 'Romantika', jine: 'Jiná' };
    table($('[data-q-list]'), [{ t: 'Kdy' }, { t: 'Téma' }, { t: 'Dotaz' }, { t: 'Odpověď asistenta' }, { t: 'Stránka' }],
      list.map(function (x) {
        var a = String(x.a || '');
        var flags = (x.turn > 1 ? '<span class="muted">' + x.turn + '. dotaz v konverzaci</span>' : '') + (x.phone ? (x.turn > 1 ? ' · ' : '') + '<span class="muted">odkázal na telefon</span>' : '');
        return '<tr><td>' + esc(dt(x.at)) + '</td><td>' + esc((L.labels && L.labels[x.topic]) || x.topic) + '</td><td><strong>' + esc(x.q) + '</strong>' + (flags ? '<br>' + flags : '') + '</td>' +
          '<td>' + (x.outcome !== 'ok' ? '<span class="badge badge--cancelled">' + esc(Q_OUT[x.outcome] || x.outcome) + '</span> ' : '') +
          (a.length > 240 ? '<details><summary>' + esc(a.slice(0, 200)) + '…</summary>' + esc(a) + '</details>' : esc(a)) + '</td>' +
          '<td>' + esc(PAGE[x.page] || x.page || '') + '</td></tr>';
      }), 'Žádné dotazy.');
  }
  $('[data-q-search]').addEventListener('input', renderQuestions);
  $('[data-q-topic]').addEventListener('change', renderQuestions);
  $('[data-q-only]').addEventListener('change', renderQuestions);
  $('#q-csv').addEventListener('click', function () {
    var L = state.data && state.data.assistantLog;
    var rows = [['Kdy', 'Téma', 'Dotaz', 'Odpověď', 'Výsledek', 'Pořadí v konverzaci', 'Konverzace', 'Odkázal na telefon', 'Stránka']];
    filteredQuestions().forEach(function (x) {
      rows.push([x.at, (L.labels && L.labels[x.topic]) || x.topic, x.q, x.a, Q_OUT[x.outcome] || x.outcome, x.turn, x.cid || '', x.phone ? 'ano' : 'ne', x.page]);
    });
    downloadCsv(rows, 'dotazy-ai-' + new Date().toISOString().slice(0, 10) + '.csv');
  });

  /* Pomocníci pro záložku Pobyty (js/admin-stays.js) */
  window.PDE_ADMIN = {
    $: $, $$: $$, esc: esc, num: num, dt: dt, czk: czk, api: api, flash: flash, table: table, kpi: kpi, plain: plainLow, downloadCsv: downloadCsv,
    state: state, setTab: setTab, reload: load, openOrder: openOrder, modal: modal, closeModal: closeModal
  };

  /* ---------- Start ---------- */
  var initial = (location.hash || '').slice(1);
  if (TITLES[initial]) setTab(initial);
  load();
})();
