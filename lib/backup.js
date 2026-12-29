/* ==========================================================================
   Záloha dat e-shopu e-mailem (mimo databázi i Vercel)
     každý den po 21:00 (pražského času) kompletní záloha: databáze zákazníků,
     objednávky (jména, e-maily, telefony), platby, vouchery a rezervace pobytů jako CSV + JSON
     BACKUP_EMAIL   kam zálohu posílat (víc adres oddělte čárkou),
                    výchozí ORDER_NOTIFY_EMAIL (info@palazzo-d-este.cz)
   Navíc každá objednávka, platba i nespárovaná platba chodí hotelu e-mailem hned.
   ========================================================================== */
'use strict';

const store = require('./store');
const orders = require('./orders');
const email = require('./email');
const { pragueDay } = require('./http');
const { pragueHour } = require('./reminders');
const stays = require('./stays');
const STAY = require('../js/stay-rules.js');

const DAILY_HOUR = 21;

const recipients = () => (process.env.BACKUP_EMAIL || email.notifyAddress()).split(',').map((s) => s.trim()).filter(Boolean);
const when = (iso) => (iso ? new Date(iso).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' }) : '');
const csv = (rows) => '﻿' + rows.map((r) => r.map((c) => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');

async function build(now = new Date()) {
  const [list, vouchers, unmatchedRaw, fioLast, fioSeen, svetObruRaw, optOutRaw, stayList, stayConfig] = await Promise.all([
    orders.listAllOrders(),
    orders.listAllVouchers(),
    store.cmd('LRANGE', 'payments:unmatched', 0, -1),
    store.getJSON('fio:last'),
    store.cmd('SMEMBERS', 'fio:seen'),
    store.cmd('LRANGE', 'payments:svetobru', 0, -1),
    store.cmd('SMEMBERS', 'marketing:optout').catch(() => []),
    stays.listAll(),
    stays.getConfig()
  ]);
  const unmatched = (unmatchedRaw || []).map((r) => JSON.parse(r));
  const svetObru = (svetObruRaw || []).map((r) => JSON.parse(r));   // platby parku Svět obrů (nepatří Palazzo)
  const byOrder = Object.fromEntries(list.map((o) => [o.number, o]));
  const L = orders.STATUS_LABELS;

  const orderRows = [['Číslo / VS', 'Vytvořeno', 'Stav', 'Zaplaceno dne', 'Jméno', 'E-mail', 'Telefon', 'Firma', 'IČO', 'DIČ', 'Adresa firmy',
    'Položky', 'Cena', 'Zaplaceno Kč', 'Platby', 'Vouchery', 'Obdarovaný', 'Věnování', 'Poznámka zákazníka', 'Připomínky', 'Zdroj', 'Kampaň', 'Souhlas Meta', 'Souhlas s novinkami']];
  const payRows = [['Datum', 'Částka', 'Měna', 'VS', 'Plátce', 'Účet', 'Zpráva', 'ID pohybu', 'Objednávka', 'Stav']];
  for (const o of list.slice().reverse()) {
    const c = o.customer || {};
    const f = o.company || {};
    orderRows.push([o.number, when(o.createdAt), L[o.status] || o.status, when(o.paidAt), c.name, c.email, c.phone, f.name, f.ico, f.dic,
      [f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', '),
      (o.items || []).map((i) => i.qty + '× ' + i.name).join('; '), o.total, o.paidAmount || 0,
      (o.payments || []).map((p) => `${p.date} ${p.amount} Kč ${p.name || ''} ${p.account || ''}`.trim()).join('; '),
      (o.vouchers || []).map((v) => v.code).join(' '), o.recipientName, o.dedication, o.note,
      o.reminders ? `${o.reminders}× (poslední ${when(o.remindedAt)})` : '', o.source && o.source.src, o.source && o.source.camp,
      o.meta && o.meta.consent ? 'ano' : 'ne', o.marketing && o.marketing.consent ? 'ano ' + when(o.marketing.at) : 'ne']);
    for (const p of o.payments || []) {
      payRows.push([p.date, p.amount, p.currency || 'CZK', p.vs, p.name, p.account, p.message, p.id, o.number, o.paidManually ? 'spárováno ručně' : 'spárováno']);
    }
  }
  for (const p of unmatched) payRows.push([p.date, p.amount, p.currency || 'CZK', p.vs, p.name, p.account, p.message, p.id, '', 'nespárováno: ' + (p.reason || '')]);
  for (const p of svetObru) payRows.push([p.date, p.amount, p.currency || 'CZK', p.vs, p.name, p.account, p.message, p.id, '', 'Svět obrů – nepatří Palazzo (skryto)']);

  const VS = { active: 'aktivní', used: 'uplatněný', cancelled: 'zrušený' };
  const voucherRows = [['Kód', 'Typ', 'Hodnota Kč', 'Stav', 'Vystaveno', 'Uplatněno', 'Poznámka', 'Objednávka', 'Zákazník', 'E-mail', 'Telefon', 'Obdarovaný']];
  for (const v of vouchers.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    const o = byOrder[v.order] || {};
    const c = o.customer || {};
    voucherRows.push([v.code, v.name, v.value, VS[v.status] || v.status, when(v.createdAt), when(v.usedAt), v.usedNote, v.order, c.name, c.email, c.phone, v.recipientName != null ? v.recipientName : o.recipientName]);
  }

  // Databáze zákazníků (sloučeno podle e-mailu) – stejné údaje jako záložka Zákazníci v administraci
  const optOut = new Set((optOutRaw || []).map((e) => String(e).toLowerCase()));
  const customers = {};
  for (const o of list.slice().reverse()) {          // od nejstarší, aby poslední údaje vyhrály
    const c = o.customer || {};
    const key = String(c.email || '').trim().toLowerCase();
    if (!key) continue;
    const x = customers[key] = customers[key] || { email: key, orders: 0, paid: 0, paidAmount: 0, first: o.createdAt, consentAt: '' };
    x.name = c.name || x.name;
    x.phone = c.phone || x.phone;
    if (o.company && o.company.name) { x.company = o.company.name; x.ico = o.company.ico; }
    x.orders++;
    if (o.status === 'paid') { x.paid++; x.paidAmount += o.total || 0; }
    x.last = o.createdAt;
    if (o.marketing && o.marketing.consent) x.consentAt = o.marketing.at || o.createdAt;
  }
  const customerRows = [['E-mail', 'Jméno', 'Telefon', 'Firma', 'IČO', 'Objednávek', 'Zaplacených', 'Zaplaceno Kč', 'První objednávka', 'Poslední objednávka', 'Souhlas s novinkami', 'Odhlášen z novinek']];
  for (const x of Object.values(customers).sort((a, b) => String(b.last).localeCompare(String(a.last)))) {
    customerRows.push([x.email, x.name, x.phone, x.company, x.ico, x.orders, x.paid, x.paidAmount, when(x.first), when(x.last),
      x.consentAt ? 'ano ' + when(x.consentAt) : 'ne', optOut.has(x.email) ? 'ano' : '']);
  }

  // Rezervace pobytů na vouchery (záložka Pobyty); zkušební se nezálohují
  const bookings = stayList.filter((b) => !b.test);
  const stayRows = [['Rezervace', 'Stav', 'Příjezd', 'Odjezd', 'Nocí', 'Pokoj', 'Typ voucheru', 'Kód voucheru', 'Host', 'E-mail', 'Telefon', 'Poznámka hosta', 'Poznámka hotelu', 'Objednávka', 'Vytvořeno', 'Potvrzeno']];
  for (const b of bookings.slice().sort((x, y) => x.date.localeCompare(y.date))) {
    stayRows.push([b.id, stays.STATUS_LABELS[b.status] || b.status, STAY.format(b.date), STAY.format(stays.departure(b)), b.nights || 1, b.room ? stays.roomName(stayConfig, b.room) : '',
      b.voucherName, b.code, b.guest.name, b.guest.email, b.guest.phone, b.note, b.internal, b.order, when(b.createdAt), when(b.confirmedAt)]);
  }

  const sum = (arr) => arr.reduce((s, o) => s + (o.total || 0), 0);
  const st = (s) => list.filter((o) => o.status === s);
  const open = list.filter((o) => o.status === 'pending' || o.status === 'partial');
  const summary = {
    date: now.toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' }),
    orders: list.length, paid: st('paid').length, paidAmount: sum(st('paid')),
    pending: open.length, pendingAmount: open.reduce((s, o) => s + o.total - (o.paidAmount || 0), 0),
    cancelled: st('cancelled').length,
    vouchers: vouchers.length,
    vouchersActive: vouchers.filter((v) => v.status === 'active').length,
    vouchersUsed: vouchers.filter((v) => v.status === 'used').length,
    vouchersCancelled: vouchers.filter((v) => v.status === 'cancelled').length,
    stays: bookings.length,
    staysNew: bookings.filter((b) => b.status === 'new').length,
    staysConfirmed: bookings.filter((b) => b.status === 'confirmed').length,
    staysDone: bookings.filter((b) => b.status === 'done').length,
    customers: customerRows.length - 1,
    payments: payRows.length - 1 - unmatched.length - svetObru.length,
    unmatched: unmatched.length
  };
  const day = pragueDay(now);
  // fioSeen = ID už zpracovaných pohybů z Fio; po obnově se tak platby nespárují podruhé
  const json = JSON.stringify({ format: 'palazzo-backup-1', generatedAt: now.toISOString(), summary, orders: list, vouchers,
    unmatchedPayments: unmatched, svetObruPayments: svetObru, fioSeen: fioSeen || [], fioLast, marketingOptOut: Array.from(optOut), stays: bookings, stayConfig }, null, 1);
  return {
    summary,
    attachments: [
      { filename: `zakaznici-${day}.csv`, content: b64(csv(customerRows)) },
      { filename: `objednavky-${day}.csv`, content: b64(csv(orderRows)) },
      { filename: `vouchery-${day}.csv`, content: b64(csv(voucherRows)) },
      { filename: `platby-${day}.csv`, content: b64(csv(payRows)) },
      { filename: `rezervace-${day}.csv`, content: b64(csv(stayRows)) },
      { filename: `zaloha-${day}.json`, content: b64(json) }
    ]
  };
}

async function send({ reason = 'denní', now = new Date() } = {}) {
  if (!email.isConfigured()) throw new Error('E-maily nejsou aktivní (chybí RESEND_API_KEY)');
  const { summary, attachments } = await build(now);
  const to = recipients();
  const record = { at: now.toISOString(), reason, to, summary, ok: false };
  try {
    await email.sendEmail({
      to,
      subject: `Záloha e-shopu ${summary.date} – ${summary.orders} objednávek, ${summary.paid} zaplaceno, ${summary.vouchers} voucherů`,
      html: email.backupEmail(summary),
      attachments
    });
    record.ok = true;
  } catch (e) {
    record.error = e.message.slice(0, 200);
  }
  await store.setJSON('backup:last', record);
  if (record.ok) await store.setJSON('backup:lastOk', record);
  if (!record.ok) throw new Error(record.error);
  return record;
}

/* ---------- ZIP ke stažení z administrace (bez dalších knihoven) ---------- */
const zlib = require('zlib');
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function zip(files, date = new Date()) {
  const time = (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day = ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(time, 10); head.writeUInt16LE(day, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(f.data.length, 22); head.writeUInt16LE(name.length, 26);
    parts.push(head, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(time, 12); c.writeUInt16LE(day, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    central.push(c, name);
    offset += head.length + name.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const README_TXT = `ZÁLOHA E-SHOPU PALAZZO D'ESTE
==============================
zakaznici-*.csv   databáze zákazníků (sloučeno podle e-mailu): kontakty, počet a hodnota objednávek, souhlas s novinkami
objednavky-*.csv  objednávky se zákazníky (jména, e-maily, telefony, firmy), platbami a kódy voucherů – otevřete v Excelu
vouchery-*.csv    všechny vystavené vouchery a jejich stav (aktivní / uplatněný / zrušený)
platby-*.csv      přijaté platby (spárované, nespárované i skryté platby parku Svět obrů)
rezervace-*.csv   termíny pobytů na vouchery: host, pokoj, typ voucheru a stav
zaloha-*.json     kompletní data pro obnovu

Obnova do nové databáze (Upstash Redis):
  KV_REST_API_URL=... KV_REST_API_TOKEN=... node scripts/restore-backup.js zaloha-RRRR-MM-DD.json
Celý postup přesunu webu je v README.md (kapitola „Přesun webu jinam a obnova ze zálohy“).
Soubory obsahují osobní údaje zákazníků – uchovávejte je bezpečně.
`;

async function archive(now = new Date()) {
  const { summary, attachments } = await build(now);
  const files = attachments.map((a) => ({ name: a.filename, data: Buffer.from(a.content, 'base64') }));
  files.push({ name: 'CTI-ME.txt', data: Buffer.from(README_TXT, 'utf8') });
  return { filename: `palazzo-zaloha-${pragueDay(now)}.zip`, summary, buffer: zip(files, now) };
}

/* Z cronu každých 5 minut: jednou denně po 21:00 */
async function maybeDaily(now = new Date()) {
  if (!email.isConfigured() || pragueHour(now) < DAILY_HOUR) return null;
  const key = 'backup:day:' + pragueDay(now);
  if ((await store.cmd('SET', key, '1', 'NX', 'EX', 2 * 86400)) !== 'OK') return null;
  try {
    return await send({ reason: 'denní', now });
  } catch (e) {
    await store.cmd('DEL', key);   // zkusí se znovu při dalším běhu
    console.error('BACKUP_FAILED', e.message);
    return { ok: false, error: e.message.slice(0, 200) };
  }
}

module.exports = { build, send, maybeDaily, recipients, archive, zip, DAILY_HOUR };
