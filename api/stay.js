/* ==========================================================================
   /api/stay – uplatnění voucheru na webu (stránka uplatneni-voucheru.html)
   GET  → { open, openFrom, preview, from, to } – jsou online rezervace spuštěné?
   POST { step: 'check', code }              → druh voucheru a volné termíny
   POST { step: 'book', code, date, … }      → rezervace: v automatickém provozu hned potvrzená, jinak žádost
   POST { step: 'change', code, email, date } a { step: 'cancel', code, email } → host změní nebo zruší svůj termín
   Rezervace jsou spuštěné od 29. 12. 2026 na pobyty od 1. 7. 2027. Vypnout je jde
   v administraci (Pobyty → Nastavení); stránka pak zákazníkům ukáže jen telefon
   a e-mail. Přihlášená administrace ji vidí jako náhled a může použít zkušební
   kódy (lib/stays.js, TEST_CODES).
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const { send, readBody, sameOrigin, clientIp } = require('../lib/http');
const auth = require('../lib/auth');
const store = require('../lib/store');
const stays = require('../lib/stays');
const R = require('../js/stay-rules.js');
const CATALOG = require('../js/catalog.js');

const LIMIT_10MIN = 20;        // pokusů z jedné IP za 10 minut (hádání kódů)
const SORRY = 'Omlouváme se, teď se to nepodařilo. Zavolejte nám prosím na +420 777 268 888 nebo to zkuste za chvíli znovu.';

async function overLimit(req) {
  const ip = crypto.createHash('sha256').update('pde-stay:' + clientIp(req)).digest('hex').slice(0, 24);
  const key = `stay:rl:${ip}:${Math.floor(Date.now() / 600000)}`;
  const r = await store.pipeline([['INCR', key], ['EXPIRE', key, 600]]);
  return Number(r[0]) > LIMIT_10MIN;
}

/* Co se o rezervaci smí ukázat držiteli kódu: jen termín a stav, žádné osobní údaje */
async function bookedInfo(b) {
  const r = { ok: false, state: 'booked', date: b.date || null, status: b.status || null };
  const config = await stays.getConfig();
  if (b.id && b.date && stays.selfService(b, config)) {       // host si ho smí změnit nebo zrušit sám (ověří se e-mailem z rezervace)
    r.manage = true;
    r.changeDays = config.changeDays;
    r.voucher = { code: b.code, id: b.type, name: b.voucherName, short: ((CATALOG.vouchers[b.type] || {}).short) || '' };
    r.calendar = stays.ownCalendar(b, config, await stays.listAll());
  }
  return r;
}

module.exports = async function handler(req, res) {
  res.setHeader('X-Robots-Tag', 'noindex');
  if (req.method !== 'GET' && req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { ok: false }); }
  if (!store.isConfigured()) return send(res, 503, { ok: false, error: SORRY });
  try {
    const preview = auth.isAuthed(req);
    const config = await stays.getConfig();
    const open = stays.isOpen(config);
    if (req.method === 'GET') {
      return send(res, 200, { ok: true, open, openFrom: open ? undefined : config.openFrom || undefined, preview, from: R.FROM, to: R.TO, auto: config.auto, changeDays: config.changeDays, testCodes: preview ? stays.TEST_CODES : undefined });
    }
    if (!sameOrigin(req)) return send(res, 403, { ok: false, error: 'Zakázáno' });
    if (!open && !preview) return send(res, 403, { ok: false, state: 'closed', error: 'Online rezervace zatím nejsou spuštěné.' });
    let body;
    try { body = await readBody(req, 16 * 1024); } catch (e) { return send(res, 400, { ok: false, error: 'Neplatná data' }); }
    // Zkouška na ostrém webu bez přihlášení: zkušební kódy fungují, jen když je v databázi krátkodobý klíč stay:test:open
    const test = preview || (Object.prototype.hasOwnProperty.call(stays.TEST_CODES, stays.normCode(body.code)) && (await store.cmd('GET', 'stay:test:open')) === '1');
    if (!preview && await overLimit(req)) return send(res, 429, { ok: false, error: 'Příliš mnoho pokusů. Zkuste to prosím za 10 minut nebo nám zavolejte na +420 777 268 888.' });

    if (body.step === 'check') {
      const v = await stays.checkVoucher(body.code, { test });
      const list = await stays.listAll();
      const mine = v.test && list.find((b) => b.test && b.code === v.code && stays.isActive(b));   // zkušební kód se chová jako skutečný
      if (mine) return send(res, 200, await bookedInfo(mine));
      const cal = stays.calendar({ config, list, type: v.id });
      return send(res, 200, { ok: true, voucher: { code: v.code, id: v.id, name: v.name, short: v.short, value: v.value, test: v.test }, calendar: cal });
    }

    if (body.step === 'book') {
      if (body.website) return send(res, 200, { ok: true, id: 'OK' });   // vyplněné skryté pole = robot
      if (body.consent !== true) return send(res, 400, { ok: false, error: 'Potvrďte prosím, že berete na vědomí podmínky.' });
      const guest = { name: body.name, email: body.email, phone: body.phone };
      const b = await stays.create({ code: body.code, date: body.date, guest, note: body.note }, { source: 'web', by: 'host', test });
      const confirmed = b.status === 'confirmed';
      if (!confirmed) {                                       // potvrzené termíny hotel dostane v ranním přehledu
        const hotel = await stays.mail(b, 'hotel');
        if (!hotel.ok) console.error('STAY_HOTEL_NOT_NOTIFIED', b.id, hotel.error);
      }
      const mail = await stays.mail(b, confirmed ? 'confirmed' : 'request', { by: 'systém' });
      return send(res, 200, { ok: true, id: b.id, date: b.date, nights: b.nights, confirmed, emailSent: mail.ok });
    }

    if (body.step === 'change') {
      const b = await stays.guestChange(body.code, body.email, body.date, { test });
      const confirmed = b.status === 'confirmed';
      if (!confirmed) await stays.mail(b, 'hotel');
      const mail = await stays.mail(b, confirmed ? 'confirmed' : 'request', { by: 'systém', message: 'Termín jsme změnili podle vašeho výběru.' });
      return send(res, 200, { ok: true, id: b.id, date: b.date, confirmed, emailSent: mail.ok });
    }
    if (body.step === 'cancel') {
      const b = await stays.guestCancel(body.code, body.email, { test });
      const mail = await stays.mail(b, 'cancelled', { by: 'systém' });
      return send(res, 200, { ok: true, cancelled: true, emailSent: mail.ok });
    }
    return send(res, 400, { ok: false, error: 'Neznámý krok' });
  } catch (e) {
    if (e.user) {
      if (e.state === 'booked') return send(res, 200, await bookedInfo(e.booking));
      return send(res, 200, { ok: false, state: e.state, error: e.message });
    }
    console.error('STAY_FAILED', e.message);
    return send(res, 500, { ok: false, error: SORRY });
  }
};
