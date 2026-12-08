/* ==========================================================================
   Košík – ukládá se v prohlížeči (localStorage), sdílený pro všechny stránky
   ========================================================================== */
(function () {
  'use strict';

  var CATALOG = window.PDE_CATALOG;
  var STORAGE_KEY = 'pde_cart_v1';
  var listeners = [];
  var memoryCart = [];

  var formatCZK = function (n) {
    return new Intl.NumberFormat('cs-CZ').format(Math.round(n)) + ' Kč';
  };

  /* ---------- Úložiště ---------- */
  function load() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      var data = raw ? JSON.parse(raw) : [];
      return Array.isArray(data) ? data.filter(isValidLine) : [];
    } catch (e) {
      return memoryCart.slice();
    }
  }

  function save(lines) {
    memoryCart = lines.slice();
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lines)); } catch (e) { /* soukromý režim apod. */ }
    listeners.forEach(function (fn) { fn(lines); });
  }

  /* ---------- Validace a ceny ---------- */
  function validAmount(amount) {
    var v = CATALOG.vouchers.hodnotovy;
    return Number.isInteger(amount) && amount >= v.minAmount && amount <= v.maxAmount && amount % v.step === 0;
  }

  function isValidLine(line) {
    if (!line || !CATALOG.vouchers[line.id]) return false;
    if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > CATALOG.maxQtyPerItem) return false;
    if (line.id === 'hodnotovy') return validAmount(line.amount);
    return true;
  }

  function lineKey(id, amount) { return id === 'hodnotovy' ? id + '-' + amount : id; }

  function lineInfo(line) {
    var v = CATALOG.vouchers[line.id];
    var unit = line.id === 'hodnotovy' ? line.amount : v.price;
    var regular = v.regular || unit;
    return {
      key: line.key,
      id: line.id,
      qty: line.qty,
      amount: line.amount,
      name: line.id === 'hodnotovy' ? v.name + ' ' + formatCZK(line.amount) : v.name,
      short: v.short,
      unit: unit,
      regular: regular,
      total: unit * line.qty,
      saving: (regular - unit) * line.qty
    };
  }

  /* ---------- Veřejné API košíku ---------- */
  var Cart = {
    format: formatCZK,
    validAmount: validAmount,
    lines: function () { return load(); },
    items: function () { return load().map(lineInfo); },
    count: function () { return load().reduce(function (s, l) { return s + l.qty; }, 0); },
    totals: function () {
      return Cart.items().reduce(function (t, i) {
        t.total += i.total; t.saving += i.saving; t.regular += i.regular * i.qty; t.count += i.qty;
        return t;
      }, { total: 0, saving: 0, regular: 0, count: 0 });
    },
    add: function (id, amount, qty) {
      qty = qty || 1;
      var lines = load();
      var key = lineKey(id, amount);
      var existing = lines.find(function (l) { return l.key === key; });
      if (existing) {
        existing.qty = Math.min(CATALOG.maxQtyPerItem, existing.qty + qty);
      } else {
        if (lines.length >= CATALOG.maxLines) return false;
        var line = { key: key, id: id, qty: qty };
        if (id === 'hodnotovy') line.amount = amount;
        if (!isValidLine(line)) return false;
        lines.push(line);
      }
      save(lines);
      return true;
    },
    setQty: function (key, qty) {
      var lines = load();
      var line = lines.find(function (l) { return l.key === key; });
      if (!line) return;
      if (qty < 1) { lines = lines.filter(function (l) { return l.key !== key; }); }
      else { line.qty = Math.min(CATALOG.maxQtyPerItem, qty); }
      save(lines);
    },
    remove: function (key) { Cart.setQty(key, 0); },
    clear: function () { save([]); },
    subscribe: function (fn) { listeners.push(fn); }
  };
  window.PDE_CART = Cart;

  // Synchronizace mezi záložkami
  window.addEventListener('storage', function (e) {
    if (e.key === STORAGE_KEY) listeners.forEach(function (fn) { fn(load()); });
  });

  /* ======================================================================
     UI: počítadlo v hlavičce, výsuvný košík, tlačítka "Do košíku"
     ====================================================================== */
  var drawer = document.getElementById('cart-drawer');
  var overlay = document.getElementById('cart-overlay');
  var lastFocus = null;

  function renderBadges() {
    var count = Cart.count();
    var totals = Cart.totals();
    document.querySelectorAll('[data-cart-count]').forEach(function (el) {
      el.textContent = count;
      el.hidden = count === 0;
    });
    document.querySelectorAll('[data-cart-total]').forEach(function (el) {
      el.textContent = formatCZK(totals.total);
    });
    document.querySelectorAll('.cart-fab').forEach(function (el) {
      el.classList.toggle('is-visible', count > 0);
    });
  }

  function lineHTML(i) {
    var savings = i.saving > 0
      ? '<span class="cart-line__old">' + formatCZK(i.regular * i.qty) + '</span>'
      : '';
    return '' +
      '<li class="cart-line" data-key="' + i.key + '">' +
        '<div class="cart-line__info">' +
          '<p class="cart-line__name">' + i.name + '</p>' +
          '<p class="cart-line__meta">' + formatCZK(i.unit) + ' / ks</p>' +
        '</div>' +
        '<div class="cart-line__controls">' +
          '<div class="qty" role="group" aria-label="Počet kusů">' +
            '<button type="button" class="qty__btn" data-qty="-1" aria-label="Ubrat kus">−</button>' +
            '<span class="qty__val" aria-live="polite">' + i.qty + '</span>' +
            '<button type="button" class="qty__btn" data-qty="1" aria-label="Přidat kus"' + (i.qty >= CATALOG.maxQtyPerItem ? ' disabled' : '') + '>+</button>' +
          '</div>' +
          '<div class="cart-line__price">' + savings + '<strong>' + formatCZK(i.total) + '</strong></div>' +
        '</div>' +
        '<button type="button" class="cart-line__remove" data-remove aria-label="Odebrat ' + i.name + ' z košíku">Odebrat</button>' +
      '</li>';
  }

  function renderDrawer() {
    if (!drawer) return;
    var items = Cart.items();
    var totals = Cart.totals();
    var list = drawer.querySelector('[data-cart-lines]');
    var empty = drawer.querySelector('[data-cart-empty]');
    var footer = drawer.querySelector('[data-cart-footer]');
    list.innerHTML = items.map(lineHTML).join('');
    empty.hidden = items.length > 0;
    footer.hidden = items.length === 0;
    drawer.querySelector('[data-cart-subtotal]').textContent = formatCZK(totals.total);
    var saveEl = drawer.querySelector('[data-cart-saving]');
    saveEl.textContent = totals.saving > 0 ? 'Ušetříte ' + formatCZK(totals.saving) : '';
    saveEl.hidden = totals.saving <= 0;
  }

  function bindLineControls(container) {
    container.addEventListener('click', function (e) {
      var lineEl = e.target.closest('[data-key]');
      if (!lineEl) return;
      var key = lineEl.getAttribute('data-key');
      var qtyBtn = e.target.closest('[data-qty]');
      if (qtyBtn) {
        var line = Cart.lines().find(function (l) { return l.key === key; });
        if (line) Cart.setQty(key, line.qty + parseInt(qtyBtn.getAttribute('data-qty'), 10));
      } else if (e.target.closest('[data-remove]')) {
        Cart.remove(key);
      }
    });
  }
  Cart.bindLineControls = bindLineControls;
  Cart.lineHTML = lineHTML;

  function openDrawer() {
    if (!drawer) { window.location.href = 'pokladna.html'; return; }
    lastFocus = document.activeElement;
    renderDrawer();
    drawer.hidden = false;
    overlay.hidden = false;
    document.body.classList.add('no-scroll');
    requestAnimationFrame(function () {
      drawer.classList.add('is-open');
      overlay.classList.add('is-open');
      var close = drawer.querySelector('[data-cart-close]');
      if (close) close.focus();
    });
  }

  function closeDrawer() {
    if (!drawer || drawer.hidden) return;
    drawer.classList.remove('is-open');
    overlay.classList.remove('is-open');
    document.body.classList.remove('no-scroll');
    setTimeout(function () { drawer.hidden = true; overlay.hidden = true; }, 300);
    if (lastFocus) lastFocus.focus();
  }

  document.querySelectorAll('[data-cart-open]').forEach(function (btn) {
    btn.addEventListener('click', function (e) { e.preventDefault(); openDrawer(); });
  });

  if (drawer) {
    bindLineControls(drawer.querySelector('[data-cart-lines]'));
    drawer.querySelectorAll('[data-cart-close]').forEach(function (b) { b.addEventListener('click', closeDrawer); });
    overlay.addEventListener('click', closeDrawer);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });
  }

  /* ---------- Hodnotový voucher: výběr částky ---------- */
  var amountInput = document.getElementById('value-amount');
  var amountError = document.getElementById('value-error');
  var chips = document.querySelectorAll('[data-amount-chip]');

  function setActiveChip(value) {
    chips.forEach(function (c) {
      var on = parseInt(c.getAttribute('data-amount-chip'), 10) === value;
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-pressed', String(on));
    });
  }

  chips.forEach(function (chip) {
    chip.addEventListener('click', function () {
      var value = parseInt(chip.getAttribute('data-amount-chip'), 10);
      if (amountInput) amountInput.value = value;
      setActiveChip(value);
      if (amountError) amountError.textContent = '';
    });
  });
  if (amountInput) {
    amountInput.addEventListener('input', function () {
      setActiveChip(parseInt(amountInput.value, 10));
      if (amountError) amountError.textContent = '';
    });
  }

  /* ---------- Tlačítka "Do košíku" ---------- */
  document.querySelectorAll('[data-add]').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      var id = btn.getAttribute('data-add');
      var amount;
      if (id === 'hodnotovy') {
        amount = parseInt(amountInput && amountInput.value, 10);
        var v = CATALOG.vouchers.hodnotovy;
        if (!validAmount(amount)) {
          if (amountError) {
            amountError.textContent = 'Zadejte částku od ' + formatCZK(v.minAmount) + ' do ' + formatCZK(v.maxAmount) + ' (po ' + v.step + ' Kč).';
          }
          if (amountInput) amountInput.focus();
          return;
        }
      }
      if (Cart.add(id, amount, 1)) {
        if (window.PDE_TRACK) window.PDE_TRACK.event('add');
        if (window.PDE_META) {
          var unit = id === 'hodnotovy' ? amount : CATALOG.vouchers[id].price;
          window.PDE_META.track('AddToCart', {
            content_type: 'product', content_ids: [id], currency: 'CZK', value: unit,
            content_name: CATALOG.vouchers[id].name,
            contents: [{ id: id, quantity: 1, item_price: unit }]
          });
        }
        btn.classList.add('is-added');
        setTimeout(function () { btn.classList.remove('is-added'); }, 1200);
        openDrawer();
      }
    });
  });

  Cart.subscribe(function () { renderBadges(); renderDrawer(); });
  renderBadges();
})();
