/* Pomocné funkce pro serverové funkce Vercelu */
'use strict';

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readBody(req, limit = 64 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8') || '{}');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function clientIp(req) {
  const xf = String(req.headers['x-forwarded-for'] || '');
  return (xf.split(',')[0] || req.socket && req.socket.remoteAddress || 'unknown').trim();
}

function requestHost(req) {
  return String(req.headers['x-forwarded-host'] || req.headers.host || '');
}

/* POST z jiného webu odmítnout (ochrana proti CSRF) */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === requestHost(req);
  } catch (e) {
    return false;
  }
}

const escapeHtml = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const formatCZK = (n) => new Intl.NumberFormat('cs-CZ').format(n).replace(/\s/g, ' ') + ' Kč';

/* Datum v Praze ve tvaru RRRR-MM-DD */
function pragueDay(d = new Date()) {
  return d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
}

module.exports = { send, readBody, clientIp, requestHost, sameOrigin, escapeHtml, formatCZK, pragueDay };
