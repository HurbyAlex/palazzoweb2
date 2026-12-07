/* GET /api/cron/fio – pravidelná kontrola plateb (Vercel Cron každých 5 minut)
   Vercel posílá hlavičku Authorization: Bearer ${CRON_SECRET}. */
'use strict';

const crypto = require('crypto');
const { send } = require('../../lib/http');
const fio = require('../../lib/fio');
const store = require('../../lib/store');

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
  const result = await fio.checkPayments();
  return send(res, 200, result);
};
