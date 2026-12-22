/* ==========================================================================
   Naplnění nové databáze daty z odeslaných e-mailů (Resend)
   E-shop posílá hotelu vše důležité: denní zálohu (kompletní data v příloze),
   každou novou objednávku, zaplacení (platba + kódy voucherů) i nespárovanou
   platbu. Z toho se dá databáze obnovit, i když je původní nedostupná:
     1. poslední denní záloha (příloha zaloha-*.json)
     2. e-maily odeslané po ní: nové objednávky → zaplacení → připomínky → nespárované platby
   Všechno jde spustit opakovaně, nic se nezdvojí a nikomu nic neodchází.
   Volá api/admin/recover.js.
   ========================================================================== */
'use strict';

const store = require('./store');
const orders = require('./orders');
const outage = require('./outage');
const { restoreBackup } = require('./restore');
const { bankDetails, buildSpayd } = require('./payment');
const { formatCZK } = require('./http');
const CATALOG = require('../js/catalog.js');

const BY = 'obnova dat';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Resend: čtení odeslaných e-mailů ---------- */
async function resend(path) {
  const key = process.env.RESEND_READ_KEY || process.env.RESEND_API_KEY;
  if (!key) throw new Error('Chybí RESEND_API_KEY');
  const base = (process.env.RESEND_API_BASE || 'https://api.resend.com').replace(/\/$/, '');
  for (let i = 0; ; i++) {
    const res = await fetch(base + path, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(15000) });
    if (res.status === 429 && i < 6) { await sleep(1100); continue; }
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const m = (json && (json.message || json.name)) || '';
      const e = new Error('Resend HTTP ' + res.status + (m ? ': ' + String(m).slice(0, 160) : ''));
      if (res.status === 401 || res.status === 403 || /restricted/i.test(m)) e.code = 'key';
      throw e;
    }
    return json;
  }
}

function typeOf(subject) {
  const s = String(subject || '');
  let m;
  if (/^Záloha e-shopu/.test(s)) return { type: 'backup' };
  if ((m = /Nová objednávka voucherů č\. (\d{10})/.exec(s))) return { type: 'order', vs: m[1] };
  if ((m = /^Zaplaceno: objednávka (\d{10})/.exec(s))) return { type: 'paid', vs: m[1] };
  if ((m = /^Připomínka platby – objednávka č\. (\d{10})/.exec(s))) return { type: 'reminder', vs: m[1] };
  if (/^Nespárovaná platba /.test(s)) return { type: 'unmatched' };
  if ((m = /^Potvrzení objednávky č\. (\d{10})/.exec(s))) return { type: 'confirm', vs: m[1] };
  return null;
}

/* Najde poslední zálohu a e-maily odeslané po ní (nejstarší první) */
async function scan({ maxPages = 25 } = {}) {
  const emails = [];
  let after = '';
  let backup = null;
  let scanned = 0;
  for (let p = 0; p < maxPages; p++) {
    const r = await resend('/emails?limit=100' + (after ? '&after=' + encodeURIComponent(after) : ''));
    const list = (r && r.data) || [];
    scanned += list.length;
    for (const e of list) {
      const t = typeOf(e.subject);
      if (!t || ['failed', 'canceled'].includes(e.last_event)) continue;
      if (t.type === 'backup') { backup = { id: e.id, at: e.created_at, subject: e.subject }; break; }
      emails.push(Object.assign({ id: e.id, at: e.created_at }, t));
    }
    if (backup || !list.length || !r.has_more) break;
    after = list[list.length - 1].id;
    await sleep(250);
  }
  const rank = { order: 0, paid: 1, reminder: 2, unmatched: 3, confirm: 4 };
  emails.sort((a, b) => rank[a.type] - rank[b.type] || String(a.at).localeCompare(String(b.at)));
  const counts = {};
  emails.forEach((e) => { counts[e.type] = (counts[e.type] || 0) + 1; });
  return { backup, emails, counts, scanned };
}

async function loadBackup(id) {
  const r = await resend(`/emails/${encodeURIComponent(id)}/attachments?limit=100`);
  const a = ((r && r.data) || []).find((x) => /^zaloha-.*\.json$/.test(x.filename || ''));
  if (!a) throw new Error('V e-mailu se zálohou není příloha zaloha-*.json');
  const res = await fetch(a.download_url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('Přílohu se zálohou se nepodařilo stáhnout (HTTP ' + res.status + ')');
  return res.json();
}

/* ---------- Čtení našich šablon (lib/email.js) ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', times: '×', '#39': "'", '#x27': "'" };
const text = (h) => String(h == null ? '' : h).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&(#?\w+);/g, (m, k) => (k in ENT ? ENT[k] : m)).replace(/\u00a0/g, ' ').trim();
const dash = (s) => (s === '—' ? '' : s);
const same = (a, b) => String(a).replace(/\s+/g, ' ').trim() === String(b).replace(/\s+/g, ' ').trim();   // částky v názvech mají nezlomitelné mezery
const money = (s) => Number(String(s).replace(/[^\d,.-]/g, '').replace(',', '.'));
const pick = (html, re) => { const m = re.exec(html); return m ? text(m[1]) : ''; };

function parseItems(html) {
  const re = /<td[^>]*>([^<]*)<\/td>\s*<td[^>]*text-align:center[^>]*>\s*(\d+)\s*(?:&times;|×)\s*<\/td>\s*<td[^>]*text-align:right[^>]*>([^<]*)<\/td>/g;
  const items = [];
  let m;
  while ((m = re.exec(html))) {
    const name = text(m[1]);
    const qty = Number(m[2]);
    const total = money(m[3]);
    const id = Object.keys(CATALOG.vouchers).find((k) => k !== 'hodnotovy' && same(CATALOG.vouchers[k].name, name))
      || (name.startsWith(CATALOG.vouchers.hodnotovy.name) ? 'hodnotovy' : null);
    if (!id || !qty || !total) return null;
    const unit = total / qty;
    items.push({ id, amount: id === 'hodnotovy' ? unit : undefined,
      name: id === 'hodnotovy' ? CATALOG.vouchers[id].name + ' ' + formatCZK(unit) : CATALOG.vouchers[id].name,
      qty, unit, regular: CATALOG.vouchers[id].regular || unit, total });
  }
  return items.length ? items : null;
}

/* „Nová objednávka“ → záznam objednávky */
function parseOrder(html, vs, at) {
  const token = /#obnovit=([\w.-]+)/.exec(html);
  if (token) {
    const rec = outage.readToken(token[1]);        // objednávka z výpadku – odkaz nese úplná data
    if (rec && String(rec.number) === vs) return rec;
  }
  const items = parseItems(html);
  const total = money(pick(html, /Celkem: <strong>([^<]*)<\/strong>/));
  if (!items || items.reduce((s, i) => s + i.total, 0) !== total) return null;
  const c = /<strong>Zákazník:<\/strong>([\s\S]*?)<br>\s*E-mail:\s*<a[^>]*>([\s\S]*?)<\/a><br>\s*Telefon:([\s\S]*?)<\/p>/.exec(html);
  if (!c) return null;
  const f = /<strong>Firma:<\/strong>([\s\S]*?)<br>\s*IČO:\s*(\d+)(?:\s*·\s*DIČ:\s*(\w+))?<br>([\s\S]*?)<\/p>/.exec(html);
  let company = null;
  if (f) {
    const adr = dash(text(f[4]));
    const z = /^(?:(.*), )?(?:(\d{3} ?\d{2}) ?)?(.*)$/.exec(adr) || [];
    company = { name: text(f[1]), ico: f[2], dic: f[3] || '', street: z[1] || '', city: z[3] || '', zip: z[2] || '' };
  }
  const recipients = dash(pick(html, /<strong>Obdarovaní \/ věnování:<\/strong><br>([\s\S]*?)<\/p>/));
  const g = /^(?:Obdarovaný: ([^\n]*))?\n?(?:Věnování: ([\s\S]*))?$/.exec(recipients) || [];
  const bank = bankDetails();
  const created = pick(html, /Přijato ([^<]*)<\/p>/);
  return {
    number: vs,
    createdAt: Date.parse(created) ? created : at,
    status: 'pending',
    paidAmount: 0,
    history: [{ at: Date.parse(created) ? created : at, text: 'Objednávka přijata z webu', by: 'zákazník' }],
    items,
    total,
    saving: items.reduce((s, i) => s + (i.regular - i.unit) * i.qty, 0),
    customer: { name: text(c[1]), email: text(c[2]).toLowerCase(), phone: dash(text(c[3])) },
    company,
    recipients,
    recipientName: (g[1] || '').trim(),
    dedication: (g[2] || '').trim(),
    note: dash(pick(html, /<strong>Poznámka:<\/strong><br>([\s\S]*?)<\/p>/)),
    payment: 'prevod',
    source: { src: '', camp: '' },
    meta: { consent: false },
    marketing: { consent: false },
    paymentInfo: { method: 'qr', recipient: bank.recipient, account: bank.account, iban: bank.iban, vs, amount: total,
      message: 'Voucher Palazzo ' + vs, spayd: buildSpayd({ iban: bank.iban, amount: total, vs, recipient: bank.recipient }), qrUrl: `/api/qr?vs=${vs}&amount=${total}` },
    confirmationEmailSent: true
  };
}

/* „Zaplaceno“ → platby a kódy voucherů */
function parsePaid(html) {
  const pays = /<strong>Platby:<\/strong><br>([\s\S]*?)<\/p>/.exec(html);
  const payments = [];
  for (const line of pays ? pays[1].split(/<br\s*\/?>/) : []) {
    const m = /^(\S+) · ([^·]+?) · (.*?) · VS (\S+)(?: · ([\s\S]*?))? · ID (\S+)$/.exec(text(line));
    if (!m) return null;
    const who = /^(.*?)\s*(\S*\d\S*\/\d{4}|[A-Z]{2}\d{2}\w{10,})?$/.exec(m[3].trim()) || [];
    payments.push({ id: m[6], date: m[1], amount: money(m[2]), currency: 'CZK', vs: dash(m[4]), name: (who[1] || '').trim(), account: who[2] || '', message: m[5] || '' });
  }
  const v = /<strong>Vystavené vouchery:<\/strong><br>([\s\S]*?)<\/p>/.exec(html);
  const codes = [];
  for (const line of v ? v[1].split(/<br\s*\/?>/) : []) {
    const m = /^(PDE-[A-Z0-9]{4}-[A-Z0-9]{4}) – (.+)$/.exec(text(line));
    if (m) codes.push({ code: m[1], name: m[2] });
  }
  return { payments, codes, manual: /spárována ručně/.test(html), emailed: /Vouchery byly zákazníkovi odeslány/.test(html) };
}

/* „Nespárovaná platba“ */
function parseUnmatched(html, at) {
  const lines = text((/<h1[\s\S]*?<\/h1>\s*<p>([\s\S]*?)<\/p>/.exec(html) || [])[1]).split('\n');
  const get = (k) => { const l = lines.find((x) => x.startsWith(k + ': ')); return l ? dash(l.slice(k.length + 2).trim()) : ''; };
  const who = /^(.*) \((.*)\)$/.exec(get('Plátce')) || [];
  const id = get('ID pohybu');
  if (!id) return null;
  return { reason: get('Důvod'), at, id, date: get('Datum'), amount: money(get('Částka')), currency: 'CZK', vs: get('VS'), name: dash(who[1] || ''), account: dash(who[2] || ''), message: get('Zpráva') };
}

/* ---------- Zápis ---------- */
async function applyOne(e, html) {
  if (e.type === 'order') {
    if (await orders.getOrder(e.vs)) return { state: 'už je v databázi' };
    const rec = parseOrder(html, e.vs, e.at);
    if (!rec) return { state: 'nečitelné', problem: true };
    orders.addHistory(rec, 'Objednávka obnovena z e-mailu hotelu (výpadek databáze)', BY);
    const ok = await store.cmd('SET', 'order:' + e.vs, JSON.stringify(rec), 'NX');
    await store.cmd('ZADD', 'orders', Date.parse(rec.createdAt) || Date.parse(e.at), e.vs);
    return { state: ok === 'OK' ? 'doplněno' : 'už je v databázi', total: rec.total };
  }
  if (e.type === 'paid') {
    const o = await orders.getOrder(e.vs);
    if (!o) return { state: 'chybí objednávka', problem: true };
    if (o.status === 'paid' && (o.vouchers || []).length) return { state: 'už je v databázi' };
    const p = parsePaid(html);
    const count = o.items.reduce((s, i) => s + i.qty, 0);
    if (!p || p.codes.length !== count || p.codes.some((c) => !o.items.some((i) => same(i.name, c.name)))) return { state: 'nečitelné', problem: true };
    // nejdřív označit platbu za zpracovanou, aby ji kontrola Fio nezapočítala znovu
    if (p.payments.length) await store.cmd('SADD', 'fio:seen', ...p.payments.map((x) => x.id));
    const list = p.codes.map((c) => {
      const it = o.items.find((i) => same(i.name, c.name));
      const def = CATALOG.vouchers[it.id] || {};
      return { code: c.code, order: o.number, id: it.id, name: it.name,
        short: it.id === 'hodnotovy' ? 'Hodnota ' + it.unit + ' Kč na služby zámeckého hotelu' : (def.short || ''),
        value: it.unit, status: 'active', createdAt: e.at };
    });
    for (const v of list) await store.cmd('SET', 'voucher:' + v.code, JSON.stringify(v), 'NX');
    await store.cmd('SADD', 'vouchers', ...list.map((v) => v.code));
    const had = new Set((o.payments || []).map((x) => String(x.id)));
    o.payments = (o.payments || []).concat(p.payments.filter((x) => !had.has(x.id)));
    o.paidAmount = o.payments.length ? o.payments.reduce((s, x) => s + x.amount, 0) : (o.paidAmount || 0);
    o.status = 'paid';
    o.paidAt = e.at;
    o.paidManually = p.manual;
    o.vouchers = list.map((v) => ({ code: v.code, id: v.id, name: v.name, short: v.short, value: v.value }));
    if (p.emailed) o.voucherEmailSentAt = e.at;
    else o.voucherEmailError = 'Podle e-mailu hotelu vouchery neodešly – pošlete je znovu.';
    orders.addHistory(o, 'Zaplacení a vouchery obnoveny z e-mailu hotelu (výpadek databáze): ' + list.map((v) => v.code).join(', '), BY);
    await orders.saveOrder(o);
    return { state: 'doplněno', total: o.total };
  }
  if (e.type === 'reminder') {
    const o = await orders.getOrder(e.vs);
    if (!o) return { state: 'chybí objednávka', problem: true };
    if (o.remindedAt && Date.parse(o.remindedAt) >= Date.parse(e.at) - 60e3) return { state: 'už je v databázi' };
    o.remindedAt = e.at;
    o.reminders = (o.reminders || 0) + 1;
    orders.addHistory(o, 'Připomínka platby odeslána zákazníkovi (obnoveno z e-mailů)', BY);
    await orders.saveOrder(o);
    return { state: 'doplněno' };
  }
  if (e.type === 'unmatched') {
    const tx = parseUnmatched(html, e.at);
    if (!tx) return { state: 'nečitelné', problem: true };
    if (!Number(await store.cmd('SADD', 'fio:seen', tx.id))) return { state: 'už je v databázi' };
    await store.cmd('LPUSH', 'payments:unmatched', JSON.stringify(tx));
    return { state: 'doplněno', amount: tx.amount };
  }
  if (e.type === 'confirm') {
    // kontrola úplnosti: zákazník má potvrzení, ale objednávka v databázi není
    return (await orders.getOrder(e.vs)) ? { state: 'v pořádku' } : { state: 'chybí objednávka', problem: true };
  }
  return { state: 'přeskočeno' };
}

async function applyEmails(list) {
  const out = [];
  for (const raw of list.slice(0, 15)) {
    const e = { id: String(raw.id || ''), type: String(raw.type || ''), vs: String(raw.vs || ''), at: String(raw.at || '') };
    try {
      let html = '';
      if (['order', 'paid', 'unmatched'].includes(e.type)) {
        const m = await resend('/emails/' + encodeURIComponent(e.id));
        const t = typeOf(m && m.subject);           // typ a číslo bereme z e-mailu, ne z požadavku
        if (!t || t.type !== e.type || (t.vs || '') !== e.vs) throw new Error('nesedí předmět e-mailu');
        e.at = new Date(m.created_at || e.at).toISOString();
        html = m.html || '';
        await sleep(120);
      } else {
        e.at = new Date(e.at).toISOString();
      }
      out.push(Object.assign({ type: e.type, vs: e.vs || undefined }, await applyOne(e, html)));
    } catch (err) {
      if (err.code === 'key') throw err;
      out.push({ type: e.type, vs: e.vs || undefined, state: 'chyba: ' + err.message.slice(0, 120), problem: true });
    }
  }
  return out;
}

/* Hotovo: zapnout kontrolu plateb, připomínky a zálohy nad novou databází */
async function finish() {
  const [n, v] = await store.pipeline([['ZCARD', 'orders'], ['SCARD', 'vouchers']]);
  if (!Number(await store.cmd('SCARD', 'fio:seen'))) {
    return { ok: false, error: 'V databázi zatím nejsou zpracované platby ze zálohy – nejdřív načtěte zálohu.' };
  }
  await store.cmd('SET', store.READY_KEY, new Date().toISOString());
  return { ok: true, orders: Number(n), vouchers: Number(v) };
}

module.exports = { scan, loadBackup, restoreBackup, applyEmails, finish, parseOrder, parsePaid, parseUnmatched, typeOf };
