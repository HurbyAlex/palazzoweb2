/* ==========================================================================
   Pravidla pro termíny pobytů na vouchery – jediné místo s obdobím platnosti
   a dny, kdy voucher uplatnit nejde (obchodní podmínky, bod 7):
     – platnost 1. 7. 2027 – 31. 12. 2028
     – ne během státních svátků a Vánoc (24.–26. 12.)
   Používá web, administrace i server (lib/stays.js). Další dny (uzavření hotelu,
   delší vánoční období…) si hotel přidá v administraci → Pobyty → Nastavení.
   Datum je všude text RRRR-MM-DD, den = noc příjezdu.
   ========================================================================== */
(function (root) {
  'use strict';

  var FROM = '2027-07-01';
  var TO = '2028-12-31';

  var FIXED = {
    '01-01': 'Nový rok', '05-01': 'Svátek práce', '05-08': 'Den vítězství',
    '07-05': 'Den slovanských věrozvěstů Cyrila a Metoděje', '07-06': 'Den upálení mistra Jana Husa',
    '09-28': 'Den české státnosti', '10-28': 'Den vzniku samostatného československého státu',
    '11-17': 'Den boje za svobodu a demokracii',
    '12-24': 'Štědrý den', '12-25': '1. svátek vánoční', '12-26': '2. svátek vánoční'
  };

  function toDate(day) { return new Date(day + 'T00:00:00Z'); }
  function iso(d) { return d.toISOString().slice(0, 10); }
  function isDay(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(toDate(v)) && iso(toDate(v)) === v; }
  function addDays(day, n) { var d = toDate(day); d.setUTCDate(d.getUTCDate() + n); return iso(d); }

  /* Velikonoční neděle (gregoriánský výpočet) → Velký pátek a pondělí */
  function easterSunday(y) {
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    var i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return iso(new Date(Date.UTC(y, month - 1, day)));
  }

  /* Název svátku, nebo '' */
  function holiday(day) {
    var easter = easterSunday(Number(day.slice(0, 4)));
    if (day === addDays(easter, -2)) return 'Velký pátek';
    if (day === addDays(easter, 1)) return 'Velikonoční pondělí';
    return FIXED[day.slice(5)] || '';
  }

  var DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
  var DAYS_SHORT = ['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'];
  var MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
  function format(day) { var d = toDate(day); return d.getUTCDate() + '. ' + (d.getUTCMonth() + 1) + '. ' + d.getUTCFullYear(); }
  function weekday(day, short) { return (short ? DAYS_SHORT : DAYS)[toDate(day).getUTCDay()]; }

  var RULES = {
    FROM: FROM, TO: TO, MONTHS: MONTHS, CHECK_IN: '14:00', CHECK_OUT: '10:00',
    isDay: isDay, addDays: addDays, holiday: holiday, easterSunday: easterSunday, format: format, weekday: weekday,
    long: function (day) { return weekday(day) + ' ' + format(day); },
    inPeriod: function (day) { return day >= FROM && day <= TO; }
  };

  if (typeof module === 'object' && module.exports) module.exports = RULES;
  else root.PDE_STAY_RULES = RULES;
})(this);
