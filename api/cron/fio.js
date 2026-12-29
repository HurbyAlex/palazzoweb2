/* GET /api/cron/fio – pravidelná kontrola plateb (Vercel Cron každých 5 minut)
   Po kontrole plateb: odložení plateb parku Svět obrů z nespárovaných (lib/fio.js),
   automatické připomínky nezaplaceným (lib/reminders.js)
   a jednou denně záloha dat e-mailem (lib/backup.js).
   Vercel posílá hlavičku Authorization: Bearer ${CRON_SECRET}. */
'use strict';

const crypto = require('crypto');
const { send } = require('../../lib/http');
const fio = require('../../lib/fio');
const store = require('../../lib/store');
const reminders = require('../../lib/reminders');
const backup = require('../../lib/backup');
const migrateStats = require('../../lib/migrate-stats');
const orders = require('../../lib/orders');
const stayNotice = require('../../lib/stay-notice');
const stayRobot = require('../../lib/stay-robot');
const indexnow = require('../../lib/indexnow');

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = Buffer.from(String(req.headers.authorization || ''));
  const want = Buffer.from('Bearer ' + secret);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

module.exports = async function handler(req, res) {
  if (!authorized(req)) return send(res, 401, { ok: false });
  if (!store.isConfigured()) return send(res, 200, { ok: false, error: 'Databáze není nastavená' });
  if (!(await store.isReady())) return send(res, 200, { ok: true, skipped: true, message: 'Nová databáze čeká na načtení původních dat' });
  const result = await fio.checkPayments();
  try {
    // Platby parku Svět obrů, které visí mezi nespárovanými, odložit stranou (lib/fio.js)
    const h = await fio.hideSvetObruUnmatched();
    if (h.moved) result.svetObruHidden = h.moved;
  } catch (e) {
    console.error('SVETOBRU_SWEEP_FAILED', e.message);
  }
  const siteUrl = process.env.SITE_URL || 'https://www.palazzo-d-este.cz';
  try {
    result.reminders = await reminders.run({ siteUrl });
  } catch (e) {
    console.error('REMINDERS_FAILED', e.message);
    result.reminders = { ok: false, error: e.message.slice(0, 160) };
  }
  try {
    // Pobyty bez obsluhy: pokoje, uplatnění po odjezdu, připomínky hostům, ranní přehled hotelu
    const s = await stayRobot.run();
    if (s) result.stays = s;
  } catch (e) {
    console.error('STAY_ROBOT_FAILED', e.message);
  }
  try {
    // Vouchery, které napoprvé neodešly, a jednorázový e-mail o online rezervacích
    const v = await orders.retryVoucherEmails();
    if (v) result.voucherRetry = v;
    const n = await stayNotice.run();
    if (n) result.stayNotice = n;
  } catch (e) {
    console.error('MAIL_QUEUE_FAILED', e.message);
  }
  try {
    const b = await backup.maybeDaily();
    if (b) result.backup = { ok: b.ok, error: b.error };
  } catch (e) {
    console.error('BACKUP_FAILED', e.message);
    result.backup = { ok: false, error: e.message.slice(0, 160) };
  }
  try {
    // Od 1. 1. 2027 jednorázově převést starou statistiku z Upstash (lib/migrate-stats.js)
    const m = await migrateStats.run();
    if (m) result.stats = m;
  } catch (e) {
    console.error('STATS_MIGRATION_FAILED', e.message);
  }
  try {
    // Seznam a Bing: jednou po změně obsahu webu (lib/indexnow.js)
    const x = await indexnow.run();
    if (x) result.indexnow = x;
  } catch (e) {
    console.error('INDEXNOW_FAILED', e.message);
  }
  return send(res, 200, result);
};
