/* ==========================================================================
   POST /api/order – přijetí objednávky voucherů (Vercel Serverless Function)

   Proměnné prostředí (Vercel → Project → Settings → Environment Variables):
     BANK_ACCOUNT        číslo účtu pro platby, např. "123456789/0800"
                         (volitelně s předčíslím "19-123456789/0800")
     BANK_IBAN           volitelné; když chybí, dopočítá se z BANK_ACCOUNT
     BANK_RECIPIENT      příjemce v QR platbě (výchozí "Palazzo d'Este Group s.r.o.")
     SITE_URL            volitelné; adresa webu pro odkaz na QR kód v e-mailu
                         (výchozí: adresa, na které objednávka přišla)
     RESEND_API_KEY      klíč služby Resend (resend.com) pro odesílání e-mailů
     ORDER_FROM_EMAIL    odesílatel, např. "Palazzo d'Este <objednavky@palazzo-d-este.cz>"
                         (doména musí být v Resendu ověřená)
     ORDER_NOTIFY_EMAIL  kam chodí nové objednávky (výchozí rezervace@palazzo-d-este.cz)
   ========================================================================== */
'use strict';

const CATALOG = require('../js/catalog.js');
const { accountToIban, bankDetails, buildSpayd, qrPng } = require('../lib/payment');

const HOTEL = {
  name: "Palazzo d'Este",
  email: 'rezervace@palazzo-d-este.cz',
  phone: '+420 777 268 888',
  web: 'https://www.palazzo-d-este.cz'
};

/* ---------- Pomocné funkce ---------- */
function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('Body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '').slice(0, max);
const multiLine = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim() : '').slice(0, max);

const escapeHtml = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const formatCZK = (n) => new Intl.NumberFormat('cs-CZ').format(n).replace(/\s/g, ' ') + ' Kč';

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
  const note = multiLine(body.note, 1000);

  if (body.consent !== true) errors.push('Je potřeba souhlasit s obchodními podmínkami.');
  if (body.payment !== 'prevod') errors.push('Neplatný způsob platby.');

  return { errors, order: { items, total, saving, customer, company, recipients, note, payment: 'prevod' } };
}

/* ---------- E-maily (Resend) ---------- */
function itemsTable(items) {
  const rows = items.map((i) => `
    <tr>
      <td style="padding:8px 0;border-bottom:1px solid #e8e1d7">${escapeHtml(i.name)}</td>
      <td style="padding:8px 0;border-bottom:1px solid #e8e1d7;text-align:center">${i.qty}&times;</td>
      <td style="padding:8px 0;border-bottom:1px solid #e8e1d7;text-align:right">${formatCZK(i.total)}</td>
    </tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:15px">${rows}</table>`;
}

function paymentHtml(p) {
  if (!p.spayd) {
    return '<p>QR kód pro platbu vám obratem zašleme v samostatném e-mailu.</p>';
  }
  return `
    <p>Naskenujte QR kód v aplikaci svojí banky – údaje se vyplní samy. QR kód najdete také v příloze tohoto e-mailu.</p>
    ${p.qrUrlAbsolute ? `<p style="text-align:center;margin:16px 0"><img src="${escapeHtml(p.qrUrlAbsolute)}" width="220" height="220" alt="QR platba" style="display:inline-block;border:1px solid #e8e1d7;border-radius:12px"></p>` : ''}
    <table style="font-size:15px;border-collapse:collapse">
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Příjemce</td><td><strong>${escapeHtml(p.recipient)}</strong></td></tr>
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Číslo účtu</td><td><strong>${escapeHtml(p.account || p.iban)}</strong></td></tr>
      ${p.iban ? `<tr><td style="padding:3px 16px 3px 0;color:#7e7167">IBAN</td><td>${escapeHtml(p.iban)}</td></tr>` : ''}
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Variabilní symbol</td><td><strong>${escapeHtml(p.vs)}</strong></td></tr>
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Částka</td><td><strong>${formatCZK(p.amount)}</strong></td></tr>
    </table>`;
}

function layout(title, inner) {
  return `<!doctype html><html lang="cs"><body style="margin:0;background:#f8f4ec;font-family:Arial,Helvetica,sans-serif;color:#2c2521">
  <div style="max-width:600px;margin:0 auto;padding:24px">
    <div style="background:#fff;border-radius:20px;padding:32px;border:1px solid #e8e1d7">
      <p style="margin:0 0 4px;font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#9e7c1f">Palazzo d'Este</p>
      <h1 style="margin:0 0 20px;font-family:Georgia,serif;font-weight:normal;font-size:26px">${title}</h1>
      ${inner}
    </div>
    <p style="font-size:12px;color:#7e7167;text-align:center;margin-top:16px">Palazzo d'Este · Zámecký hotel &amp; Wellness · Chlum u Třeboně 1 · ${HOTEL.phone} · ${HOTEL.email}<br>Prodávající: Palazzo d'Este Group s.r.o., IČO 23966386, Chlum u Třeboně č. p. 1, 378 04</p>
  </div></body></html>`;
}

function customerEmail(o) {
  return layout(`Děkujeme za objednávku č. ${escapeHtml(o.number)}`, `
    <p>Dobrý den, ${escapeHtml(o.customer.name)},</p>
    <p>děkujeme za objednávku vánočních voucherů do zámeckého hotelu Palazzo d'Este.</p>
    ${itemsTable(o.items)}
    <p style="font-size:18px;text-align:right;margin:12px 0 24px">Celkem k úhradě: <strong>${formatCZK(o.total)}</strong></p>
    <h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:0 0 8px">Platba QR kódem</h2>
    ${paymentHtml(o.paymentInfo)}
    <p style="margin:18px 0 0;padding:12px 16px;background:#f8f4ec;border-radius:12px;font-size:14px;color:#5c4417"><strong>Informace k platbě:</strong> Abychom vám mohli nabídnout naše pobytové balíčky za mimořádně výhodné ceny, přijímáme platby výhradně bankovním převodem. Díky tomu minimalizujeme transakční poplatky a úsporu promítáme přímo do ceny vašeho pobytu. Děkujeme za pochopení a těšíme se na vaši návštěvu.</p>
    <h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:24px 0 8px">Co bude následovat</h2>
    <p>Po připsání platby vám na tento e-mail pošleme elektronické vouchery s unikátním kódem.
    Vouchery lze využít od 1. 7. 2027 do 31. 12. 2028 (mimo státní svátky a Vánoce).
    Termín pobytu si rezervujete později podle dostupnosti hotelu.</p>
    <p>Platbu lze stornovat do 31. 12. 2027 – stačí nám napsat na ${HOTEL.email} nebo zavolat na ${HOTEL.phone}.</p>
    <p>S pozdravem<br>tým Palazzo d'Este</p>`);
}

function hotelEmail(o) {
  const c = o.customer;
  const f = o.company;
  return layout(`Nová objednávka č. ${escapeHtml(o.number)} – ${formatCZK(o.total)}`, `
    ${itemsTable(o.items)}
    <p style="font-size:18px;text-align:right;margin:12px 0 24px">Celkem: <strong>${formatCZK(o.total)}</strong> (VS ${escapeHtml(o.paymentInfo.vs)})</p>
    <p><strong>Zákazník:</strong> ${escapeHtml(c.name)}<br>
      E-mail: <a href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a><br>
      Telefon: ${escapeHtml(c.phone || '—')}</p>
    ${f ? `<p><strong>Firma:</strong> ${escapeHtml(f.name)}<br>IČO: ${escapeHtml(f.ico)}${f.dic ? ` · DIČ: ${escapeHtml(f.dic)}` : ''}<br>
      ${escapeHtml([f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—')}</p>` : ''}
    <p><strong>Obdarovaní / věnování:</strong><br>${escapeHtml(o.recipients || '—').replace(/\n/g, '<br>')}</p>
    <p><strong>Poznámka:</strong><br>${escapeHtml(o.note || '—').replace(/\n/g, '<br>')}</p>
    <p style="color:#7e7167;font-size:13px">Platba: QR kód (převod na účet ${escapeHtml(o.paymentInfo.recipient)}) · Přijato ${escapeHtml(o.createdAt)}</p>`);
}

async function sendEmail({ to, subject, html, replyTo, attachments }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: process.env.ORDER_FROM_EMAIL || "Palazzo d'Este <onboarding@resend.dev>",
      to: [to],
      subject,
      html,
      reply_to: replyTo,
      attachments: attachments && attachments.length ? attachments : undefined
    })
  });
  if (!res.ok) throw new Error('Resend HTTP ' + res.status + ': ' + (await res.text()).slice(0, 300));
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

  const vs = String(Math.floor(Date.now() / 100) % 1e10).padStart(10, '1');
  const bank = bankDetails();
  const spayd = buildSpayd({ iban: bank.iban, amount: order.total, vs, recipient: bank.recipient });
  const qrPath = spayd ? `/api/qr?vs=${vs}&amount=${order.total}` : null;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const siteUrl = (process.env.SITE_URL || (host ? 'https://' + host : '')).replace(/\/$/, '');
  const paymentInfo = {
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

  const record = Object.assign({ number: vs, createdAt: new Date().toISOString(), paymentInfo }, order);

  // Záloha objednávky do logů Vercelu (Project → Logs)
  console.log('ORDER ' + JSON.stringify(record));

  let emailSent = false;
  let customerEmailSent = false;
  if (process.env.RESEND_API_KEY) {
    let qrAttachment = [];
    if (spayd) {
      try {
        qrAttachment = [{ filename: `qr-platba-${vs}.png`, content: (await qrPng(spayd)).toString('base64') }];
      } catch (e) {
        console.error('ORDER_QR_FAILED', vs, e.message);
      }
    }
    try {
      await sendEmail({
        to: process.env.ORDER_NOTIFY_EMAIL || HOTEL.email,
        subject: `Nová objednávka voucherů č. ${vs} – ${formatCZK(order.total).replace(/ /g, ' ')}`,
        html: hotelEmail(record),
        replyTo: order.customer.email
      });
      emailSent = true;
    } catch (e) {
      console.error('ORDER_EMAIL_HOTEL_FAILED', vs, e.message);
    }
    try {
      await sendEmail({
        to: order.customer.email,
        subject: `Potvrzení objednávky č. ${vs} – Palazzo d'Este`,
        html: customerEmail(record),
        replyTo: process.env.ORDER_NOTIFY_EMAIL || HOTEL.email,
        attachments: qrAttachment
      });
      customerEmailSent = true;
    } catch (e) {
      console.error('ORDER_EMAIL_CUSTOMER_FAILED', vs, e.message);
    }
  } else {
    console.warn('ORDER_EMAIL_NOT_CONFIGURED', vs);
  }

  return send(res, 200, {
    ok: true,
    orderNumber: vs,
    total: order.total,
    saving: order.saving,
    items: order.items.map((i) => ({ name: i.name, qty: i.qty, total: i.total })),
    payment: paymentInfo,
    emailSent,
    customerEmailSent
  });
};

module.exports.accountToIban = accountToIban;
module.exports.validate = validate;
