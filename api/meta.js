/* POST /api/meta – serverová kopie událostí z pixelu (Conversions API)
   Povolené jen prohlížecí události; objednávku a nákup posílá server sám. */
'use strict';

const { send, readBody, sameOrigin, clientIp } = require('../lib/http');
const meta = require('../lib/meta');
const CATALOG = require('../js/catalog.js');

const ALLOWED = ['PageView', 'ViewContent', 'AddToCart', 'InitiateCheckout'];
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse/i;
const IDS = Object.keys(CATALOG.vouchers);

function str(v, max) { return typeof v === 'string' ? v.slice(0, max) : undefined; }

function customData(c) {
  if (!c || typeof c !== 'object') return undefined;
  const out = {};
  if (c.currency === 'CZK') out.currency = 'CZK';
  const value = Number(c.value);
  if (Number.isFinite(value) && value >= 0 && value <= 10000000) out.value = Math.round(value * 100) / 100;
  if (Array.isArray(c.content_ids)) out.content_ids = c.content_ids.filter((x) => IDS.includes(x)).slice(0, 10);
  if (Array.isArray(c.contents)) {
    out.contents = c.contents.slice(0, 10)
      .filter((x) => x && IDS.includes(x.id))
      .map((x) => ({ id: x.id, quantity: Math.max(1, Math.min(20, parseInt(x.quantity, 10) || 1)), item_price: Number(x.item_price) || undefined }));
  }
  if (c.content_type === 'product') out.content_type = 'product';
  const name = str(c.content_name, 80);
  if (name) out.content_name = name;
  const n = parseInt(c.num_items, 10);
  if (n > 0 && n < 100) out.num_items = n;
  return Object.keys(out).length ? out : undefined;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
  if (!sameOrigin(req) || BOT.test(String(req.headers['user-agent'] || ''))) return send(res, 204, {});
  let b;
  try { b = await readBody(req, 4096); } catch (e) { return send(res, 400, { ok: false }); }
  const name = String(b.event_name || '');
  const id = str(b.event_id, 80);
  if (!ALLOWED.includes(name) || !id) return send(res, 400, { ok: false });
  if (!meta.isConfigured()) return send(res, 202, { ok: false, skipped: true });

  let url = str(b.event_source_url, 500);
  try { if (url && !/^https?:$/.test(new URL(url).protocol)) url = undefined; } catch (e) { url = undefined; }
  const fbp = /^fb\.\d\.\d+\.\d+$/.test(b.fbp || '') ? b.fbp : undefined;
  const fbc = /^fb\.\d\.\d+\.[\w-]{1,500}$/.test(b.fbc || '') ? b.fbc : undefined;

  try {
    const r = await meta.sendEvents([meta.event({
      name,
      id,
      url,
      user: meta.userData({ ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 500), fbp, fbc }),
      custom: customData(b.custom_data)
    })]);
    if (!r.ok) console.error('META_CAPI_FAILED', name, r.error);
    return send(res, 200, { ok: r.ok });
  } catch (e) {
    console.error('META_CAPI_ERROR', name, e.message);
    return send(res, 200, { ok: false });
  }
};
