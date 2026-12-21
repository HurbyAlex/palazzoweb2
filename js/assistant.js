/* ==========================================================================
   AI asistent – plovoucí okno s chatem
   Načítá se až po načtení stránky; tlačítko se ukáže jen tehdy,
   když je asistent na serveru zapnutý (GET /api/assistant).
   Odpovědi se vkládají jako text (žádné HTML z modelu), telefon,
   e-mail a odkazy na web se převádějí na klikatelné odkazy.
   ========================================================================== */
(function () {
  'use strict';

  var API = '/api/assistant';
  var PHONE = '+420 777 268 888';
  var TEL = 'tel:+420777268888';
  var STORE_KEY = 'pde-assistant';
  var GREETING = 'Dobrý den, jsem virtuální asistent Palazzo d\u2019Este. Poradím vám s cenami voucherů, s tím, co obsahují, a jak si domluvit termín pobytu. S čímkoli dalším vám rádi pomohou kolegové na telefonu ' + PHONE + '.';
  var CHIPS = ['Kolik stojí vouchery?', 'Od kdy můžu voucher uplatnit?', 'Jak si domluvím termín pobytu?'];

  var state = { messages: [], busy: false, open: false, cid: '' };
  // náhodné číslo konverzace – jen aby šly dotazy jedné konverzace zobrazit pohromadě
  function newCid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  var el = {};

  function load() {
    try {
      var raw = sessionStorage.getItem(STORE_KEY);
      var data = raw ? JSON.parse(raw) : null;
      if (data && Array.isArray(data.messages)) state.messages = data.messages.slice(-30);
      if (data && /^[a-z0-9]{6,20}$/.test(data.cid || '')) state.cid = data.cid;
    } catch (e) { /* bez úložiště to funguje taky */ }
  }
  function save() {
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify({ messages: state.messages.slice(-30), cid: state.cid })); } catch (e) { /* nic */ }
  }

  function h(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    });
    (children || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }

  /* Text → uzly s odkazy na telefon, e-mail a stránky tohoto webu */
  var LINK = /(\+420[\s\u00a0]?\d{3}[\s\u00a0]?\d{3}[\s\u00a0]?\d{3})|([A-Za-z0-9._%+-]+@palazzo-d-este\.cz)|((?:https?:\/\/)?www\.palazzo-d-este\.cz(?:\/[A-Za-z0-9\-._~\/#]*)?)/g;
  function linkify(parent, text) {
    var last = 0;
    text.replace(LINK, function (m, phone, mail, url, idx) {
      if (idx > last) parent.appendChild(document.createTextNode(text.slice(last, idx)));
      var trail = '';
      if (url) { var t = /[.,)]+$/.exec(m); if (t) { trail = t[0]; m = m.slice(0, -trail.length); url = m; } }
      var href = phone ? 'tel:' + phone.replace(/[\s\u00a0]/g, '') : mail ? 'mailto:' + mail : (/^https?:/.test(url) ? url : 'https://' + url);
      parent.appendChild(h('a', { href: href, text: m }));
      if (trail) parent.appendChild(document.createTextNode(trail));
      last = idx + m.length + trail.length;
      return m;
    });
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  function bubble(role, text) {
    var b = h('div', { class: 'pa-msg pa-msg--' + role });
    text.split(/\n{2,}/).forEach(function (para) {
      var p = h('p');
      para.split('\n').forEach(function (line, i) {
        if (i) p.appendChild(document.createElement('br'));
        linkify(p, line);
      });
      b.appendChild(p);
    });
    return b;
  }

  function scrollDown() { el.log.scrollTop = el.log.scrollHeight; }

  function render() {
    el.log.textContent = '';
    el.log.appendChild(bubble('assistant', GREETING));
    state.messages.forEach(function (m) { el.log.appendChild(bubble(m.role, m.text)); });
    el.chips.hidden = state.messages.length > 0;
    scrollDown();
  }

  function setBusy(on) {
    state.busy = on;
    el.send.disabled = on;
    el.input.setAttribute('aria-busy', on ? 'true' : 'false');
    if (on) {
      el.typing = h('div', { class: 'pa-msg pa-msg--assistant pa-typing', 'aria-label': 'Asistent píše…' }, [h('span'), h('span'), h('span')]);
      el.log.appendChild(el.typing);
      scrollDown();
    } else if (el.typing) {
      el.typing.remove();
      el.typing = null;
    }
  }

  function ask(text) {
    text = String(text || '').trim();
    if (!text || state.busy) return;
    if (text.length > 600) text = text.slice(0, 600);
    state.messages.push({ role: 'user', text: text });
    save();
    el.chips.hidden = true;
    el.log.appendChild(bubble('user', text));
    el.input.value = '';
    autosize();
    setBusy(true);

    if (!state.cid) state.cid = newCid();
    var payload = { messages: state.messages.slice(-12), cid: state.cid, page: location.pathname };
    fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (d) {
        var reply = d && d.reply ? String(d.reply) : 'Omlouvám se, teď vám nedokážu odpovědět. Zavolejte prosím na ' + PHONE + '.';
        state.messages.push({ role: 'assistant', text: reply });
        save();
        setBusy(false);
        el.log.appendChild(bubble('assistant', reply));
        scrollDown();
      })
      .catch(function () {
        setBusy(false);
        var reply = 'Nepodařilo se spojit se serverem. Zkuste to prosím znovu, nebo zavolejte na ' + PHONE + '.';
        el.log.appendChild(bubble('assistant', reply));
        scrollDown();
      })
      .then(function () { if (state.open) el.input.focus(); });
  }

  function autosize() {
    el.input.style.height = 'auto';
    el.input.style.height = Math.min(el.input.scrollHeight, 120) + 'px';
  }

  function open() {
    if (state.open) return;
    state.open = true;
    el.panel.hidden = false;
    el.fab.setAttribute('aria-expanded', 'true');
    document.documentElement.classList.add('pa-open');
    render();
    requestAnimationFrame(function () { el.panel.classList.add('is-open'); el.input.focus(); });
  }
  function close() {
    if (!state.open) return;
    state.open = false;
    el.panel.classList.remove('is-open');
    el.fab.setAttribute('aria-expanded', 'false');
    document.documentElement.classList.remove('pa-open');
    setTimeout(function () { if (!state.open) el.panel.hidden = true; }, 200);
    el.fab.focus();
  }

  function build() {
    var icon = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 3C6.5 3 2 6.6 2 11c0 2.3 1.2 4.4 3.2 5.8L4.5 21l4.3-2.4c1 .3 2.1.4 3.2.4 5.5 0 10-3.6 10-8s-4.5-8-10-8Zm-4 9.3a1.3 1.3 0 1 1 0-2.6 1.3 1.3 0 0 1 0 2.6Zm4 0a1.3 1.3 0 1 1 0-2.6 1.3 1.3 0 0 1 0 2.6Zm4 0a1.3 1.3 0 1 1 0-2.6 1.3 1.3 0 0 1 0 2.6Z"/></svg>';

    el.fab = h('button', { type: 'button', class: 'pa-fab', 'aria-controls': 'pa-panel', 'aria-expanded': 'false', 'aria-label': 'Otevřít AI asistenta – dotazy na ceny a termíny' });
    el.fab.innerHTML = icon + '<span class="pa-fab__label">Zeptejte se</span>';

    el.log = h('div', { class: 'pa-log', role: 'log', 'aria-live': 'polite', 'aria-relevant': 'additions' });
    el.chips = h('div', { class: 'pa-chips' }, CHIPS.map(function (c) {
      var b = h('button', { type: 'button', class: 'pa-chip', text: c });
      b.addEventListener('click', function () { ask(c); });
      return b;
    }));
    el.input = h('textarea', { class: 'pa-input', rows: '1', maxlength: '600', placeholder: 'Napište dotaz…', 'aria-label': 'Váš dotaz pro asistenta', enterkeyhint: 'send' });
    el.send = h('button', { type: 'submit', class: 'pa-send', 'aria-label': 'Odeslat dotaz' });
    el.send.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="M3.4 20.4 21 12 3.4 3.6 3 10.1l12 1.9-12 1.9z"/></svg>';
    var form = h('form', { class: 'pa-form' }, [el.input, el.send]);

    var closeBtn = h('button', { type: 'button', class: 'pa-close', 'aria-label': 'Zavřít asistenta' });
    closeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" d="M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 0 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z"/></svg>';

    var call = h('a', { class: 'pa-call', href: TEL }, [document.createTextNode('Zavolat ' + PHONE)]);
    var note = h('p', { class: 'pa-note' });
    note.appendChild(document.createTextNode('Odpovídá umělá inteligence a může se splést – závazné jsou '));
    note.appendChild(h('a', { href: '/obchodni-podminky.html', text: 'obchodní podmínky' }));
    note.appendChild(document.createTextNode('. Dotazy ukládáme bez vazby na vás, abychom zlepšovali odpovědi ('));
    note.appendChild(h('a', { href: '/ochrana-osobnich-udaju.html', text: 'více' }));
    note.appendChild(document.createTextNode('). Neuvádějte prosím osobní údaje.'));

    el.panel = h('section', { id: 'pa-panel', class: 'pa-panel', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'pa-title', hidden: '' }, [
      h('header', { class: 'pa-head' }, [
        h('div', { class: 'pa-head__text' }, [
          h('h2', { id: 'pa-title', class: 'pa-title', text: 'Asistent Palazzo d\u2019Este' }),
          h('p', { class: 'pa-sub', text: 'Ceny, vouchery a termíny pobytu' })
        ]),
        closeBtn
      ]),
      el.log,
      el.chips,
      form,
      h('div', { class: 'pa-foot' }, [call, note])
    ]);

    el.fab.addEventListener('click', function () { state.open ? close() : open(); });
    closeBtn.addEventListener('click', close);
    form.addEventListener('submit', function (e) { e.preventDefault(); ask(el.input.value); });
    el.input.addEventListener('input', autosize);
    el.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(el.input.value); }
    });
    el.panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });

    document.body.appendChild(el.panel);
    document.body.appendChild(el.fab);

    /* Na mobilu by tlačítko na první obrazovce zakrylo „Vybrat dárkový voucher“ –
       ukáže se až po odscrollování (nebo hned, když už konverzace běží) */
    var small = window.matchMedia ? window.matchMedia('(max-width: 640px)') : null;
    // V pokladně by na mobilu zakrylo políčka souhlasu a tlačítko objednávky – tam se neukazuje
    var checkout = /pokladna/.test(location.pathname);
    function reveal() {
      var show = !small || !small.matches || (!checkout && (state.messages.length > 0 || window.scrollY > 420));
      el.fab.classList.toggle('is-ready', show);
    }
    window.addEventListener('scroll', reveal, { passive: true });
    if (small && small.addEventListener) small.addEventListener('change', reveal);
    requestAnimationFrame(reveal);
  }

  function start() {
    fetch(API, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.enabled) return;
        load();
        var css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = '/css/assistant.css';
        css.onload = build;
        document.head.appendChild(css);
      })
      .catch(function () { /* asistent se prostě nezobrazí */ });
  }

  function later() {
    if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 4000 });
    else setTimeout(start, 1500);
  }
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later);
})();
