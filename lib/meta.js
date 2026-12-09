/* ==========================================================================
   Meta Conversions API (CAPI)
     META_PIXEL_ID         ID datasetu (výchozí 1481843716712432)
     META_CAPI_TOKEN       přístupový token z Events Manageru (Nastavení → Conversions API)
     META_GRAPH_VERSION    volitelné, výchozí v23.0
     META_TEST_EVENT_CODE  volitelné – události se pak zobrazí v „Testovat události“
   Objednávka → AddPaymentInfo (pixel + server), zaplacení → Purchase (jen server, po spárování platby).
   Osobní údaje se posílají jen jako SHA-256 hash, a jen se souhlasem návštěvníka.
   ========================================================================== */
'use strict';

const crypto = require('crypto');

const PIXEL_ID = () => process.env.META_PIXEL_ID || '1481843716712432';
const isConfigured = () => Boolean(process.env.META_CAPI_TOKEN && PIXEL_ID());

const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const norm = (v) => String(v || '').trim().toLowerCase();

function hashEmail(e) { const v = norm(e); return v ? sha(v) : undefined; }
function hashPhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (!d) return undefined;
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 9) d = '420' + d; // české číslo bez předvolby
  return sha(d);
}
function hashName(n) { const v = norm(n).replace(/[\s.,'’-]+/g, ''); return v ? sha(v) : undefined; }

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/);
  if (parts.length < 2) return { fn: parts[0] || '', ln: '' };
  return { fn: parts[0], ln: parts[parts.length - 1] };
}

function clean(obj) {
  Object.keys(obj).forEach((k) => { if (obj[k] === undefined || obj[k] === null || obj[k] === '') delete obj[k]; });
  return obj;
}

function userData({ ip, ua, fbp, fbc, email, phone, name, country }) {
  const n = splitName(name);
  return clean({
    client_ip_address: ip,
    client_user_agent: ua,
    fbp,
    fbc,
    em: email ? [hashEmail(email)] : undefined,
    ph: phone ? [hashPhone(phone)].filter(Boolean) : undefined,
    fn: n.fn ? [hashName(n.fn)] : undefined,
    ln: n.ln ? [hashName(n.ln)] : undefined,
    country: country ? [sha(norm(country))] : undefined,
    external_id: email ? [hashEmail(email)] : undefined
  });
}

async function sendEvents(events, { testEventCode } = {}) {
  if (!isConfigured()) return { ok: false, skipped: true, error: 'Chybí META_CAPI_TOKEN' };
  const version = process.env.META_GRAPH_VERSION || 'v23.0';
  const body = { data: events, access_token: process.env.META_CAPI_TOKEN };
  const code = testEventCode || process.env.META_TEST_EVENT_CODE;
  if (code) body.test_event_code = code;
  const base = (process.env.META_API_BASE || 'https://graph.facebook.com').replace(/\/$/, '');
  const res = await fetch(`${base}/${version}/${PIXEL_ID()}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (json.error && (json.error.error_user_msg || json.error.message)) || ('HTTP ' + res.status);
    return { ok: false, error: 'Meta: ' + String(msg).slice(0, 300) };
  }
  return { ok: true, eventsReceived: json.events_received, fbtraceId: json.fbtrace_id };
}

function event({ name, id, url, user, custom, time }) {
  return clean({
    event_name: name,
    event_time: Math.floor((time || Date.now()) / 1000),
    event_id: id,
    action_source: 'website',
    event_source_url: url,
    user_data: user,
    custom_data: custom
  });
}

/* Validace identifikátorů z cookies _fbp / _fbc */
const cleanFbp = (v) => (/^fb\.\d\.\d+\.\d+$/.test(v || '') ? v : undefined);
const cleanFbc = (v) => (/^fb\.\d\.\d+\.[\w-]{1,500}$/.test(v || '') ? v : undefined);

/* Událost k objednávce (AddPaymentInfo při objednání, Purchase po zaplacení).
   Údaje o zákazníkovi a prohlížeči se berou z objednávky – uložené jen se souhlasem. */
function orderEvent(o, name, id) {
  const m = o.meta || {};
  const c = o.customer || {};
  return event({
    name,
    id,
    url: m.url || undefined,
    user: userData({ ip: m.ip, ua: m.ua, fbp: m.fbp, fbc: m.fbc, email: c.email, phone: c.phone, name: c.name, country: 'cz' }),
    custom: {
      currency: 'CZK', value: o.total, order_id: o.number, content_type: 'product',
      content_ids: (o.items || []).map((i) => i.id),
      contents: (o.items || []).map((i) => ({ id: i.id, quantity: i.qty, item_price: i.unit })),
      num_items: (o.items || []).reduce((s, i) => s + i.qty, 0)
    }
  });
}

module.exports = { PIXEL_ID, isConfigured, userData, sendEvents, event, hashEmail, cleanFbp, cleanFbc, orderEvent };
