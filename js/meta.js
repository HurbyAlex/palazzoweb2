/* ==========================================================================
   Meta Pixel + Conversions API (deduplikace přes shodné event_id)
   Spouští se jen se souhlasem s marketingovými cookies (js/consent.js).
   Objednávku (AddPaymentInfo) posílá server sám z /api/order se stejným event_id;
   Purchase posílá server až po zaplacení (lib/orders.js).
   ========================================================================== */
(function () {
  'use strict';

  var PIXEL_ID = '1481843716712432';
  var CAPI_ENDPOINT = '/api/meta';
  var loaded = false;
  var queue = [];

  function uid(prefix) {
    var r = (window.crypto && crypto.getRandomValues) ? Array.prototype.map.call(crypto.getRandomValues(new Uint32Array(2)), function (n) { return n.toString(36); }).join('') : Math.random().toString(36).slice(2);
    return prefix + '-' + Date.now().toString(36) + '-' + r;
  }

  function cookieDomain() {
    var h = location.hostname;
    return /(^|\.)palazzo-d-este\.cz$/.test(h) ? '; domain=.palazzo-d-este.cz' : '';
  }
  function getCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }
  function setCookie(name, value) {
    document.cookie = name + '=' + encodeURIComponent(value) + '; path=/; max-age=' + (90 * 86400) + '; SameSite=Lax' + cookieDomain() + (location.protocol === 'https:' ? '; Secure' : '');
  }

  /* _fbp a _fbc ve formátu Mety – nastavíme je sami, aby je měl pixel i CAPI hned */
  function ensureFbCookies() {
    if (!getCookie('_fbp')) setCookie('_fbp', 'fb.1.' + Date.now() + '.' + Math.floor(Math.random() * 1e10));
    var fbclid = new URLSearchParams(location.search).get('fbclid');
    if (fbclid && getCookie('_fbc').split('.').pop() !== fbclid) setCookie('_fbc', 'fb.1.' + Date.now() + '.' + fbclid);
  }
  function fbIds() { return { fbp: getCookie('_fbp') || undefined, fbc: getCookie('_fbc') || undefined }; }

  function loadPixel() {
    if (loaded) return;
    loaded = true;
    ensureFbCookies();
    /* eslint-disable */
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
    /* eslint-enable */
    window.fbq('init', PIXEL_ID);
    queue.splice(0).forEach(function (args) { send.apply(null, args); });
  }

  function sendCapi(name, eventId, params) {
    var ids = fbIds();
    var body = JSON.stringify({ event_name: name, event_id: eventId, custom_data: params || {}, event_source_url: location.href.split('#')[0], fbp: ids.fbp, fbc: ids.fbc });
    try {
      fetch(CAPI_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body, keepalive: true, credentials: 'same-origin' });
    } catch (e) { /* nevadí */ }
  }

  function send(name, params, eventId, opts) {
    if (!window.PDE_CONSENT || !window.PDE_CONSENT.marketing()) return;
    if (!loaded) { queue.push([name, params, eventId, opts]); loadPixel(); return; }
    eventId = eventId || uid(name.toLowerCase());
    window.fbq('track', name, params || {}, { eventID: eventId });
    if (!(opts && opts.pixelOnly)) sendCapi(name, eventId, params);
  }

  window.PDE_META = {
    track: function (name, params, eventId, opts) { send(name, params, eventId, opts); },
    ids: function () { return window.PDE_CONSENT && window.PDE_CONSENT.marketing() ? fbIds() : {}; },
    consent: function () { return Boolean(window.PDE_CONSENT && window.PDE_CONSENT.marketing()); }
  };

  /* ---------- Automatické události ---------- */
  var CATALOG = window.PDE_CATALOG;
  function start() {
    send('PageView', {});
    var section = document.getElementById('vouchery');
    if (section && CATALOG && 'IntersectionObserver' in window) {
      var seen = false;
      new IntersectionObserver(function (entries, obs) {
        if (seen || !entries[0].isIntersecting) return;
        seen = true;
        obs.disconnect();
        send('ViewContent', {
          content_type: 'product',
          content_ids: Object.keys(CATALOG.vouchers),
          content_name: 'Vánoční pobytové vouchery',
          currency: 'CZK'
        });
      }, { threshold: 0.25 }).observe(section);
    }
  }

  function init() {
    if (window.PDE_CONSENT && window.PDE_CONSENT.marketing()) start();
    if (window.PDE_CONSENT) {
      window.PDE_CONSENT.onChange(function (c) {
        if (c.marketing && !loaded) start();
        if (!c.marketing) {
          if (loaded && window.fbq) window.fbq('consent', 'revoke');
          ['_fbp', '_fbc'].forEach(function (n) {
            document.cookie = n + '=; path=/; max-age=0' + cookieDomain();
            document.cookie = n + '=; path=/; max-age=0';
          });
        }
      });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
