/* GET /api/voucher?c=KÓD&s=PODPIS – stažení PDF voucheru z odkazu v e-mailu */
'use strict';

const store = require('../lib/store');
const orders = require('../lib/orders');
const link = require('../lib/voucher-link');

module.exports = async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const code = String(url.searchParams.get('c') || '').toUpperCase().trim();
  const sig = String(url.searchParams.get('s') || '');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex');

  // Ukázkový voucher z testovacího e-mailu z administrace (není v databázi)
  if (url.searchParams.has('sample')) {
    const sample = require('../lib/sample');
    const v = /^PDE-UKZK-\d{4}$/.test(code) ? sample.verifyLink(code, url.searchParams.get('sample'), url.searchParams.get('amount'), sig) : null;
    if (!v) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); return res.end('Voucher nenalezen.'); }
    try {
      const pdf = await require('../lib/voucher-pdf').renderVoucherPdf([v], sample.DETAILS);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="voucher-${code}.pdf"`);
      res.setHeader('Content-Length', pdf.length);
      return res.end(pdf);
    } catch (e) {
      console.error('VOUCHER_PDF_FAILED', code, e.message);
      res.statusCode = 500;
      return res.end();
    }
  }
  if (!/^PDE-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) || !link.verify(code, sig) || !store.isConfigured()) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Voucher nenalezen.');
  }
  try {
    const v = await orders.getVoucher(code);
    if (!v) { res.statusCode = 404; return res.end('Voucher nenalezen.'); }
    if (v.status === 'cancelled') {
      res.statusCode = 410;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('Tento voucher byl stornován.');
    }
    const o = await orders.getOrder(v.order);
    const pdf = await require('../lib/voucher-pdf').renderVoucherPdf([v], o || {});
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="voucher-${code}.pdf"`);
    res.setHeader('Content-Length', pdf.length);
    return res.end(pdf);
  } catch (e) {
    console.error('VOUCHER_PDF_FAILED', code, e.message);
    res.statusCode = 500;
    return res.end();
  }
};
