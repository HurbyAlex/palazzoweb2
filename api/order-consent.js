/* POST /api/order-consent – dodatečný souhlas na děkovací stránce
   { order, token, fbp, fbc, url } – token z odpovědi /api/order (nelze změnit cizí objednávku).
   Uloží souhlas k objednávce a pošle Metě objednávku; Purchase pak odejde po zaplacení. */
'use strict';

const { send, readBody, sameOrigin, clientIp } = require('../lib/http');
const store = require('../lib/store');
const orders = require('../lib/orders');
const meta = require('../lib/meta');
const link = require('../lib/voucher-link');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
  if (!sameOrigin(req)) return send(res, 403, { ok: false });
  if (!store.isConfigured()) return send(res, 503, { ok: false });

  let b;
  try { b = await readBody(req, 4096); } catch (e) { return send(res, 400, { ok: false }); }
  const vs = String(b.order || '');
  if (!/^\d{10}$/.test(vs) || !link.verify('consent|' + vs, String(b.token || ''))) return send(res, 403, { ok: false });

  try {
    const o = await orders.getOrder(vs);
    if (!o || o.status === 'cancelled') return send(res, 404, { ok: false });
    if (o.meta && o.meta.consent) return send(res, 200, { ok: true, already: true });

    o.meta = {
      consent: true,
      late: true,
      fbp: meta.cleanFbp(b.fbp),
      fbc: meta.cleanFbc(b.fbc),
      url: typeof b.url === 'string' ? b.url.slice(0, 500) : undefined,
      ip: clientIp(req),
      ua: String(req.headers['user-agent'] || '').slice(0, 500)
    };
    orders.addHistory(o, 'Zákazník po objednávce souhlasil s marketingovými cookies (Meta)', 'zákazník');

    if (meta.isConfigured()) {
      const r = await meta.sendEvents([meta.orderEvent(o, 'AddPaymentInfo', 'order-' + vs)]);
      orders.addHistory(o, r.ok ? 'Meta: odeslána objednávka (AddPaymentInfo), Purchase odejde po zaplacení' : 'Meta: objednávku se nepodařilo odeslat');
      if (o.status === 'paid') await orders.sendMetaPurchase(o);
    }
    await orders.saveOrder(o);
    return send(res, 200, { ok: true });
  } catch (e) {
    console.error('ORDER_CONSENT_FAILED', vs, e.message);
    return send(res, 500, { ok: false });
  }
};
