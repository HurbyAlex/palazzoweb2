/* ==========================================================================
   Anonymní měření návštěvnosti – bez cookies, bez identifikátorů.
   Zdroj návštěvy (Facebook, Instagram, Google, UTM kampaň…) se drží jen po dobu
   návštěvy v sessionStorage, aby šlo objednávku přiřadit ke kampani.
   ========================================================================== */
(function () {
  'use strict';

  var KEY = 'pde_src';
  var ENDPOINT = '/api/t';

  function classifyHost(h) {
    if (/(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/.test(h)) return 'ai';
    if (/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/.test(h)) return 'facebook';
    if (/(^|\.)instagram\.com$/.test(h)) return 'instagram';
    if (/(^|\.)google\./.test(h)) return 'google';
    if (/(^|\.)seznam\.cz$/.test(h)) return 'seznam';
    if (/(^|\.)tiktok\.com$/.test(h)) return 'tiktok';
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(h)) return 'youtube';
    if (/^(mail|email|webmail|posta|outlook)\./.test(h) || /(^|\.)(gmail\.com|outlook\.com|live\.com)$/.test(h)) return 'email';
    return 'web';
  }

  function classify() {
    var q = new URLSearchParams(location.search);
    var src = (q.get('utm_source') || '').toLowerCase();
    var camp = q.get('utm_campaign') || '';
    var med = (q.get('utm_medium') || '').toLowerCase();
    if (!src) {
      if (q.get('fbclid')) src = 'facebook';
      else if (q.get('igshid')) src = 'instagram';
      else if (q.get('gclid') || q.get('gbraid') || q.get('wbraid')) src = 'google';
      else if (q.get('ttclid')) src = 'tiktok';
    }
    if (!src && document.referrer) {
      try {
        var h = new URL(document.referrer).hostname.replace(/^www\./, '');
        if (h && h !== location.hostname) src = classifyHost(h);
      } catch (e) { /* neplatný referrer */ }
    }
    if (!src) {
      var ua = navigator.userAgent || '';
      if (/Instagram/i.test(ua)) src = 'instagram';
      else if (/FBAN|FBAV|FB_IAB/i.test(ua)) src = 'facebook';
    }
    if (!src && /^(e-?mail|newsletter)$/.test(med)) src = 'email';
    return { src: src || 'direct', camp: camp.slice(0, 40) };
  }

  function read() {
    try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { return null; }
  }
  function write(v) {
    try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (e) { /* soukromý režim */ }
  }

  function sendEvent(e, extra) {
    var s = read() || {};
    var data = JSON.stringify({ e: e, src: s.src, camp: s.camp, p: location.pathname, x: extra || null });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([data], { type: 'text/plain' }))) return;
    } catch (err) { /* fallback níže */ }
    try { fetch(ENDPOINT, { method: 'POST', body: data, keepalive: true, headers: { 'Content-Type': 'text/plain' } }); } catch (err) { /* nevadí */ }
  }

  var src = read();
  if (!src) {
    src = classify();
    write(src);
    sendEvent('visit');
  } else {
    // Nová kampaň v rámci stejné návštěvy (např. proklik z jiného příspěvku)
    var q = new URLSearchParams(location.search);
    if (q.get('utm_source')) { src = classify(); write(src); }
  }
  sendEvent('pv');

  window.PDE_TRACK = {
    event: sendEvent,
    source: function () { return read() || { src: 'direct', camp: '' }; }
  };
})();
