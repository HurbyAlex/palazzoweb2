/* /api/admin/stays – pobyty na vouchery v administraci (jen po přihlášení)
   GET   → rezervace, pokoje, nastavení a přehled všech voucherů
   POST { action, … } → úpravy; odpověď vždy obsahuje aktuální data */
'use strict';

const { send, readBody, sameOrigin } = require('../../lib/http');
const auth = require('../../lib/auth');
const store = require('../../lib/store');
const stays = require('../../lib/stays');
const orders = require('../../lib/orders');
const notice = require('../../lib/stay-notice');
const stayMail = require('../../lib/stay-mail');

const BY = 'administrace';

async function data(withVouchers) {
  const [config, list, vouchers, info] = await Promise.all([stays.getConfig(), stays.listAll(), withVouchers ? stays.voucherOverview() : null, withVouchers ? notice.info() : null]);
  return { config, notice: info || undefined, open: stays.isOpen(config), stays: list, vouchers: vouchers || undefined, labels: stays.STATUS_LABELS, testCodes: stays.TEST_CODES };
}

const ACTIONS = {
  settings: (b) => stays.settings(b),
  roomsAdd: (b) => stays.roomsAdd(b.text),
  roomSave: (b) => stays.roomSave(b),
  roomDelete: (b) => stays.roomDelete(String(b.id || '')),
  blockAdd: (b) => stays.blockAdd(b),
  blockDelete: (b) => stays.blockDelete(String(b.id || '')),
  create: async (b) => {
    const r = await stays.create(b, { source: 'admin', by: BY, force: Boolean(b.force), test: true, status: b.confirmed ? 'confirmed' : 'new' });
    return { id: r.id, mail: b.confirmed && b.sendEmail ? await stays.mail(r, 'confirmed', { by: BY, message: String(b.message || '').slice(0, 1000) }) : undefined };
  },
  update: async (b) => {
    const r = await stays.update(b.id, b.patch || {}, { by: BY, force: Boolean(b.force) });
    return { id: r.id, mail: b.sendEmail && r.status === 'confirmed' ? await stays.mail(r, 'confirmed', { by: BY, message: String(b.message || '').slice(0, 1000) }) : undefined };
  },
  status: async (b) => {
    const r = await stays.setStatus(b.id, String(b.status || ''), { by: BY, force: Boolean(b.force), reason: b.message });
    const kind = { confirmed: 'confirmed', cancelled: 'cancelled' }[r.status];
    return { id: r.id, mail: b.sendEmail && kind ? await stays.mail(r, kind, { by: BY, message: String(b.message || '').slice(0, 1000) }) : undefined };
  },
  autoAssign: (b) => stays.autoAssign({ from: b.from, to: b.to, by: BY }),
  finishPast: async () => ({ finished: await stays.finishPast({ by: BY }) }),
  delete: (b) => stays.remove(b.id),
  noticeTest: async (b) => ({ to: await notice.sendTest(b.to) }),
  noticeStart: (b) => notice.start({ perDay: b.perDay }),
  noticeStop: () => notice.stop(),
  resendMissing: async () => ({ queued: await orders.queueUndelivered(), now: await orders.retryVoucherEmails() })
};

module.exports = async function handler(req, res) {
  if (!auth.isAuthed(req)) return send(res, 401, { ok: false, error: 'Nepřihlášeno' });
  if (!store.isConfigured()) return send(res, 503, { ok: false, error: 'Databáze není nastavená' });
  let action = 'data';
  try {
    const kind = req.method === 'GET' && (/[?&]preview=([a-z]+)/.exec(req.url) || [])[1];
    if (kind) {
      const html = kind === 'notice' ? notice.preview() : stayMail.preview(kind, await stays.getConfig(), (process.env.SITE_URL || 'https://www.palazzo-d-este.cz').replace(/\/$/, ''));
      if (!html) return send(res, 404, { ok: false, error: 'Neznámý e-mail' });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.statusCode = 200;
      return res.end(html);
    }
    if (req.method === 'GET') return send(res, 200, Object.assign({ ok: true }, await data(true)));
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { ok: false }); }
    if (!sameOrigin(req)) return send(res, 403, { ok: false, error: 'Zakázáno' });
    let b;
    try { b = await readBody(req, 64 * 1024); } catch (e) { return send(res, 400, { ok: false, error: 'Neplatná data' }); }
    action = String(b.action || '');
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, action)) return send(res, 400, { ok: false, error: 'Neznámá akce' });
    const result = await ACTIONS[action](b);
    // přehled voucherů se mění jen s rezervací, ne s nastavením pokojů
    const full = ['create', 'status', 'finishPast', 'noticeStart', 'noticeStop', 'resendMissing'].includes(action);
    return send(res, 200, Object.assign({ ok: true, result: result && !result.rooms ? result : undefined }, await data(full)));
  } catch (e) {
    if (e.user) {
      const error = e.state === 'booked' ? 'Voucher už má rezervaci' + (e.booking && e.booking.date ? ' na ' + require('../../js/stay-rules.js').format(e.booking.date) : '') + '.' : e.message;
      return send(res, 200, { ok: false, error, needForce: Boolean(e.force) });
    }
    console.error('ADMIN_STAYS_FAILED', action, e.message);
    return send(res, 500, { ok: false, error: 'Databáze neodpovídá: ' + e.message.slice(0, 160) });
  }
};
