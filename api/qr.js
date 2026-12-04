/* ==========================================================================
   GET /api/qr?vs=1234567890&amount=2499 – PNG s QR platbou
   Účet a příjemce bere z proměnných prostředí (lib/payment.js), takže
   z adresy nelze změnit, kam platba půjde.
   ========================================================================== */
'use strict';

const { bankDetails, buildSpayd, qrPng, parseQrParams } = require('../lib/payment');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD');
    return res.end();
  }
  const url = new URL(req.url, 'http://localhost');
  const params = parseQrParams(url.searchParams.get('vs'), url.searchParams.get('amount'));
  if (!params) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Neplatné parametry.');
  }
  const bank = bankDetails();
  const spayd = buildSpayd({ iban: bank.iban, amount: params.amount, vs: params.vs, recipient: bank.recipient });
  if (!spayd) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Číslo účtu zatím není nastavené.');
  }
  try {
    const png = await qrPng(spayd);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('Content-Length', png.length);
    return res.end(req.method === 'HEAD' ? undefined : png);
  } catch (e) {
    console.error('QR_FAILED', e.message);
    res.statusCode = 500;
    return res.end();
  }
};
