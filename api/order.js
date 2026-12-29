/* ==========================================================================
   POST /api/order – přijetí objednávky voucherů (Vercel Serverless Function)

   Proměnné prostředí (Vercel → Project → Settings → Environment Variables):
     BANK_ACCOUNT, BANK_IBAN, BANK_RECIPIENT   účet pro QR platbu (lib/payment.js)
     SITE_URL            volitelné; adresa webu pro odkaz na QR kód v e-mailu
     KV_REST_API_URL, KV_REST_API_TOKEN        databáze Upstash (lib/store.js)
     RESEND_API_KEY, ORDER_FROM_EMAIL, ORDER_NOTIFY_EMAIL   e-maily (lib/email.js)
   ========================================================================== */
'use strict';

const CATALOG = require('../js/catalog.js');
const { accountToIban, bankDetails, buildSpayd, qrPng } = require('../lib/payment');
const { send, readBody, formatCZK } = require('../lib/http');
const store = require('../lib/store');
const orders = require('../lib/orders');
const email = require('../lib/email');
const metrics = require('../lib/metrics');
const meta = require('../lib/meta');
const link = require('../lib/voucher-link');
const outage = require('../lib/outage');
const { clientIp } = require('../lib/http');

const MARKETING_CONSENT_TEXT = 'Chci e-mailem dostávat nabídky a novinky z Palazzo d\u2019Este. Souhlas mohu kdykoli odvolat.';

const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max);
const multiLine = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '').slice(0, max);

/* ---------- Validace objednávky ---------- */
function validate(body) {
  const errors = [];
  const v = CATALOG.vouchers;

  // Položky – ceny se berou výhradně z katalogu
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) errors.push('Košík je prázdný.');
  if (rawItems.length > CATALOG.maxLines) errors.push('Příliš mnoho položek.');

  const merged = new Map();
  rawItems.slice(0, CATALOG.maxLines).forEach((it) => {
    const id = it && typeof it.id === 'string' ? it.id : '';
    const qty = Number(it && it.qty);
    const def = v[id];
    if (!def) { errors.push('Neznámý voucher.'); return; }
    if (!Number.isInteger(qty) || qty < 1 || qty > CATALOG.maxQtyPerItem) { errors.push('Neplatný počet kusů.'); return; }
    let unit = def.price;
    let amount;
    if (id === 'hodnotovy') {
      amount = Number(it.amount);
      if (!Number.isInteger(amount) || amount < def.minAmount || amount > def.maxAmount || amount % def.step !== 0) {
        errors.push('Neplatná hodnota voucheru.');
        return;
      }
      unit = amount;
    }
    const key = id === 'hodnotovy' ? id + '-' + amount : id;
    const prev = merged.get(key);
    const newQty = Math.min(CATALOG.maxQtyPerItem, (prev ? prev.qty : 0) + qty);
    merged.set(key, {
      id,
      amount,
      name: id === 'hodnotovy' ? def.name + ' ' + formatCZK(amount) : def.name,
      qty: newQty,
      unit,
      regular: def.regular || unit,
      total: unit * newQty
    });
  });
  const items = Array.from(merged.values());
  const total = items.reduce((s, i) => s + i.total, 0);
  const saving = items.reduce((s, i) => s + (i.regular - i.unit) * i.qty, 0);

  // Zákazník
  const c = body.customer || {};
  const customer = {
    name: oneLine(c.name, 120),
    email: oneLine(c.email, 200).toLowerCase(),
    phone: oneLine(c.phone, 30)
  };
  if (customer.name.length < 3) errors.push('Vyplňte jméno a příjmení.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(customer.email)) errors.push('Vyplňte platný e-mail.');
  if (customer.phone && !/^\+?[0-9 ()-]{9,20}$/.test(customer.phone)) errors.push('Telefon nemá platný formát.');

  // Firma (nepovinné)
  let company = null;
  if (body.company && typeof body.company === 'object') {
    const f = body.company;
    company = {
      name: oneLine(f.name, 150),
      ico: oneLine(f.ico, 12).replace(/\s/g, ''),
      dic: oneLine(f.dic, 14).replace(/\s/g, '').toUpperCase(),
      street: oneLine(f.street, 150),
      city: oneLine(f.city, 100),
      zip: oneLine(f.zip, 10)
    };
    if (company.name.length < 2) errors.push('Vyplňte název firmy.');
    if (!/^\d{8}$/.test(company.ico)) errors.push('IČO musí mít 8 číslic.');
    if (company.dic && !/^[A-Z]{2}[0-9]{8,10}$/.test(company.dic)) errors.push('DIČ nemá platný formát.');
  }

  const recipients = multiLine(body.recipients, 1000);
  const recipientName = oneLine(body.recipientName, 80);
  const dedication = multiLine(body.dedication, 200);
  const note = multiLine(body.note, 1000);

  if (body.consent !== true) errors.push('Je potřeba souhlasit s obchodními podmínkami.');
  if (body.payment !== 'prevod') errors.push('Neplatný způsob platby.');

  const source = { src: oneLine(body.src, 30), camp: oneLine(body.camp, 40) };
  const m = body.meta && typeof body.meta === 'object' ? body.meta : null;
  const metaInfo = m && m.consent === true ? {
    consent: true,
    fbp: meta.cleanFbp(m.fbp),
    fbc: meta.cleanFbc(m.fbc),
    url: oneLine(m.url, 500)
  } : { consent: false };

  // Dobrovolný souhlas se zasíláním novinek (nezaškrtnuté políčko v pokladně) – uložíme i znění a čas
  const marketing = body.marketing === true
    ? { consent: true, at: new Date().toISOString(), text: MARKETING_CONSENT_TEXT }
    : { consent: false };

  return { errors, order: { items, total, saving, customer, company, recipients, recipientName, dedication, note, payment: 'prevod', source, meta: metaInfo, marketing } };
}

/* ---------- Handler ---------- */
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'Method not allowed' });
  }

  let body;
  try {
    body = await readBody(req);
  } catch (e) {
    return send(res, 400, { ok: false, error: 'Neplatná data objednávky.' });
  }

  // Ochrana proti robotům (skryté pole)
  if (body.website) return send(res, 200, { ok: true, orderNumber: '0', total: 0, payment: {}, emailSent: false });

  const { errors, order } = validate(body);
  if (errors.length) return send(res, 422, { ok: false, error: errors[0], errors });
  // Se souhlasem si uložíme i IP a prohlížeč – Purchase po zaplacení pak Meta správně přiřadí
  if (order.meta.consent) {
    order.meta.ip = clientIp(req);
    order.meta.ua = String(req.headers['user-agent'] || '').slice(0, 500);
  }

  let record = Object.assign({ number: null, createdAt: new Date().toISOString(), status: 'pending', paidAmount: 0, history: [] }, order);
  orders.addHistory(record, 'Objednávka přijata z webu', 'zákazník');

  // Uložení do databáze (číslo objednávky = variabilní symbol)
  let saved = false;
  if (store.isConfigured()) {
    try {
      record = await orders.createOrder(record);
      saved = true;
    } catch (e) {
      console.error('ORDER_SAVE_FAILED', e.message);
    }
  }
  if (!record.number) {
    record.number = String(1 + Math.floor(Math.random() * 9)) + String(Date.now() % 1e9).padStart(9, '0');
  }
  const vs = record.number;

  const bank = bankDetails();
  const spayd = buildSpayd({ iban: bank.iban, amount: order.total, vs, recipient: bank.recipient });
  const qrPath = spayd ? `/api/qr?vs=${vs}&amount=${order.total}` : null;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const siteUrl = (process.env.SITE_URL || (host ? 'https://' + host : '')).replace(/\/$/, '');
  record.paymentInfo = {
    method: 'qr',
    recipient: bank.recipient,
    account: bank.account,
    iban: bank.iban,
    vs,
    amount: order.total,
    message: 'Voucher Palazzo ' + vs,
    spayd,
    qrUrl: qrPath,
    qrUrlAbsolute: qrPath && siteUrl ? siteUrl + qrPath : null
  };

  // Záloha objednávky do logů Vercelu (Project → Logs)
  console.log('ORDER ' + JSON.stringify(Object.assign({ saved }, record)));

  // Databáze neodpověděla: objednávku přijmeme i tak a hotel dostane odkaz, kterým ji později doplní
  const restore = !saved && store.isConfigured() ? outage.restoreUrl(siteUrl, record) : null;

  let emailSent = false;
  let customerEmailSent = false, customerEmailError = '';
  if (email.isConfigured()) {
    let qrAttachment = [];
    if (spayd) {
      try {
        qrAttachment = [{ filename: `qr-platba-${vs}.png`, content: (await qrPng(spayd)).toString('base64') }];
      } catch (e) {
        console.error('ORDER_QR_FAILED', vs, e.message);
      }
    }
    try {
      await email.sendEmail({
        to: email.notifyAddress(),
        subject: (saved ? '' : '⚠ NEULOŽENO (výpadek databáze) – ') + `Nová objednávka voucherů č. ${vs} – ${formatCZK(order.total).replace(/\u00a0/g, ' ')}`,
        html: email.hotelOrderEmail(record, { unsaved: !saved, restoreUrl: restore }),
        replyTo: order.customer.email,
        attachments: saved ? undefined : [{ filename: `objednavka-${vs}.json`, content: Buffer.from(JSON.stringify(record, null, 1), 'utf8').toString('base64') }]
      });
      emailSent = true;
    } catch (e) {
      console.error('ORDER_EMAIL_HOTEL_FAILED', vs, e.message);
    }
    try {
      await email.sendEmail({
        to: order.customer.email,
        subject: `Potvrzení objednávky č. ${vs} – Palazzo d'Este`,
        html: email.customerOrderEmail(record),
        replyTo: email.notifyAddress(),
        attachments: qrAttachment
      });
      customerEmailSent = true;
    } catch (e) {
      customerEmailError = e.message.slice(0, 160);
      console.error('ORDER_EMAIL_CUSTOMER_FAILED', vs, e.message);
    }
  } else {
    console.warn('ORDER_EMAIL_NOT_CONFIGURED', vs);
  }

  if (saved) {
    record.confirmationEmailSent = customerEmailSent;
    orders.addHistory(record, customerEmailSent ? 'Potvrzení s QR platbou odesláno zákazníkovi' : 'Potvrzení e-mailem neodesláno (' + (customerEmailError || 'e-mail není aktivní') + ')');
    try { await orders.saveOrder(record); } catch (e) { console.error('ORDER_UPDATE_FAILED', e.message); }
    try {
      await metrics.track('order', { src: order.source.src, camp: order.source.camp, revenue: order.total });
    } catch (e) { console.error('METRICS_FAILED', e.message); }
  }

  // Meta Conversions API – AddPaymentInfo (objednávka odeslána, čeká na platbu).
  // Purchase odejde až po zaplacení (lib/orders.js → sendMetaPurchase). Stejné event_id posílá i pixel.
  if (order.meta.consent && meta.isConfigured()) {
    try {
      const r = await meta.sendEvents([meta.orderEvent(record, 'AddPaymentInfo', 'order-' + vs)]);
      if (!r.ok) console.error('META_ORDER_FAILED', vs, r.error);
      if (saved) {
        orders.addHistory(record, r.ok ? 'Meta: odeslána objednávka (AddPaymentInfo), Purchase odejde po zaplacení' : 'Meta: objednávku se nepodařilo odeslat');
        await orders.saveOrder(record);
      }
    } catch (e) {
      console.error('META_ORDER_ERROR', vs, e.message);
    }
  }

  return send(res, 200, {
    ok: true,
    orderNumber: vs,
    total: order.total,
    saving: order.saving,
    items: order.items.map((i) => ({ name: i.name, qty: i.qty, total: i.total })),
    payment: record.paymentInfo,
    emailSent,
    customerEmailSent,
    // pro dodatečný souhlas na děkovací stránce (api/order-consent.js)
    consentToken: saved && !order.meta.consent && link.isConfigured() ? link.sign('consent|' + vs) : undefined
  });
};

module.exports.accountToIban = accountToIban;
module.exports.validate = validate;
