/* ==========================================================================
   Pokladna – shrnutí košíku, údaje zákazníka, odeslání objednávky
   ========================================================================== */
(function () {
  'use strict';

  var ORDER_API = '/api/order';
  var ORDER_EMAIL = 'rezervace@palazzo-d-este.cz';
  var ORDER_PHONE = '+420 777 268 888';

  var Cart = window.PDE_CART;
  var fmt = Cart.format;

  var form = document.getElementById('checkout-form');
  var grid = document.querySelector('[data-checkout]');
  var empty = document.querySelector('[data-checkout-empty]');
  var done = document.querySelector('[data-checkout-done]');
  var progress = document.querySelector('[data-progress]');
  var status = document.querySelector('[data-checkout-status]');
  var submitBtn = form.querySelector('[data-submit]');
  var linesEl = document.querySelector('[data-summary-lines]');
  var companyToggle = form.querySelector('[data-company-toggle]');
  var companyFields = form.querySelector('[data-company-fields]');
  var finished = false;

  /* ---------- Shrnutí ---------- */
  function render() {
    if (finished) return;
    var items = Cart.items();
    var t = Cart.totals();
    var isEmpty = items.length === 0;
    grid.hidden = isEmpty;
    empty.hidden = !isEmpty;
    progress.hidden = isEmpty;

    linesEl.innerHTML = items.map(Cart.lineHTML).join('');
    document.querySelector('[data-summary-subtotal]').textContent = fmt(t.regular);
    document.querySelector('[data-summary-saving]').textContent = '−' + fmt(t.saving);
    document.querySelector('[data-summary-saving-row]').hidden = t.saving <= 0;
    document.querySelector('[data-summary-total]').textContent = fmt(t.total);
    document.querySelector('[data-checkout-total]').textContent = fmt(t.total);
  }
  Cart.bindLineControls(linesEl);
  Cart.subscribe(render);
  render();
  if (Cart.count() && window.PDE_TRACK) window.PDE_TRACK.event('checkout');
  function metaContents() {
    return Cart.items().map(function (i) { return { id: i.id, quantity: i.qty, item_price: i.unit }; });
  }
  if (Cart.count() && window.PDE_META) {
    window.PDE_META.track('InitiateCheckout', {
      content_type: 'product', currency: 'CZK', value: Cart.totals().total, num_items: Cart.count(),
      content_ids: Cart.items().map(function (i) { return i.id; }), contents: metaContents()
    });
  }

  /* ---------- Náhled voucheru (jméno obdarovaného a věnování) ---------- */
  var giftVoucher = document.querySelector('[data-gift-voucher]');
  var giftTabs = document.querySelector('[data-gift-tabs]');
  var giftKey = null;

  function giftText() {
    var name = form.elements.recipientName.value.trim();
    var dedication = form.elements.dedication.value.trim();
    var parts = [];
    if (name) parts.push('Obdarovaný: ' + name);
    if (dedication) parts.push('Věnování: ' + dedication);
    return parts.join('\n');
  }

  function renderGift() {
    if (!giftVoucher || !window.PDE_VOUCHER) return;
    var lines = Cart.lines();
    if (!lines.length) return;
    var line = lines.find(function (l) { return l.key === giftKey; }) || lines[0];
    giftKey = line.key;

    giftTabs.hidden = lines.length < 2;
    if (lines.length > 1) {
      giftTabs.innerHTML = '';
      Cart.items().forEach(function (item) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'vp-tab';
        b.textContent = item.name;
        b.setAttribute('aria-pressed', String(item.key === giftKey));
        b.addEventListener('click', function () { giftKey = item.key; renderGift(); });
        giftTabs.appendChild(b);
      });
    }
    window.PDE_VOUCHER.render(giftVoucher, {
      id: line.id,
      amount: line.amount,
      recipient: form.elements.recipientName.value.trim(),
      message: form.elements.dedication.value.trim()
    });
  }
  form.querySelectorAll('[data-gift-input]').forEach(function (el) { el.addEventListener('input', renderGift); });
  Cart.subscribe(renderGift);
  renderGift();

  /* ---------- Firma ---------- */
  var companyRequired = ['companyName', 'ico'];
  function syncCompany() {
    var on = companyToggle.checked;
    companyFields.hidden = !on;
    companyRequired.forEach(function (n) { form.elements[n].required = on; });
  }
  companyToggle.addEventListener('change', syncCompany);
  syncCompany();

  /* ---------- Odeslání ---------- */
  function showStatus(type, html) {
    status.className = 'form__status is-' + type;
    status.innerHTML = html;
  }

  function payload() {
    var f = form.elements;
    var data = {
      items: Cart.lines().map(function (l) { return { id: l.id, qty: l.qty, amount: l.amount }; }),
      customer: { name: f.name.value.trim(), email: f.email.value.trim(), phone: f.phone.value.trim() },
      company: null,
      recipients: giftText(),
      recipientName: f.recipientName.value.trim(),
      dedication: f.dedication.value.trim(),
      note: f.note.value.trim(),
      payment: 'prevod',
      consent: f.consent.checked,
      marketing: !!(f.marketing && f.marketing.checked),
      website: f.website.value
    };
    var source = window.PDE_TRACK ? window.PDE_TRACK.source() : null;
    if (window.PDE_META && window.PDE_META.consent()) {
      var ids = window.PDE_META.ids();
      data.meta = { consent: true, fbp: ids.fbp, fbc: ids.fbc, url: location.href.split('#')[0] };
    }
    if (source) { data.src = source.src; data.camp = source.camp; }
    if (companyToggle.checked) {
      data.company = {
        name: f.companyName.value.trim(), ico: f.ico.value.trim(), dic: f.dic.value.trim(),
        street: f.street.value.trim(), city: f.city.value.trim(), zip: f.zip.value.trim()
      };
    }
    return data;
  }

  function mailtoFallback(data) {
    var lines = ['Dobrý den,', '', 'objednávám vánoční vouchery:', ''];
    Cart.items().forEach(function (i) { lines.push('- ' + i.name + ' – ' + i.qty + ' ks – ' + fmt(i.total)); });
    lines.push('', 'Celkem: ' + fmt(Cart.totals().total), '',
      'Jméno: ' + data.customer.name, 'E-mail: ' + data.customer.email, 'Telefon: ' + (data.customer.phone || '—'));
    if (data.company) lines.push('Firma: ' + data.company.name + ', IČO ' + data.company.ico);
    if (data.recipients) lines.push('Obdarovaní / věnování: ' + data.recipients);
    if (data.note) lines.push('Poznámka: ' + data.note);
    lines.push('', 'Prosím o zaslání platebních údajů. Děkuji.');
    return 'mailto:' + ORDER_EMAIL + '?subject=' + encodeURIComponent('Objednávka vánočních voucherů') +
      '&body=' + encodeURIComponent(lines.join('\n'));
  }

  // Anonymní měření pokladny: začal vyplňovat / zkusil odeslat s chybou (jen počty, nic z formuláře)
  var sent = {};
  function trackOnce(name) {
    if (sent[name] || !window.PDE_TRACK) return;
    sent[name] = true;
    window.PDE_TRACK.event(name);
  }
  form.addEventListener('focusin', function (e) {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) trackOnce('cform');
  });

  var mailHint = window.PDE_EMAIL ? window.PDE_EMAIL.attach(form.elements.email) : null;   // překlep v adrese

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    form.classList.add('was-validated');
    if (!form.checkValidity()) {
      trackOnce('cfail');
      form.reportValidity();
      var firstInvalid = form.querySelector(':invalid');
      if (firstInvalid) firstInvalid.focus();
      return;
    }
    if (!Cart.count()) { render(); return; }
    if (mailHint && !mailHint.ok()) return;

    var data = payload();
    submitBtn.disabled = true;
    submitBtn.textContent = 'Odesílám objednávku…';
    status.className = 'form__status';
    status.textContent = '';

    fetch(ORDER_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(data)
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) {
          if (!res.ok || !json.ok) {
            var err = new Error(json.error || 'HTTP ' + res.status);
            err.userMessage = json.error;
            throw err;
          }
          return json;
        });
      })
      .then(function (result) { showDone(result, data); })
      .catch(function (err) {
        var msg = err.userMessage
          ? err.userMessage
          : 'Objednávku se nepodařilo odeslat. Zkuste to prosím znovu za chvíli.';
        showStatus('error', escapeHtml(msg) +
          '<br>Případně nám objednávku <a href="' + mailtoFallback(data) + '">pošlete e-mailem</a> nebo zavolejte na ' + ORDER_PHONE + '.');
      })
      .finally(function () {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Objednat a zaplatit';
      });
  });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- Dodatečný souhlas po objednávce (jen jednou, lze odmítnout) ---------- */
  var ASK_KEY = 'pde_ask_purchase';
  function askLateConsent(result, metaParams) {
    var box = done.querySelector('[data-late-consent]');
    if (!box || !result.consentToken || !window.PDE_CONSENT) return;
    try { if (localStorage.getItem(ASK_KEY)) return; } catch (e) { return; }
    var remember = function (v) { try { localStorage.setItem(ASK_KEY, JSON.stringify({ v: v, ts: Date.now() })); } catch (e) { /* nevadí */ } };
    box.hidden = false;
    box.querySelector('[data-late-yes]').addEventListener('click', function () {
      remember('yes');
      window.PDE_CONSENT.set(true); // načte pixel
      window.PDE_META.track('AddPaymentInfo', metaParams, 'order-' + result.orderNumber, { pixelOnly: true });
      var ids = window.PDE_META.ids();
      try {
        fetch('/api/order-consent', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, credentials: 'same-origin',
          body: JSON.stringify({ order: result.orderNumber, token: result.consentToken, fbp: ids.fbp, fbc: ids.fbc, url: location.href.split('#')[0] })
        });
      } catch (e) { /* nevadí */ }
      box.innerHTML = '<p class="late-consent__thanks">Děkujeme, moc nám tím pomůžete!</p>';
    });
    box.querySelector('[data-late-no]').addEventListener('click', function () {
      remember('no');
      box.hidden = true;
    });
  }

  /* ---------- Potvrzení ---------- */
  function showDone(result, data) {
    finished = true;
    var p = result.payment || {};
    var q = function (sel) { return done.querySelector(sel); };

    q('[data-done-number]').textContent = result.orderNumber;
    q('[data-done-email]').textContent = result.customerEmailSent
      ? 'Potvrzení s QR kódem pro platbu jsme poslali na ' + data.customer.email + '.'
      : 'Potvrzení objednávky vám pošleme na ' + data.customer.email + '.';

    if (p.account || p.iban) {
      q('[data-done-recipient]').textContent = p.recipient || '';
      q('[data-done-account]').textContent = p.account || p.iban;
      q('[data-done-vs]').textContent = p.vs;
      q('[data-done-amount]').textContent = fmt(p.amount);
      q('[data-done-iban]').textContent = p.iban || '';
      q('[data-done-iban-row]').hidden = !p.iban;
    } else {
      q('[data-done-bank]').hidden = true;
      q('[data-done-nobank]').hidden = false;
      q('[data-done-amount2]').textContent = fmt(result.total);
    }

    if (p.qrUrl) {
      var img = q('[data-done-qr]');
      img.onload = function () {
        q('[data-done-qr-wrap]').hidden = false;
        q('[data-done-qr-hint]').hidden = false;
      };
      img.src = p.qrUrl;
    }

    if (window.PDE_META && result.orderNumber && result.orderNumber !== '0') {
      // Objednávka = AddPaymentInfo (stejné event_id posílá server → deduplikace).
      // Purchase pošle server až po spárování platby.
      var metaParams = {
        content_type: 'product', currency: 'CZK', value: result.total, num_items: Cart.count(),
        content_ids: Cart.items().map(function (i) { return i.id; }), contents: metaContents(),
        order_id: result.orderNumber
      };
      if (window.PDE_META.consent()) {
        window.PDE_META.track('AddPaymentInfo', metaParams, 'order-' + result.orderNumber, { pixelOnly: true });
      } else {
        askLateConsent(result, metaParams);
      }
    }
    Cart.clear();
    grid.hidden = true;
    empty.hidden = true;
    progress.hidden = false;
    progress.querySelectorAll('li').forEach(function (li, idx) {
      li.className = idx < 2 ? 'is-done' : 'is-current';
    });
    done.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    done.focus({ preventScroll: true });
  }
})();
