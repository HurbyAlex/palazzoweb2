/* ==========================================================================
   Objednávky a vouchery v databázi (Upstash Redis)
     order:{vs}        JSON objednávky (vs = číslo objednávky = variabilní symbol)
     orders            ZSET čísel objednávek podle času vytvoření
     voucher:{kód}     JSON voucheru (stav active / used / cancelled)
   Stavy objednávky: pending (čeká na platbu), partial (zaplaceno částečně),
                     paid (zaplaceno), cancelled (stornováno)
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const store = require('./store');
const email = require('./email');
const CATALOG = require('../js/catalog.js');
const voucherLink = require('./voucher-link');

/* PDF knihovnu načítat až při použití – chyba v ní nesmí shodit objednávky ani platby */
function renderVoucherPdf(vouchers, order) {
  return require('./voucher-pdf').renderVoucherPdf(vouchers, order);
}

const STATUS_LABELS = { pending: 'Čeká na platbu', partial: 'Zaplaceno částečně', paid: 'Zaplaceno', cancelled: 'Stornováno' };

const orderKey = (vs) => 'order:' + vs;
const voucherKey = (code) => 'voucher:' + code;

function newVs() {
  // 10 číslic, první nikdy 0
  return String(1 + crypto.randomInt(9)) + String(crypto.randomInt(1e9)).padStart(9, '0');
}

async function createOrder(record) {
  for (let i = 0; i < 5; i++) {
    const vs = record.number || newVs();
    const o = Object.assign({}, record, { number: vs });
    const ok = await store.cmd('SET', orderKey(vs), JSON.stringify(o), 'NX');
    if (ok === 'OK') {
      await store.cmd('ZADD', 'orders', Date.parse(o.createdAt) || Date.now(), vs);
      return o;
    }
    record.number = null;
  }
  throw new Error('Nepodařilo se vytvořit číslo objednávky');
}

const getOrder = (vs) => store.getJSON(orderKey(String(vs)));
const saveOrder = (o) => store.setJSON(orderKey(o.number), o);

async function listOrders(limit = 1000) {
  const ids = await store.cmd('ZREVRANGE', 'orders', 0, limit - 1);
  if (!ids || !ids.length) return [];
  const raw = await store.cmd('MGET', ...ids.map(orderKey));
  return raw.filter(Boolean).map((r) => JSON.parse(r));
}

/* Všechny objednávky / vouchery po dávkách – pro zálohu */
async function mgetAll(keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += 200) {
    const raw = await store.cmd('MGET', ...keys.slice(i, i + 200));
    (raw || []).forEach((r) => { if (r) out.push(JSON.parse(r)); });
  }
  return out;
}
async function listAllOrders() {
  const ids = (await store.cmd('ZREVRANGE', 'orders', 0, -1)) || [];
  return mgetAll(ids.map(orderKey));
}
async function listAllVouchers() {
  const codes = (await store.cmd('SMEMBERS', 'vouchers')) || [];
  return mgetAll(codes.map(voucherKey));
}

function addHistory(o, text, by) {
  o.history = o.history || [];
  o.history.push({ at: new Date().toISOString(), text, by: by || 'systém' });
}

/* ---------- Vouchery ---------- */
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode() {
  let s = '';
  for (let i = 0; i < 8; i++) s += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return 'PDE-' + s.slice(0, 4) + '-' + s.slice(4);
}

async function issueVouchers(o) {
  if (o.vouchers && o.vouchers.length) return o.vouchers;
  const vouchers = [];
  for (const item of o.items) {
    const def = CATALOG.vouchers[item.id] || {};
    for (let n = 0; n < item.qty; n++) {
      let code;
      for (let t = 0; t < 5; t++) {
        code = randomCode();
        const v = {
          code,
          order: o.number,
          id: item.id,
          name: item.name,
          short: item.id === 'hodnotovy' ? 'Hodnota ' + item.unit + ' Kč na služby zámeckého hotelu' : (def.short || ''),
          value: item.unit,
          status: 'active',
          createdAt: new Date().toISOString()
        };
        const ok = await store.cmd('SET', voucherKey(code), JSON.stringify(v), 'NX');
        if (ok === 'OK') { vouchers.push(v); break; }
        code = null;
      }
      if (!code) throw new Error('Nepodařilo se vystavit kód voucheru');
    }
  }
  await store.cmd('SADD', 'vouchers', ...vouchers.map((v) => v.code));
  o.vouchers = vouchers.map((v) => ({ code: v.code, id: v.id, name: v.name, short: v.short, value: v.value }));
  return o.vouchers;
}

const getVoucher = (code) => store.getJSON(voucherKey(String(code).toUpperCase().trim()));

async function setVoucherStatus(code, status, by, note) {
  const v = await getVoucher(code);
  if (!v) return null;
  v.status = status;
  v.updatedAt = new Date().toISOString();
  if (status === 'used') { v.usedAt = v.updatedAt; v.usedNote = note || ''; }
  await store.setJSON(voucherKey(v.code), v);
  const o = await getOrder(v.order);
  if (o) {
    addHistory(o, `Voucher ${v.code}: ${status === 'used' ? 'uplatněn' : status === 'active' ? 'znovu aktivní' : 'zrušen'}${note ? ' (' + note + ')' : ''}`, by);
    await saveOrder(o);
  }
  return v;
}

/* Jiné jméno obdarovaného / věnování na jednom voucheru. Objednávka má jen jedno
   společné – když zákazník kupuje víc voucherů pro různé lidi, opraví se tady. */
async function setVoucherDetails(code, { recipientName, dedication }, by) {
  const v = await getVoucher(code);
  if (!v) return null;
  v.recipientName = recipientName;
  v.dedication = dedication;
  v.updatedAt = new Date().toISOString();
  await store.setJSON(voucherKey(v.code), v);
  const o = await getOrder(v.order);
  if (o) {
    const ov = (o.vouchers || []).find((x) => x.code === v.code);
    if (ov) { ov.recipientName = recipientName; ov.dedication = dedication; }
    addHistory(o, `Voucher ${v.code}: jméno „${recipientName}“${dedication ? ', věnování „' + dedication + '“' : ', bez věnování'}`, by);
    await saveOrder(o);
  }
  return { voucher: v, order: o };
}

/* Oprava e-mailu zákazníka (překlep v objednávce). Na novou adresu vouchery ještě neodešly. */
async function setCustomerEmail(o, address, by) {
  const old = o.customer.email;
  if (address === old) return false;
  o.customer.email = address;
  o.voucherEmailSentAt = undefined;
  o.voucherEmailError = undefined;
  o.voucherRetryAt = undefined;
  addHistory(o, `E-mail zákazníka opraven z ${old} na ${address}`, by);
  await saveOrder(o);
  return true;
}

/* ---------- E-maily ---------- */
async function sendVoucherEmail(o, by) {
  if (!email.isConfigured()) {
    o.voucherEmailError = 'E-mail není aktivní (chybí RESEND_API_KEY)';
    return false;
  }
  try {
    const siteUrl = process.env.SITE_URL || '';
    const withLinks = Object.assign({}, o, {
      vouchers: (o.vouchers || []).map((v) => Object.assign({}, v, { pdfUrl: voucherLink.url(siteUrl, v.code) }))
    });
    const attachments = [];
    for (const v of o.vouchers || []) {
      try {
        const pdf = await renderVoucherPdf([v], o);
        attachments.push({ filename: `voucher-${v.code}.pdf`, content: pdf.toString('base64') });
      } catch (e) {
        console.error('VOUCHER_PDF_FAILED', v.code, e.message);
      }
    }
    await email.sendEmail({
      to: o.customer.email,
      subject: `${(o.vouchers || []).length > 1 ? 'Vaše dárkové vouchery' : 'Váš dárkový voucher'} – Palazzo d'Este (objednávka ${o.number})`,
      html: email.customerVouchersEmail(withLinks),
      replyTo: 'rezervace@palazzo-d-este.cz',
      attachments
    });
    o.voucherEmailSentAt = new Date().toISOString();
    delete o.voucherEmailError;
    if (store.isConfigured()) await store.cmd('SREM', FAILED_MAILS, o.number).catch(() => {});
    addHistory(o, 'Vouchery odeslány zákazníkovi e-mailem', by);
    return true;
  } catch (e) {
    o.voucherEmailError = e.message.slice(0, 200);
    if (store.isConfigured()) await store.cmd('SADD', FAILED_MAILS, o.number).catch(() => {});
    addHistory(o, 'Odeslání voucherů selhalo: ' + o.voucherEmailError, by);
    return false;
  }
}

/* Vouchery, které e-mailem neodešly (např. denní limit Resendu), zkouší cron sám znovu.
   Starší nedoručené přidá administrace (Pobyty → Nastavení) nebo příznak mail:retry-all. */
const FAILED_MAILS = 'mail:failed';
const RETRY_AFTER = 30 * 60e3;
async function queueUndelivered() {
  const list = (await listAllOrders()).filter((o) => o.status === 'paid' && !o.voucherEmailSentAt && (o.vouchers || []).length);
  for (const o of list) {
    if (o.voucherRetryAt) { const f = await getOrder(o.number); delete f.voucherRetryAt; await saveOrder(f); }
    await store.cmd('SADD', FAILED_MAILS, o.number);
  }
  return list.length;
}
async function retryVoucherEmails({ max = 4, now = Date.now() } = {}) {
  if (!email.isConfigured()) return null;
  if ((await store.cmd('GET', 'mail:retry-all')) === '1') { await queueUndelivered(); await store.cmd('DEL', 'mail:retry-all'); }
  const numbers = (await store.cmd('SMEMBERS', FAILED_MAILS)) || [];
  if (!numbers.length) return null;
  if ((await store.cmd('SET', 'mail:retry:lock', '1', 'NX', 'EX', 240)) !== 'OK') return null;
  const res = { sent: 0, failed: 0 };
  try {
    for (const n of numbers) {
      if (res.sent + res.failed >= max) break;
      const o = await getOrder(n);
      if (!o || o.status !== 'paid' || o.voucherEmailSentAt || !(o.vouchers || []).length) { await store.cmd('SREM', FAILED_MAILS, n); continue; }
      if (o.voucherRetryAt && now - Date.parse(o.voucherRetryAt) < RETRY_AFTER) continue;
      const before = (o.history || []).length;
      if (await sendVoucherEmail(o, 'automaticky')) { delete o.voucherRetryAt; res.sent++; }
      else {
        if (o.voucherRetryAt) o.history = o.history.slice(0, before);      // opakovaná chyba nezaplní historii
        o.voucherRetryAt = new Date(now).toISOString();
        res.failed++;
      }
      await saveOrder(o);
      if (res.failed) break;                                               // limit trvá, další pokus za půl hodiny
    }
  } finally {
    await store.cmd('DEL', 'mail:retry:lock');
  }
  return res;
}

/* Připomínka platby: znovu QR a platební údaje (u částečné platby na zbývající částku) */
async function sendPaymentReminder(o, { by, siteUrl } = {}) {
  if (!email.isConfigured()) return { ok: false, error: 'E-mail není aktivní (chybí RESEND_API_KEY)' };
  if (o.status !== 'pending' && o.status !== 'partial') return { ok: false, error: 'Připomínku lze poslat jen u nezaplacené objednávky' };
  const { bankDetails, buildSpayd, qrPng } = require('./payment');
  const due = Math.max(0, Math.round(o.total - (o.paidAmount || 0)));
  if (!due) return { ok: false, error: 'Objednávka nemá co doplatit' };
  const bank = bankDetails();
  const spayd = buildSpayd({ iban: bank.iban, amount: due, vs: o.number, recipient: bank.recipient });
  const base = String(siteUrl || process.env.SITE_URL || '').replace(/\/$/, '');
  const qrPath = spayd ? `/api/qr?vs=${o.number}&amount=${due}` : null;
  const payment = Object.assign({}, o.paymentInfo, {
    recipient: bank.recipient, account: bank.account, iban: bank.iban, vs: o.number, amount: due,
    spayd, qrUrlAbsolute: qrPath && base ? base + qrPath : null
  });
  const attachments = [];
  if (spayd) {
    try { attachments.push({ filename: `qr-platba-${o.number}.png`, content: (await qrPng(spayd)).toString('base64') }); }
    catch (e) { console.error('REMINDER_QR_FAILED', o.number, e.message); }
  }
  try {
    await email.sendEmail({
      to: o.customer.email,
      subject: `Připomínka platby – objednávka č. ${o.number} – Palazzo d'Este`,
      html: email.customerReminderEmail(o, payment, due),
      replyTo: email.notifyAddress(),
      attachments
    });
  } catch (e) {
    o.reminderErrorAt = new Date().toISOString();
    addHistory(o, 'Připomínku platby se nepodařilo odeslat: ' + e.message.slice(0, 150), by);
    await saveOrder(o);
    return { ok: false, error: e.message.slice(0, 160) };
  }
  o.remindedAt = new Date().toISOString();
  o.reminders = (o.reminders || 0) + 1;
  delete o.reminderErrorAt;
  addHistory(o, 'Připomínka platby odeslána zákazníkovi (' + o.customer.email + ')', by);
  await saveOrder(o);
  return { ok: true };
}

async function notifyHotel(subject, html) {
  if (!email.isConfigured()) return false;
  try {
    await email.sendEmail({ to: email.notifyAddress(), subject, html });
    return true;
  } catch (e) {
    console.error('HOTEL_EMAIL_FAILED', e.message);
    return false;
  }
}

/* ---------- Meta: Purchase po zaplacení (jen se souhlasem zákazníka) ---------- */
const OLD_PURCHASE = 'Meta: odeslána událost Purchase (Conversions API)'; // starší objednávky – Purchase už odešel při objednání
async function sendMetaPurchase(o) {
  const meta = require('./meta');
  if (!o.meta || !o.meta.consent || !meta.isConfigured() || o.metaPurchaseAt) return false;
  if ((o.history || []).some((h) => h.text === OLD_PURCHASE)) return false;
  try {
    const r = await meta.sendEvents([meta.orderEvent(o, 'Purchase', 'purchase-' + o.number)]);
    if (r.ok) o.metaPurchaseAt = new Date().toISOString();
    else console.error('META_PURCHASE_FAILED', o.number, r.error);
    addHistory(o, r.ok ? 'Meta: odeslán nákup (Purchase) po zaplacení' : 'Meta: nákup se nepodařilo odeslat – ' + String(r.error || '').slice(0, 120));
    return r.ok;
  } catch (e) {
    console.error('META_PURCHASE_ERROR', o.number, e.message);
    addHistory(o, 'Meta: nákup se nepodařilo odeslat');
    return false;
  }
}

/* ---------- Změny stavu ---------- */
async function markPaid(o, { by, manual, note } = {}) {
  if (o.status === 'paid') return o;
  o.status = 'paid';
  o.paidAt = new Date().toISOString();
  o.paidManually = Boolean(manual);
  addHistory(o, note || (manual ? 'Označeno jako zaplacené ručně' : 'Platba spárována automaticky z Fio'), by);
  await issueVouchers(o);
  addHistory(o, 'Vystaveny vouchery: ' + o.vouchers.map((v) => v.code).join(', '), by);
  await sendVoucherEmail(o, by);
  await sendMetaPurchase(o);
  await saveOrder(o);
  await notifyHotel(`Zaplaceno: objednávka ${o.number}`, email.hotelPaidEmail(o));
  return o;
}

async function cancelOrder(o, { by, reason } = {}) {
  o.status = 'cancelled';
  o.cancelledAt = new Date().toISOString();
  addHistory(o, 'Objednávka stornována' + (reason ? ': ' + reason : ''), by);
  for (const v of o.vouchers || []) {
    const rec = await getVoucher(v.code);
    if (rec && rec.status === 'active') {
      rec.status = 'cancelled';
      rec.updatedAt = o.cancelledAt;
      await store.setJSON(voucherKey(v.code), rec);
    }
  }
  await saveOrder(o);
  // Rezervovaný termín na stornovaný voucher se zruší a pokoj uvolní (lib/stays.js)
  for (const v of o.vouchers || []) {
    try { await require('./stays').voucherCancelled(v.code, by); }
    catch (e) { console.error('STAY_CANCEL_FAILED', v.code, e.message); }
  }
  return (await getOrder(o.number)) || o;
}

async function deleteOrder(o) {
  await store.pipeline([['DEL', orderKey(o.number)], ['ZREM', 'orders', o.number]]);
}

module.exports = {
  STATUS_LABELS, createOrder, getOrder, saveOrder, listOrders, listAllOrders, listAllVouchers, addHistory, queueUndelivered, retryVoucherEmails,
  issueVouchers, getVoucher, setVoucherStatus, setVoucherDetails, setCustomerEmail, sendVoucherEmail, notifyHotel,
  markPaid, cancelOrder, deleteOrder, sendMetaPurchase, sendPaymentReminder
};
