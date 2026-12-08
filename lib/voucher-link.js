/* Podepsané odkazy ke stažení PDF voucheru (bez přihlášení, nelze uhodnout) */
'use strict';

const crypto = require('crypto');

const secret = () => process.env.VOUCHER_LINK_SECRET || process.env.ADMIN_SESSION_SECRET || '';
const isConfigured = () => Boolean(secret());

function sign(code) {
  return crypto.createHmac('sha256', secret()).update('voucher:' + String(code).toUpperCase()).digest('base64url').slice(0, 22);
}

function verify(code, sig) {
  if (!isConfigured() || !code || !sig) return false;
  const a = Buffer.from(sign(code));
  const b = Buffer.from(String(sig));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function url(siteUrl, code) {
  if (!isConfigured() || !siteUrl) return null;
  return `${siteUrl.replace(/\/$/, '')}/api/voucher?c=${encodeURIComponent(code)}&s=${sign(code)}`;
}

module.exports = { isConfigured, sign, verify, url };
