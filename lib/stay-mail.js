/* ==========================================================================
   Doplňky k e-mailům o termínu pobytu: událost do kalendáře (.ics) a ukázky
   všech e-mailů pro náhled v administraci (/api/admin/stays?preview=…)
   ========================================================================== */
'use strict';

const email = require('./email');
const R = require('../js/stay-rules.js');

/* Pražský čas → UTC ve tvaru pro kalendář (hodí se i kolem změny času) */
function utc(day, time) {
  const guess = Date.parse(`${day}T${time}:00Z`);
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(guess));
  const real = new Date(guess - (Date.parse(local.replace(' ', 'T') + 'Z') - guess));
  return real.toISOString().replace(/[-:]|\.\d{3}/g, '');
}
const escIcs = (s) => String(s).replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
/* Řádek smí mít nejvýš 75 bajtů, zbytek pokračuje na dalším řádku s mezerou */
function fold(line) {
  const out = [];
  let cur = '', size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > 73) { out.push(cur); cur = ' '; size = 1; }
    cur += ch; size += n;
  }
  return out.concat(cur).join('\r\n');
}
function ics(b, now = Date.now()) {
  const wholeDay = b.type === 'hodnotovy' && !b.room;
  const end = R.addDays(b.date, b.nights || 1);
  const compact = (d) => d.replace(/-/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', "PRODID:-//Palazzo d'Este//Pobyty//CS", 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:pobyt-${b.id}@palazzo-d-este.cz`, `DTSTAMP:${new Date(now).toISOString().replace(/[-:]|\.\d{3}/g, '')}`, `SEQUENCE:${Math.floor(now / 60000)}`,
    ...(wholeDay ? [`DTSTART;VALUE=DATE:${compact(b.date)}`, `DTEND;VALUE=DATE:${compact(R.addDays(b.date, 1))}`] : [`DTSTART:${utc(b.date, R.CHECK_IN)}`, `DTEND:${utc(end, R.CHECK_OUT)}`]),
    "SUMMARY:Pobyt v zámeckém hotelu Palazzo d'Este", 'LOCATION:' + escIcs('Chlum u Třeboně 1, 378 04 Chlum u Třeboně'),
    'DESCRIPTION:' + escIcs(`${b.voucherName}\nKód voucheru: ${b.code}\nTelefon do hotelu: ${email.HOTEL.phone}`),
    'STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'END:VEVENT', 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
const attachment = (b) => ({ filename: 'pobyt-palazzo-d-este.ics', content: Buffer.from(ics(b)).toString('base64'), content_type: 'text/calendar; charset=utf-8; method=PUBLISH' });

/* ---------- Ukázky ---------- */
const SAMPLE = {
  id: 'UKAZKA', code: 'PDE-ABCD-1234', type: 'wellness-pobyt', voucherName: 'Zámecký wellness pobyt pro dva – 1 noc', date: '2027-08-20', nights: 1, room: 'r1',
  status: 'confirmed', confirmedAt: '2027-01-05T10:00:00Z', guest: { name: 'Jana Nováková', email: 'jana@example.com', phone: '+420 777 000 000' }, note: 'Přijedeme kolem 17. hodiny.'
};
const VALUE = Object.assign({}, SAMPLE, { type: 'hodnotovy', voucherName: 'Hodnotový dárkový voucher 2 000 Kč', room: null, note: 'Večeře pro dva.' });
const PREVIEWS = {
  confirmed: (c) => email.stayConfirmedEmail(SAMPLE, '', c.manage),
  changed: (c) => email.stayConfirmedEmail(SAMPLE, '', c.manage, '2027-08-13'),
  cancelled: (c) => email.stayCancelledEmail(Object.assign({ cancelledBy: 'host' }, SAMPLE), '', c.url),
  reminder: () => email.stayReminderEmail(SAMPLE, null),
  request: () => email.stayRequestEmail(VALUE),
  hotel: (c) => email.stayHotelEmail(VALUE, c.admin),
  digest: (c) => email.stayDigestEmail({
    today: [Object.assign({ roomName: 'Pokoj 1' }, SAMPLE)], tomorrow: [], changed: [], cancelled: [], noRoom: [], waiting: [VALUE],
    added: [Object.assign({}, SAMPLE, { roomName: 'Pokoj 2', type: 'romantika', voucherName: 'Romantika na zámku – 1 noc', date: '2027-09-03', guest: { name: 'Petr Novák' }, note: '' })]
  }, c.admin)
};
function preview(kind, config, site) {
  if (!Object.prototype.hasOwnProperty.call(PREVIEWS, kind)) return null;
  const url = `${site}/uplatneni-voucheru.html`;
  return PREVIEWS[kind]({ url, admin: site + '/admin#pobyty', manage: config.changeDays === null ? null : { url, days: config.changeDays } });
}

module.exports = { ics, attachment, preview, utc };
