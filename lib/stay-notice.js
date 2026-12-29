/* ==========================================================================
   Jednorázový e-mail kupujícím: „termín pobytu si můžete vybrat online“
     – jeden e-mail na adresu se všemi jejími volnými vouchery
     – jen zaplacené objednávky, kterým voucher e-mailem odešel, a jen aktivní
       vouchery bez termínu; kdo dostal voucher až po spuštění, odkaz už má v něm
     – spouští se v administraci (Pobyty → Nastavení), rozesílá cron /api/cron/fio
       po částech 8–20 h; denní počet hlídá, aby zbylo místo na e-maily z prodeje
   Odeslání se zapíše k objednávce (stayNoticeAt), nikdo ho nedostane dvakrát.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const store = require('./store');
const orders = require('./orders');
const stays = require('./stays');
const email = require('./email');
const { pragueHour } = require('./reminders');

const KEY = 'stay:notice';
const LAUNCH = '2026-12-29T09:45:00.000Z';   // od té doby je odkaz na výběr termínu přímo v e-mailu s voucherem
const HOURS = [8, 20];
const PER_RUN = 25;
const PER_DAY = 40;
const SUBJECT = 'Vyberte si termín pobytu na zámku – online rezervace jsou spuštěné';

const siteUrl = () => (process.env.SITE_URL || 'https://www.palazzo-d-este.cz').replace(/\/$/, '');
const day = (now = Date.now()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(new Date(now));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const getState = async () => (await store.getJSON(KEY)) || { status: 'off', sent: 0 };

/* Komu e-mail ještě patří */
async function recipients() {
  const [list, vouchers, booked] = await Promise.all([orders.listAllOrders(), orders.listAllVouchers(), stays.listAll()]);
  const busy = new Set(booked.filter((b) => !b.test && stays.occupies(b)).map((b) => b.code));
  const free = new Set(vouchers.filter((v) => v.status === 'active' && !busy.has(v.code)).map((v) => v.code));
  const people = new Map();
  let undelivered = 0;
  for (const o of list.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    if (o.status !== 'paid' || !(o.vouchers || []).length) continue;
    if (!o.voucherEmailSentAt) { undelivered++; continue; }
    if (o.stayNoticeAt || o.stayNoticeError || o.voucherEmailSentAt > LAUNCH) continue;
    const mine = o.vouchers.filter((v) => free.has(v.code));
    const to = String((o.customer || {}).email || '').trim().toLowerCase();
    if (!mine.length || !to) continue;
    const p = people.get(to) || { to, orders: [], vouchers: [] };
    p.name = o.customer.name;
    p.orders.push(o.number);
    mine.forEach((v) => p.vouchers.push({ code: v.code, id: v.id, name: v.name, recipient: (v.recipientName != null ? v.recipientName : o.recipientName) || '' }));
    people.set(to, p);
  }
  return { people: [...people.values()], undelivered };
}

async function info() {
  const [state, r] = await Promise.all([getState(), recipients()]);
  const today = Number(await store.cmd('GET', 'stay:notice:day:' + day())) || 0;
  return {
    status: state.status, sent: state.sent || 0, failed: state.failed || 0, today, perDay: state.perDay === undefined ? PER_DAY : state.perDay,
    remaining: r.people.length, vouchers: r.people.reduce((n, p) => n + p.vouchers.length, 0), undelivered: r.undelivered,
    startedAt: state.startedAt, finishedAt: state.finishedAt, waitUntil: state.waitUntil, error: state.error
  };
}

async function start({ perDay } = {}) {
  const n = perDay === null || perDay === '' || perDay === undefined ? null : Number(perDay);
  if (n !== null && (!Number.isInteger(n) || n < 1 || n > 5000)) throw new stays.StayError('Počet e-mailů za den musí být 1–5000, nebo prázdné = bez omezení.');
  if (!email.isConfigured()) throw new stays.StayError('E-maily nejsou aktivní (chybí RESEND_API_KEY).');
  const s = await getState();
  await store.setJSON(KEY, { status: 'running', perDay: n, sent: s.sent || 0, failed: s.failed || 0, startedAt: s.startedAt || new Date().toISOString() });
}
async function stop() {
  const s = await getState();
  if (s.status === 'running') await store.setJSON(KEY, Object.assign(s, { status: 'paused' }));
}

const SAMPLE = { name: 'Jana Nováková', vouchers: [{ code: 'PDE-UKZK-2026', name: 'Romantika na zámku – 1 noc', recipient: 'Petr Novák' }] };
const preview = () => email.stayNoticeEmail(SAMPLE, siteUrl());
async function sendTest(to) {
  const addr = String(to || '').trim() || email.notifyAddress();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(addr)) throw new stays.StayError('Vyplňte platný e-mail.');
  try { await email.sendEmail({ to: addr, subject: '[UKÁZKA] ' + SUBJECT, html: preview(), replyTo: email.HOTEL.email }); }
  catch (e) { throw new stays.StayError('Ukázku se nepodařilo odeslat: ' + e.message.slice(0, 160)); }
  return addr;
}

async function mark(numbers, patch, text) {
  for (const n of numbers) {
    const o = await orders.getOrder(n);
    if (!o) continue;
    Object.assign(o, patch);
    orders.addHistory(o, text, 'automaticky');
    await orders.saveOrder(o);
  }
}

/* Volá cron každých 5 minut */
async function run({ now = Date.now(), gap = 600 } = {}) {
  const s = await getState();
  if (s.status !== 'running') return null;
  const h = pragueHour(new Date(now));
  if (h < HOURS[0] || h >= HOURS[1]) return { skipped: 'mimo 8–20 h' };
  const today = day(now);
  if (s.waitUntil && today < s.waitUntil) return { skipped: 'denní limit e-mailů, pokračuje ' + s.waitUntil };
  if ((await store.cmd('SET', 'stay:notice:lock', '1', 'NX', 'EX', 240)) !== 'OK') return { skipped: 'právě běží' };
  const res = { sent: 0, failed: 0 };
  let error = '', waitUntil = '';
  try {
    const dayKey = 'stay:notice:day:' + today;
    const already = Number(await store.cmd('GET', dayKey)) || 0;
    const { people } = await recipients();
    const { auto } = await stays.getConfig();
    const room = s.perDay ? Math.max(0, s.perDay - already) : Infinity;
    for (const p of people.slice(0, Math.min(PER_RUN, room))) {
      try {
        await email.sendEmail({
          to: p.to, subject: SUBJECT, html: email.stayNoticeEmail(Object.assign({ auto }, p), siteUrl()), replyTo: email.HOTEL.email,
          idempotencyKey: 'stay-notice-' + crypto.createHash('sha256').update(p.to).digest('hex').slice(0, 32)
        });
      } catch (e) {
        error = e.message.slice(0, 200);
        if (/HTTP 429/.test(e.message)) { if (/quota/i.test(e.message)) waitUntil = day(now + 864e5); break; }
        if (!/HTTP 4\d\d/.test(e.message) || /HTTP 40[13]/.test(e.message)) break;   // výpadek nebo klíč: zkusí se příště
        await mark(p.orders, { stayNoticeError: error }, 'E-mail o online rezervaci termínu se nepodařilo doručit: ' + error.slice(0, 120));
        res.failed++;
        continue;
      }
      await mark(p.orders, { stayNoticeAt: new Date().toISOString() }, 'Odeslán e-mail: termín pobytu si lze vybrat online');
      await store.pipeline([['INCR', dayKey], ['EXPIRE', dayKey, 3 * 86400]]);
      res.sent++;
      await wait(gap);
    }
    const left = people.length - res.sent - res.failed;
    const fresh = await getState();                                     // mezitím ho mohl někdo zastavit
    const next = Object.assign({}, fresh, { sent: (fresh.sent || 0) + res.sent, failed: (fresh.failed || 0) + res.failed, error: error || undefined, waitUntil: waitUntil || undefined });
    if (!left && fresh.status === 'running') { next.status = 'done'; next.finishedAt = new Date().toISOString(); }
    await store.setJSON(KEY, next);
    res.left = left;
    if (error) res.error = error;
  } finally {
    await store.cmd('DEL', 'stay:notice:lock');
  }
  return res;
}

module.exports = { KEY, SUBJECT, LAUNCH, recipients, info, start, stop, preview, sendTest, run };
