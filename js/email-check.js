/* ==========================================================================
   Překlepy v e-mailu: „srznam.cz“ → „Nemysleli jste seznam.cz?“
     – pokladna, výběr termínu a oprava adresy v administraci
     – jen se ptá: adresu nikdy sama nezmění a odeslání zastaví nejvýš jednou
   ========================================================================== */
(function (root) {
  'use strict';

  // Běžné schránky, ve kterých se překlepy hledají
  var KNOWN = ['seznam.cz', 'gmail.com', 'centrum.cz', 'email.cz', 'post.cz', 'volny.cz', 'tiscali.cz', 'atlas.cz', 'icloud.com', 'yahoo.com', 'outlook.com', 'hotmail.com'];
  // Podobné, ale skutečné schránky – neptat se
  var REAL = ['email.com', 'mail.com', 'ymail.com', 'gmx.com', 'mail.ru', 'centrum.sk', 'zoznam.sk', 'atlas.sk', 'post.sk', 'outlook.cz', 'hotmail.cz', 'hotmail.co.uk', 'yahoo.co.uk', 'quick.cz', 'iol.cz'];
  // U dvou nejčastějších poznáme i dvě chyby najednou
  var TWO = { 'seznam.cz': 1, 'gmail.com': 1 };

  /* Počet překlepů mezi slovy: jiné, chybějící, přebývající nebo prohozené písmeno */
  function distance(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) { d[i] = [i]; }
    for (j = 0; j <= b.length; j++) { d[0][j] = j; }
    for (i = 1; i <= a.length; i++) {
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
    return d[a.length][b.length];
  }

  function domain(host) {
    var h = host.toLowerCase().replace(/,/g, '.').replace(/^www\./, '').replace(/^\.+|\.+$/g, '').replace(/\.{2,}/g, '.');
    if (KNOWN.indexOf(h) >= 0 || REAL.indexOf(h) >= 0) return h;
    var name = h.split('.')[0], best = '', low = 9;
    if (h === name || name === 'gmail' || name === 'seznam') {            // bez koncovky, gmail.cz, seznam.com
      for (var k = 0; k < KNOWN.length; k++) if (KNOWN[k].split('.')[0] === name) return KNOWN[k];
    }
    KNOWN.forEach(function (x) {
      var n = distance(h, x);
      if (n <= (TWO[x] ? 2 : 1) && n < low) { low = n; best = x; }
    });
    return best || h;
  }

  /* Opravená adresa, nebo '' když není co navrhnout */
  function suggest(value) {
    var v = String(value || '').replace(/\s+/g, ''), at = v.lastIndexOf('@');
    if (at < 1 || at === v.length - 1) return '';
    var fixed = v.slice(0, at) + '@' + domain(v.slice(at + 1));
    return fixed.toLowerCase() === String(value).trim().toLowerCase() ? '' : fixed;
  }

  /* Otázka pod políčkem. ok() před odesláním: false = zákazník má nejdřív zkontrolovat adresu. */
  function attach(input, active) {
    var box = document.createElement('div'), asked = '', confirmed = '', stopped = '';
    box.className = 'mail-hint';
    box.setAttribute('role', 'status');
    box.hidden = true;
    (input.closest('.field') || input.parentNode).appendChild(box);

    function button(text, cls, fn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'mail-hint__btn' + cls;
      b.textContent = text;
      b.addEventListener('click', fn);
      return b;
    }
    function hide() { box.hidden = true; box.textContent = ''; asked = ''; }
    function check() {
      var tip = active && !active() ? '' : suggest(input.value);
      if (!tip || confirmed === input.value) { hide(); return false; }
      if (asked === input.value) return true;
      asked = input.value;
      box.textContent = '';
      var p = document.createElement('p'), s = document.createElement('strong');
      s.textContent = tip;
      p.appendChild(document.createTextNode('Nemysleli jste '));
      p.appendChild(s);
      p.appendChild(document.createTextNode('?'));
      box.appendChild(p);
      box.appendChild(button('Ano, opravit', ' mail-hint__btn--yes', function () {
        input.value = tip;
        hide();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.focus();
      }));
      box.appendChild(button('Ne, adresa je správně', '', function () { confirmed = input.value; hide(); input.focus(); }));
      box.hidden = false;
      return true;
    }
    // chvilku počkat: otázka by jinak odsunula tlačítko, na které zákazník právě kliká
    function later() { setTimeout(check, 200); }
    input.addEventListener('change', later);
    input.addEventListener('blur', later);
    input.addEventListener('input', function () { if (asked && asked !== input.value) hide(); });

    return {
      ok: function () {
        if (!check() || stopped === input.value) return true;   // druhé odeslání stejné adresy = potvrzeno
        stopped = input.value;
        box.scrollIntoView({ behavior: 'smooth', block: 'center' });
        box.querySelector('button').focus({ preventScroll: true });
        return false;
      }
    };
  }

  var api = { suggest: suggest, attach: attach };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PDE_EMAIL = api;
})(typeof window !== 'undefined' ? window : this);
