/* ==========================================================================
   Ukázkový nákup pro administraci
   Pošle zákaznické e-maily přesně jako při skutečném nákupu (potvrzení
   objednávky s QR platbou a vouchery po zaplacení), ale nic se neukládá:
   žádná objednávka, žádné platné kódy, žádné statistiky ani upozornění hotelu.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const CATALOG = require('../js/catalog.js');
const link = require('./voucher-link');
const { formatCZK } = require('./http');

/* Údaje „zákazníka“ – stejné v e-mailu i v PDF staženém z odkazu */
const DETAILS = {
  customer: { name: 'Jana Nováková', phone: '' },
  recipientName: 'Janu a Petra',
  dedication: 'Krásné Vánoce a nezapomenutelné chvíle na zámku!'
};

/* Košík ukázky: pobyt + hodnotový voucher. Kódy UKZK nejsou v databázi, nedají se uplatnit. */
const CART = [
  { id: 'zamecky-pobyt', code: 'PDE-UKZK-0001' },
  { id: 'hodnotovy', amount: 2000, code: 'PDE-UKZK-0002' }
];

/* Podpis odkazu na PDF ukázky (jiný tvar než u skutečných kódů, nedá se zaměnit) */
const sampleKey = (code, id, amount) => ['sample', code, id, amount].join('|');

function voucherFor(id, amount, code) {
  const def = CATALOG.vouchers[id];
  if (!def) return null;
  const value = id === 'hodnotovy' ? amount : def.price;
  return {
    code,
    id,
    name: id === 'hodnotovy' ? def.name + ' ' + formatCZK(value) : def.name,
    short: id === 'hodnotovy' ? 'Hodnota ' + value + ' Kč na služby zámeckého hotelu' : (def.short || ''),
    value
  };
}

function pdfUrl(siteUrl, v) {
  if (!link.isConfigured() || !siteUrl) return null;
  const q = new URLSearchParams({ c: v.code, sample: v.id, amount: String(v.value), s: link.sign(sampleKey(v.code, v.id, v.value)) });
  return siteUrl.replace(/\/$/, '') + '/api/voucher?' + q.toString();
}

/* Pro /api/voucher: ověří podpis a vrátí voucher ukázky, jinak null */
function verifyLink(code, id, amount, sig) {
  const a = Number(amount);
  if (!CATALOG.vouchers[id] || !Number.isInteger(a) || a < 1 || a > 1e6) return null;
  if (!link.verify(sampleKey(code, id, a), sig)) return null;
  return voucherFor(id, a, code);
}

function buildOrder(to, siteUrl) {
  const { bankDetails, buildSpayd } = require('./payment');
  const number = String(1 + crypto.randomInt(9)) + String(crypto.randomInt(1e9)).padStart(9, '0');
  const vouchers = CART.map((c) => voucherFor(c.id, c.amount, c.code));
  const items = vouchers.map((v) => {
    const def = CATALOG.vouchers[v.id];
    return { id: v.id, amount: v.id === 'hodnotovy' ? v.value : undefined, name: v.name, qty: 1, unit: v.value, regular: def.regular || v.value, total: v.value };
  });
  const total = items.reduce((s, i) => s + i.total, 0);
  const bank = bankDetails();
  const spayd = buildSpayd({ iban: bank.iban, amount: total, vs: number, recipient: bank.recipient });
  const qrPath = spayd ? `/api/qr?vs=${number}&amount=${total}` : null;
  return Object.assign({}, DETAILS, {
    number,
    customer: Object.assign({}, DETAILS.customer, { email: to }),
    items,
    total,
    vouchers,
    createdAt: new Date().toISOString(),
    paymentInfo: {
      method: 'qr', recipient: bank.recipient, account: bank.account, iban: bank.iban, vs: number, amount: total,
      spayd, qrUrl: qrPath, qrUrlAbsolute: qrPath && siteUrl ? siteUrl.replace(/\/$/, '') + qrPath : null
    }
  });
}

/* Pošle 2 e-maily: potvrzení objednávky (QR) a vouchery (PDF). Vrací číslo ukázkové objednávky. */
async function sendSampleOrderEmails(to, siteUrl) {
  const email = require('./email');
  const { qrPng } = require('./payment');
  const { renderVoucherPdf } = require('./voucher-pdf');
  const o = buildOrder(to, siteUrl);

  const qrAttachment = o.paymentInfo.spayd
    ? [{ filename: `qr-platba-${o.number}.png`, content: (await qrPng(o.paymentInfo.spayd)).toString('base64') }]
    : [];
  await email.sendEmail({
    to,
    subject: `Potvrzení objednávky č. ${o.number} – Palazzo d'Este`,
    html: email.customerOrderEmail(o),
    replyTo: email.notifyAddress(),
    attachments: qrAttachment
  });

  const attachments = [];
  for (const v of o.vouchers) {
    attachments.push({ filename: `voucher-${v.code}.pdf`, content: (await renderVoucherPdf([v], o)).toString('base64') });
  }
  const withLinks = Object.assign({}, o, { vouchers: o.vouchers.map((v) => Object.assign({}, v, { pdfUrl: pdfUrl(siteUrl, v) })) });
  await email.sendEmail({
    to,
    subject: `${o.vouchers.length > 1 ? 'Vaše dárkové vouchery' : 'Váš dárkový voucher'} – Palazzo d'Este (objednávka ${o.number})`,
    html: email.customerVouchersEmail(withLinks),
    replyTo: 'rezervace@palazzo-d-este.cz',
    attachments
  });
  return o.number;
}

module.exports = { DETAILS, verifyLink, sendSampleOrderEmails };
