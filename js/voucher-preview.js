/* ==========================================================================
   Ukázka dárkového voucheru – vyplnění podle typu voucheru,
   jména obdarovaného a věnování (hlavní stránka i pokladna)
   ========================================================================== */
(function () {
  'use strict';

  var CATALOG = window.PDE_CATALOG;
  var fmt = function (n) { return new Intl.NumberFormat('cs-CZ').format(n) + ' Kč'; };

  function render(root, opts) {
    if (!root || !CATALOG) return;
    var id = opts.id;
    var def = CATALOG.vouchers[id];
    if (!def) return;
    var isValue = id === 'hodnotovy';
    var amount = opts.amount || 2000;
    var q = function (sel) { return root.querySelector(sel); };

    q('[data-v-name]').textContent = isValue ? 'Hodnotový voucher' : def.name;
    q('[data-v-incl]').textContent = isValue
      ? 'v hodnotě ' + fmt(amount) + ' na služby zámeckého hotelu'
      : def.short;

    var seal = q('[data-v-seal]');
    seal.textContent = '';
    var small = document.createElement('small');
    small.textContent = isValue ? 'hodnota' : 'Vánoce';
    seal.appendChild(small);
    seal.appendChild(document.createTextNode(isValue ? fmt(amount) : '2026'));
    seal.classList.toggle('voucher__seal--value', isValue);

    var forEl = q('[data-v-for]');
    var msgEl = q('[data-v-msg]');
    if (opts.recipient !== undefined) forEl.textContent = opts.recipient || forEl.getAttribute('data-default');
    if (opts.message !== undefined) msgEl.textContent = opts.message || msgEl.getAttribute('data-default');
  }

  window.PDE_VOUCHER = { render: render };

  // Přepínání typu voucheru v ukázce na hlavní stránce
  document.querySelectorAll('[data-vp-group]').forEach(function (group) {
    var target = document.querySelector(group.getAttribute('data-vp-group'));
    group.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-vp]');
      if (!btn) return;
      group.querySelectorAll('[data-vp]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === btn)); });
      render(target, { id: btn.getAttribute('data-vp'), amount: 2000 });
    });
  });
})();
