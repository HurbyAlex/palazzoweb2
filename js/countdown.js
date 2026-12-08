/* ==========================================================================
   Odpočet vánoční slevy
   Běží ve smyčce: každých CONFIG.cycleDays dní (1 = každých 24 h) o půlnoci
   pražského času doběhne na nulu a začne znovu. Všichni návštěvníci vidí stejný čas.
   Když je vyplněné CONFIG.end, odpočítává jen do tohoto data a pak zmizí.

   Kam se vykreslí: prvky s atributem data-countdown
     data-countdown-label="…"         vlastní text nad hodinami
     data-countdown-variant="banner"  pruh nad nabídkou voucherů
     data-countdown-variant="compact" jednořádková verze (pokladna)
   ========================================================================== */
(function () {
  'use strict';

  var CONFIG = {
    enabled: true,
    cycleDays: 1,           // délka jednoho kola ve dnech (1 = 24 h)
    anchor: [2026, 12, 1],  // den, od kterého se kola počítají (půlnoc v Praze)
    end: null,              // pevný konec místo smyčky, např. [2026, 12, 24]
    label: 'Vánoční sleva až 70 % končí za'
  };

  var DAY = 86400000;
  var nodes = document.querySelectorAll('[data-countdown]');
  if (!CONFIG.enabled || !nodes.length) return;

  /* ---------- čas v Praze (včetně letního času) ---------- */
  var fmt = null;
  try {
    fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Prague', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    });
  } catch (e) { /* starý prohlížeč – použije se místní čas */ }

  function pragueOffset(ms) {
    if (!fmt || !fmt.formatToParts) return -new Date(ms).getTimezoneOffset() * 60000;
    var o = {};
    fmt.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
    var asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour % 24, +o.minute, +o.second);
    return asUtc - (ms - ms % 1000);
  }
  function pragueMidnight(dayNumber) {
    var local = dayNumber * DAY;
    return local - pragueOffset(local - pragueOffset(local));
  }
  function dayNumber(y, m, d) { return Date.UTC(y, m - 1, d) / DAY; }

  var anchorDay = dayNumber(CONFIG.anchor[0], CONFIG.anchor[1], CONFIG.anchor[2]);
  var fixedEnd = CONFIG.end ? pragueMidnight(dayNumber(CONFIG.end[0], CONFIG.end[1], CONFIG.end[2])) : 0;
  var cachedEnd = 0;

  function deadline(now) {
    if (fixedEnd) return fixedEnd;
    if (now < cachedEnd) return cachedEnd;
    var n = Math.max(1, CONFIG.cycleDays | 0);
    var today = Math.floor((now + pragueOffset(now)) / DAY);
    var round = Math.floor((today - anchorDay) / n) + 1;
    cachedEnd = pragueMidnight(anchorDay + round * n);
    return cachedEnd;
  }

  /* ---------- vykreslení ---------- */
  function plural(n, one, few, many) { return n === 1 ? one : (n >= 2 && n <= 4 ? few : many); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  var UNITS = [
    { key: 'd', words: ['den', 'dny', 'dní'] },
    { key: 'h', words: ['hodina', 'hodiny', 'hodin'] },
    { key: 'm', words: ['minuta', 'minuty', 'minut'] },
    { key: 's', words: ['sekunda', 'sekundy', 'sekund'] }
  ];

  // dny ukazujeme jen tehdy, když kolo může trvat déle než 24 h
  if (!CONFIG.end && CONFIG.cycleDays <= 1) UNITS.shift();

  function build(el) {
    var label = el.getAttribute('data-countdown-label') || CONFIG.label;
    var variant = el.getAttribute('data-countdown-variant');
    el.setAttribute('role', 'timer');
    el.classList.add('countdown');
    if (variant === 'compact') {
      el.classList.add('countdown--compact');
      el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/></svg>' +
        '<span>' + label + ' <b data-cd-text></b></span>';
      return { compact: el.querySelector('[data-cd-text]') };
    }
    var html = '<p class="countdown__label">' + label + '</p><div class="countdown__clock">';
    if (variant === 'banner') {
      el.classList.add('countdown--banner');
      html = '<p class="countdown__label"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9.5 2.5h5"/></svg><span>' +
        label.replace(/(až\s(?:&nbsp;|\s)?\d+(?:&nbsp;|\s)?%)/, '<em>$1</em>') + '</span></p><div class="countdown__clock">';
    }
    UNITS.forEach(function (u, i) {
      if (i) html += '<span class="countdown__sep" aria-hidden="true">:</span>';
      html += '<span class="countdown__unit"><span class="countdown__num" data-cd="' + u.key + '">00</span><span class="countdown__name" data-cd-name="' + u.key + '"></span></span>';
    });
    el.innerHTML = html + '</div>';
    var refs = {};
    UNITS.forEach(function (u) {
      refs[u.key] = { num: el.querySelector('[data-cd="' + u.key + '"]'), name: el.querySelector('[data-cd-name="' + u.key + '"]'), words: u.words };
    });
    return { units: refs };
  }

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var views = Array.prototype.map.call(nodes, function (el) { var v = build(el); v.el = el; return v; });

  function render() {
    var now = Date.now();
    var left = Math.max(0, deadline(now) - now);
    if (fixedEnd && left <= 0) {
      views.forEach(function (v) { v.el.hidden = true; });
      clearInterval(timer);
      return;
    }
    var total = Math.floor(left / 1000);
    var parts = { d: Math.floor(total / 86400), h: Math.floor(total % 86400 / 3600), m: Math.floor(total % 3600 / 60), s: total % 60 };

    views.forEach(function (v) {
      if (v.compact) {
        var t = (parts.d ? parts.d + ' ' + plural(parts.d, 'den', 'dny', 'dní') + ' ' : '') + pad(parts.h) + ':' + pad(parts.m) + ':' + pad(parts.s);
        if (v.compact.textContent !== t) v.compact.textContent = t;
        return;
      }
      Object.keys(v.units).forEach(function (k) {
        var u = v.units[k];
        var val = pad(parts[k]);
        if (u.last === val) return;
        var first = u.last === undefined;
        u.last = val;
        u.num.textContent = val;
        u.name.textContent = plural(parts[k], u.words[0], u.words[1], u.words[2]);
        if (!reduceMotion && !first) {
          u.num.classList.remove('is-tick');
          void u.num.offsetWidth; // restart animace
          u.num.classList.add('is-tick');
        }
      });
    });
  }

  var timer = setInterval(render, 1000);
  render();
  views.forEach(function (v) { v.el.hidden = false; });
})();
