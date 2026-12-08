/* GET /api/admin/voucher-pdf?code=… | ?order=… | ?sample=romantika – PDF voucheru pro administraci */
'use strict';

const auth = require('../../lib/auth');
const store = require('../../lib/store');
const orders = require('../../lib/orders');

module.exports = async function handler(req, res) {
  if (!auth.isAuthed(req)) { res.statusCode = 401; return res.end('Nepřihlášeno'); }
  const url = new URL(req.url, 'http://localhost');
  try {
    const { renderVoucherPdf, sampleVoucher } = require('../../lib/voucher-pdf');
    let vouchers = [];
    let order = {};
    let name = 'voucher';
    if (url.searchParams.get('sample')) {
      const id = url.searchParams.get('sample');
      vouchers = [sampleVoucher(id, Number(url.searchParams.get('amount')) || 2000)];
      order = { recipientName: 'Janu a Petra', dedication: 'Krásné Vánoce a nezapomenutelné chvíle na zámku!' };
      name = 'ukazka-' + id;
    } else if (store.isConfigured() && url.searchParams.get('order')) {
      order = await orders.getOrder(url.searchParams.get('order'));
      if (!order || !(order.vouchers || []).length) { res.statusCode = 404; return res.end('Objednávka nemá vystavené vouchery.'); }
      vouchers = [];
      for (const v of order.vouchers) vouchers.push((await orders.getVoucher(v.code)) || v);
      name = 'vouchery-' + order.number;
    } else if (store.isConfigured() && url.searchParams.get('code')) {
      const v = await orders.getVoucher(url.searchParams.get('code'));
      if (!v) { res.statusCode = 404; return res.end('Voucher nenalezen.'); }
      vouchers = [v];
      order = (await orders.getOrder(v.order)) || {};
      name = 'voucher-' + v.code;
    } else {
      res.statusCode = 400;
      return res.end('Chybí parametr.');
    }
    const pdf = await renderVoucherPdf(vouchers, order);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `inline; filename="${name}.pdf"`);
    return res.end(pdf);
  } catch (e) {
    console.error('ADMIN_VOUCHER_PDF_FAILED', e.message);
    res.statusCode = 500;
    return res.end('PDF se nepodařilo vytvořit.');
  }
};
