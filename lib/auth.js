/* ==========================================================================
   Přihlášení do administrace
     ADMIN_PASSWORD         heslo do /admin
     ADMIN_SESSION_SECRET   tajný klíč pro podpis přihlášení (náhodný řetězec)
   Přihlášení drží podepsaná cookie (HttpOnly, Secure, SameSite=Strict) 12 hodin.
   Po 8 chybných pokusech z jedné IP je přihlášení na 15 minut zablokované.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const store = require('./store');
const { clientIp } = require('./http');

const COOKIE = 'pde_admin';
const TTL = 12 * 3600;

const isConfigured = () => Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_SESSION_SECRET);

function sign(payload) {
  return crypto.createHmac('sha256', process.env.ADMIN_SESSION_SECRET).update(payload).digest('base64url');
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function readCookie(req, name) {
  const header = String(req.headers.cookie || '');
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function isAuthed(req) {
  if (!isConfigured()) return false;
  const v = readCookie(req, COOKIE);
  if (!v) return false;
  const [exp, sig] = v.split('.');
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, sign('admin.' + exp));
}

function cookieHeader(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

/* Záložní počítadlo chybných pokusů v paměti – když databáze neodpovídá,
   do administrace se s heslem pořád dostanete (a uvidíte, co se děje). */
const memFails = new Map();
function memCount(key) {
  const m = memFails.get(key);
  return m && m.until > Date.now() ? m.n : 0;
}

async function login(req, password) {
  if (!isConfigured()) return { ok: false, status: 503, error: 'Administrace není nastavená (chybí ADMIN_PASSWORD).' };
  const ipKey = 'admin:fail:' + crypto.createHash('sha256').update(clientIp(req)).digest('hex').slice(0, 24);
  let fails = memCount(ipKey);
  try {
    fails = Math.max(fails, Number(await store.cmd('GET', ipKey) || 0));
  } catch (e) {
    console.error('ADMIN_LOGIN_DB_FAILED', e.message);
  }
  if (fails >= 8) return { ok: false, status: 429, error: 'Příliš mnoho pokusů. Zkuste to za 15 minut.' };
  if (!safeEqual(password || '', process.env.ADMIN_PASSWORD)) {
    memFails.set(ipKey, { n: memCount(ipKey) + 1, until: Date.now() + 900 * 1000 });
    try { await store.pipeline([['INCR', ipKey], ['EXPIRE', ipKey, 900]]); } catch (e) { /* databáze neodpovídá – stačí paměť */ }
    return { ok: false, status: 401, error: 'Nesprávné heslo.' };
  }
  memFails.delete(ipKey);
  try { await store.cmd('DEL', ipKey); } catch (e) { /* nevadí */ }
  const exp = Math.floor(Date.now() / 1000) + TTL;
  return { ok: true, cookie: cookieHeader(exp + '.' + sign('admin.' + exp), TTL) };
}

const logoutCookie = () => cookieHeader('', 0);

module.exports = { isConfigured, isAuthed, login, logoutCookie };
