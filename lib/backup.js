/* ==========================================================================
   Záloha dat e-shopu e-mailem (mimo databázi i Vercel)
     každý den po 21:00 (pražského času) kompletní záloha: objednávky
     se zákazníky (jména, e-maily, telefony), platby a vouchery jako CSV + JSON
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

const DAILY_HOUR = 21;

const recipients = () => (process.env.BACKUP_EMAIL || email.notifyAddress()).split(',').map((s) => s.trim()).filter(Boolean);
const when = (iso) => (iso ? new Date(iso).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' }) : '');
const csv = (rows) => '﻿' + rows.map((r) => r.map((c) => '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"').join(';')).join('\r\n');
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');

async function build(now = new Date()) {
  const [list, vouchers, unmatchedRaw, fioLast] = await Promise.all([
    orders.listAllOrders(),
    orders.listAllVouchers(),
    store.cmd('LRANGE', 'payments:unmatched', 0, -1),
    store.getJSON('fio:last')
  ]);
  const unmatched = (unmatchedRaw || []).map((r) => JSON.parse(r));
  const byOrder = Object.fromEntries(list.map((o) => [o.number, o]));
  const L = orders.STATUS_LABELS;

  const orderRows = [['Číslo / VS', 'Vytvořeno', 'Stav', 'Zaplaceno dne', 'Jméno', 'E-mail', 'Telefon', 'Firma', 'IČO', 'DIČ', 'Adresa firmy',
    'Položky', 'Cena', 'Zaplaceno Kč', 'Platby', 'Vouchery', 'Obdarovaný', 'Věnování', 'Poznámka zákazníka', 'Připomínky', 'Zdroj', 'Kampaň', 'Souhlas Meta']];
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
      o.meta && o.meta.consent ? 'ano' : 'ne']);
    for (const p of o.payments || []) {
      payRows.push([p.date, p.amount, p.currency || 'CZK', p.vs, p.name, p.account, p.message, p.id, o.number, o.paidManually ? 'spárováno ručně' : 'spárováno']);
    }
  }
  for (const p of unmatched) payRows.push([p.date, p.amount, p.currency || 'CZK', p.vs, p.name, p.account, p.message, p.id, '', 'nespárováno: ' + (p.reason || '')]);

  const VS = { active: 'aktivní', used: 'uplatněný', cancelled: 'zrušený' };
  const voucherRows = [['Kód', 'Typ', 'Hodnota Kč', 'Stav', 'Vystaveno', 'Uplatněno', 'Poznámka', 'Objednávka', 'Zákazník', 'E-mail', 'Telefon', 'Obdarovaný']];
  for (const v of vouchers.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    const o = byOrder[v.order] || {};
    const c = o.customer || {};
    voucherRows.push([v.code, v.name, v.value, VS[v.status] || v.status, when(v.createdAt), when(v.usedAt), v.usedNote, v.order, c.name, c.email, c.phone, o.recipientName]);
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
    payments: payRows.length - 1 - unmatched.length,
    unmatched: unmatched.length
  };
  const day = pragueDay(now);
  const json = JSON.stringify({ format: 'palazzo-backup-1', generatedAt: now.toISOString(), summary, orders: list, vouchers, unmatchedPayments: unmatched, fioLast }, null, 1);
  return {
    summary,
    attachments: [
      { filename: `objednavky-${day}.csv`, content: b64(csv(orderRows)) },
      { filename: `vouchery-${day}.csv`, content: b64(csv(voucherRows)) },
      { filename: `platby-${day}.csv`, content: b64(csv(payRows)) },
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

module.exports = { build, send, maybeDaily, recipients, DAILY_HOUR };
