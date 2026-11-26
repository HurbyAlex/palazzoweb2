/* Palazzo d'Este – Vánoční vouchery 2026 */
(() => {
  'use strict';

  /* =====================================================================
     NASTAVENÍ OBJEDNÁVEK
     ---------------------------------------------------------------------
     ORDER_ENDPOINT: adresa služby, která přijme odeslaný formulář
     (např. Formspree "https://formspree.io/f/xxxxxx", Web3Forms nebo
     vlastní PHP skript na hostingu). Formulář se odešle metodou POST.

     Pokud necháte ORDER_ENDPOINT prázdný, otevře se zákazníkovi jeho
     e-mailový program s předvyplněnou objednávkou na ORDER_EMAIL.
     ===================================================================== */
  const ORDER_ENDPOINT = '';
  const ORDER_EMAIL = 'rezervace@palazzo-d-este.cz';
  const ORDER_PHONE = '+420 776 177 693';

  const VOUCHERS = {
    'zamecky-pobyt': { name: 'Zámecký pobyt pro dva', price: 1999 },
    'wellness-pobyt': { name: 'Zámecký wellness pobyt', price: 3499 },
    'romantika': { name: 'Romantika na zámku', price: 4999 },
    'hodnotovy': { name: 'Hodnotový voucher na částku', price: null }
  };

  const formatCZK = (n) => new Intl.NumberFormat('cs-CZ').format(n) + ' Kč';

  /* ---------- Mobilní menu ---------- */
  const header = document.querySelector('.header');
  const nav = document.getElementById('nav');
  const toggle = document.querySelector('.nav-toggle');

  const setMenu = (open) => {
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Zavřít menu' : 'Otevřít menu');
  };

  toggle.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });

  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---------- Objednávkový formulář ---------- */
  const form = document.getElementById('order-form');
  if (!form) return;

  const select = form.elements.voucher;
  const amountField = document.getElementById('amount-field');
  const amountInput = form.elements.hodnota;
  const qtyInput = form.elements.pocet;
  const totalEl = document.getElementById('order-total');
  const statusEl = document.getElementById('order-status');
  const submitBtn = form.querySelector('button[type="submit"]');

  const getOrder = () => {
    const key = select.value;
    const voucher = VOUCHERS[key];
    const isValue = key === 'hodnotovy';
    const qty = Math.min(20, Math.max(1, parseInt(qtyInput.value, 10) || 1));
    const unit = isValue ? (parseInt(amountInput.value, 10) || 0) : (voucher ? voucher.price : 0);
    return { key, voucher, isValue, qty, unit, total: unit * qty };
  };

  const update = () => {
    const order = getOrder();
    amountField.hidden = !order.isValue;
    amountInput.required = order.isValue;
    totalEl.textContent = formatCZK(order.total);
  };

  select.addEventListener('change', update);
  amountInput.addEventListener('input', update);
  qtyInput.addEventListener('input', update);

  // Tlačítka "Koupit" u voucherů předvyplní formulář
  document.querySelectorAll('[data-voucher]').forEach((el) => {
    el.addEventListener('click', () => {
      select.value = el.dataset.voucher;
      if (el.dataset.amount) amountInput.value = el.dataset.amount;
      update();
    });
  });

  const showStatus = (type, text) => {
    statusEl.className = 'form__status is-' + type;
    statusEl.textContent = text;
  };

  const buildSummary = (order) => {
    const f = form.elements;
    const lines = [
      'Dobrý den,',
      '',
      'objednávám vánoční dárkový voucher:',
      '',
      'Voucher: ' + order.voucher.name,
      'Cena za kus: ' + formatCZK(order.unit),
      'Počet kusů: ' + order.qty,
      'Celkem k úhradě: ' + formatCZK(order.total),
      '',
      'Jméno a příjmení: ' + f.jmeno.value.trim(),
      'E-mail: ' + f.email.value.trim(),
      'Telefon: ' + (f.telefon.value.trim() || '—'),
      'Jméno obdarovaného: ' + (f.obdarovany.value.trim() || '—'),
      'Věnování / poznámka: ' + (f.poznamka.value.trim() || '—'),
      '',
      'Souhlasím s obchodními podmínkami.',
      '',
      'Prosím o zaslání platebních údajů. Děkuji.'
    ];
    return lines.join('\n');
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    form.classList.add('was-validated');

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    if (form.elements.website.value) return; // ochrana proti spamu

    const order = getOrder();
    if (!order.voucher || order.total <= 0) {
      showStatus('error', 'Vyberte prosím voucher a zadejte jeho hodnotu.');
      return;
    }

    const subject = 'Objednávka vánočního voucheru – ' + order.voucher.name;
    const summary = buildSummary(order);

    if (ORDER_ENDPOINT) {
      const data = new FormData(form);
      data.delete('website');
      data.set('voucher', order.voucher.name);
      data.set('cena_za_kus', formatCZK(order.unit));
      data.set('celkem', formatCZK(order.total));
      data.set('_subject', subject);

      submitBtn.disabled = true;
      try {
        const res = await fetch(ORDER_ENDPOINT, {
          method: 'POST',
          headers: { Accept: 'application/json' },
          body: data
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        form.reset();
        form.classList.remove('was-validated');
        update();
        showStatus('success', 'Děkujeme za objednávku! Na váš e-mail vám obratem zašleme platební údaje. Po připsání platby obdržíte elektronický voucher.');
      } catch (err) {
        showStatus('error', 'Objednávku se nepodařilo odeslat. Zkuste to prosím znovu, nebo nám napište na ' + ORDER_EMAIL + ' či zavolejte na ' + ORDER_PHONE + '.');
      } finally {
        submitBtn.disabled = false;
      }
      return;
    }

    // Bez nastaveného ORDER_ENDPOINT: otevřít e-mail s předvyplněnou objednávkou
    window.location.href = 'mailto:' + ORDER_EMAIL +
      '?subject=' + encodeURIComponent(subject) +
      '&body=' + encodeURIComponent(summary);
    showStatus('success', 'Ve vašem e-mailovém programu se otevřela předvyplněná objednávka – stačí ji odeslat. Pokud se e-mail neotevřel, napište nám prosím na ' + ORDER_EMAIL + ' nebo zavolejte na ' + ORDER_PHONE + '.');
  });

  update();
})();
