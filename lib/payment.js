/* ==========================================================================
   QR platba (formát SPAYD – „QR Platba“ české banky)
   Používá api/order.js (objednávka, e-maily) i api/qr.js (obrázek QR kódu).

   Proměnné prostředí:
     BANK_ACCOUNT     číslo účtu, např. "123456789/0800" (volitelně s předčíslím)
     BANK_IBAN        volitelné; když chybí, dopočítá se z BANK_ACCOUNT
     BANK_RECIPIENT   název příjemce v QR platbě (výchozí "Palazzo d'Este Group s.r.o.")
   ========================================================================== */
'use strict';

const QRCode = require('qrcode');

const DEFAULT_RECIPIENT = "Palazzo d'Este Group s.r.o.";

/* České číslo účtu -> IBAN (CZkk BBBB PPPPPP NNNNNNNNNN) */
function accountToIban(account) {
  const m = /^(?:(\d{1,6})-)?(\d{2,10})\/(\d{4})$/.exec(String(account || '').replace(/\s/g, ''));
  if (!m) return null;
  const bban = m[3] + (m[1] || '').padStart(6, '0') + m[2].padStart(10, '0');
  const numeric = bban + '123500'; // C=12, Z=35, 00
  let rem = 0;
  for (const ch of numeric) rem = (rem * 10 + Number(ch)) % 97;
  return 'CZ' + String(98 - rem).padStart(2, '0') + bban;
}

function bankDetails() {
  const account = (process.env.BANK_ACCOUNT || '').trim();
  const iban = (process.env.BANK_IBAN || '').replace(/\s/g, '').toUpperCase() || accountToIban(account);
  const recipient = (process.env.BANK_RECIPIENT || DEFAULT_RECIPIENT).trim();
  return { account: account || null, iban: iban || null, recipient };
}

/* Hodnoty v SPAYD: bez diakritiky, bez hvězdičky, velkými písmeny */
function spaydText(value, max) {
  return String(value)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\*/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .toUpperCase()
    .trim()
    .slice(0, max);
}

function buildSpayd({ iban, amount, vs, recipient }) {
  if (!iban) return null;
  const parts = [
    'SPD*1.0',
    'ACC:' + iban,
    'AM:' + Number(amount).toFixed(2),
    'CC:CZK',
    'X-VS:' + vs,
    'MSG:' + spaydText('Voucher Palazzo ' + vs, 60)
  ];
  if (recipient) parts.push('RN:' + spaydText(recipient, 35));
  return parts.join('*');
}

function qrPng(text) {
  return QRCode.toBuffer(text, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 420 });
}

/* Validace parametrů pro veřejný obrázek QR kódu */
function parseQrParams(vs, amount) {
  const v = String(vs || '');
  const a = Number(amount);
  if (!/^\d{1,10}$/.test(v)) return null;
  if (!Number.isInteger(a) || a < 1 || a > 2000000) return null;
  return { vs: v, amount: a };
}

module.exports = { accountToIban, bankDetails, buildSpayd, qrPng, parseQrParams, DEFAULT_RECIPIENT };
