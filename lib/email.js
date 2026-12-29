/* ==========================================================================
   E-maily přes Resend (resend.com)
     RESEND_API_KEY      klíč Resendu
     ORDER_FROM_EMAIL    odesílatel, např. "Palazzo d'Este <objednavky@palazzo-d-este.cz>"
     ORDER_NOTIFY_EMAIL  kam chodí upozornění pro hotel (výchozí rezervace@palazzo-d-este.cz)
   ========================================================================== */
'use strict';

const { escapeHtml, formatCZK } = require('./http');
const CATALOG = require('../js/catalog.js');
const STAY = require('../js/stay-rules.js');

const HOTEL = {
  name: "Palazzo d'Este",
  email: 'rezervace@palazzo-d-este.cz',
  phone: '+420 777 268 888'
};

const PAYMENT_NOTE = 'Abychom vám mohli nabídnout naše pobytové balíčky za mimořádně výhodné ceny, přijímáme platby výhradně bankovním převodem. Díky tomu minimalizujeme transakční poplatky a úsporu promítáme přímo do ceny vašeho pobytu. Děkujeme za pochopení a těšíme se na vaši návštěvu.';

const isConfigured = () => Boolean(process.env.RESEND_API_KEY);
const notifyAddress = () => process.env.ORDER_NOTIFY_EMAIL || HOTEL.email;

async function sendEmail({ to, subject, html, replyTo, attachments, idempotencyKey }) {
  if (!isConfigured()) throw new Error('E-mail není nastavený (chybí RESEND_API_KEY)');
  const res = await fetch((process.env.RESEND_API_BASE || 'https://api.resend.com').replace(/\/$/, '') + '/emails', {
    method: 'POST',
    headers: Object.assign({ Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' }, idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    body: JSON.stringify({
      from: process.env.ORDER_FROM_EMAIL || "Palazzo d'Este <onboarding@resend.dev>",
      to: Array.isArray(to) ? to : [to],
      subject,
      html,
      reply_to: replyTo,
      attachments: attachments && attachments.length ? attachments : undefined
    })
  });
  if (!res.ok) throw new Error('Resend HTTP ' + res.status + ': ' + (await res.text()).slice(0, 300));
  return res.json().catch(() => ({}));
}

/* ---------- Šablony ---------- */
function layout(title, inner) {
  return `<!doctype html><html lang="cs"><body style="margin:0;background:#f8f4ec;font-family:Arial,Helvetica,sans-serif;color:#2c2521">
  <div style="max-width:620px;margin:0 auto;padding:24px">
    <div style="background:#fff;border-radius:20px;padding:32px;border:1px solid #e8e1d7">
      <p style="margin:0 0 4px;font-size:12px;letter-spacing:3px;text-transform:uppercase;color:#9e7c1f">Palazzo d'Este</p>
      <h1 style="margin:0 0 20px;font-family:Georgia,serif;font-weight:normal;font-size:26px">${title}</h1>
      ${inner}
    </div>
    <p style="font-size:12px;color:#7e7167;text-align:center;margin-top:16px">Palazzo d'Este · Zámecký hotel &amp; Wellness · Chlum u Třeboně 1, 378 04 Chlum u Třeboně · ${HOTEL.phone} · ${HOTEL.email}<br>Prodávající: Palazzo d'Este Group s.r.o., IČO 23966386, Chlum u Třeboně č. p. 1, 378 04</p>
  </div></body></html>`;
}

function itemsTable(items) {
  const rows = items.map((i) => `
    <tr>
      <td style="padding:8px 0;border-bottom:1px solid #e8e1d7">${escapeHtml(i.name)}</td>
      <td style="padding:8px 0;border-bottom:1px solid #e8e1d7;text-align:center">${i.qty}&times;</td>
      <td style="padding:8px 0;border-bottom:1px solid #e8e1d7;text-align:right">${formatCZK(i.total)}</td>
    </tr>`).join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:15px">${rows}</table>`;
}

function paymentHtml(p) {
  if (!p || !p.spayd) return '<p>QR kód pro platbu vám obratem zašleme v samostatném e-mailu.</p>';
  return `
    <p>Naskenujte QR kód v aplikaci svojí banky – údaje se vyplní samy. QR kód najdete také v příloze tohoto e-mailu.</p>
    ${p.qrUrlAbsolute ? `<p style="text-align:center;margin:16px 0"><img src="${escapeHtml(p.qrUrlAbsolute)}" width="220" height="220" alt="QR platba" style="display:inline-block;border:1px solid #e8e1d7;border-radius:12px"></p>` : ''}
    <table style="font-size:15px;border-collapse:collapse">
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Příjemce</td><td><strong>${escapeHtml(p.recipient)}</strong></td></tr>
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Číslo účtu</td><td><strong>${escapeHtml(p.account || p.iban)}</strong></td></tr>
      ${p.iban ? `<tr><td style="padding:3px 16px 3px 0;color:#7e7167">IBAN</td><td>${escapeHtml(p.iban)}</td></tr>` : ''}
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Variabilní symbol</td><td><strong>${escapeHtml(p.vs)}</strong></td></tr>
      <tr><td style="padding:3px 16px 3px 0;color:#7e7167">Částka</td><td><strong>${formatCZK(p.amount)}</strong></td></tr>
    </table>`;
}

function customerOrderEmail(o) {
  return layout(`Děkujeme za objednávku č. ${escapeHtml(o.number)}`, `
    <p>Dobrý den, ${escapeHtml(o.customer.name)},</p>
    <p>děkujeme za objednávku vánočních voucherů do zámeckého hotelu Palazzo d'Este.</p>
    ${itemsTable(o.items)}
    <p style="font-size:18px;text-align:right;margin:12px 0 24px">Celkem k úhradě: <strong>${formatCZK(o.total)}</strong></p>
    <h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:0 0 8px">Platba QR kódem</h2>
    ${paymentHtml(o.paymentInfo)}
    <p style="margin:18px 0 0;padding:12px 16px;background:#f8f4ec;border-radius:12px;font-size:14px;color:#5c4417"><strong>Informace k platbě:</strong> ${PAYMENT_NOTE}</p>
    <h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:24px 0 8px">Co bude následovat</h2>
    <p>Po připsání platby vám na tento e-mail automaticky pošleme elektronické vouchery s unikátním kódem.
    Vouchery lze využít od 1. 7. 2027 do 31. 12. 2028 (mimo státní svátky a Vánoce).
    Termín pobytu si s kódem voucheru vyberete online na <a href="https://www.palazzo-d-este.cz/uplatneni-voucheru" style="color:#14392c">www.palazzo-d-este.cz/uplatneni-voucheru</a> podle dostupnosti hotelu.</p>
    <p>Platbu lze stornovat do 31. 12. 2027 – stačí nám napsat na ${HOTEL.email} nebo zavolat na ${HOTEL.phone}.</p>
    <p>S pozdravem<br>tým Palazzo d'Este</p>`);
}

/* Připomínka platby – údaje k platbě znovu (u částečné platby jen zbývající částka) */
function customerReminderEmail(o, payment, due) {
  const partial = due < o.total;
  return layout(`Připomínka platby objednávky č. ${escapeHtml(o.number)}`, `
    <p>Dobrý den, ${escapeHtml(o.customer.name)},</p>
    <p>děkujeme za vaši objednávku vánočních voucherů do zámeckého hotelu Palazzo d'Este.
    ${partial ? 'Zatím jsme obdrželi jen část platby, proto vám posíláme údaje k doplacení zbývající částky.' : 'Platbu jsme od vás zatím neobdrželi, proto vám pro jistotu posíláme platební údaje znovu.'}</p>
    ${itemsTable(o.items)}
    <p style="font-size:18px;text-align:right;margin:12px 0 24px">${partial ? 'Zbývá doplatit' : 'Celkem k úhradě'}: <strong>${formatCZK(due)}</strong></p>
    <h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:0 0 8px">Platba QR kódem</h2>
    ${paymentHtml(payment)}
    <p>Hned po připsání platby vám na tento e-mail automaticky pošleme elektronické vouchery.</p>
    <p style="margin:18px 0 0;padding:12px 16px;background:#f8f4ec;border-radius:12px;font-size:14px;color:#5c4417">Pokud jste už zaplatili, tento e-mail prosím ignorujte – platba se může připisovat až 1–2 pracovní dny.
    Kdybyste si to rozmysleli nebo potřebovali poradit, stačí odpovědět na tento e-mail nebo zavolat na ${HOTEL.phone}.</p>
    <p style="margin-top:18px">S pozdravem<br>tým Palazzo d'Este</p>`);
}

function customerBlock(o) {
  const c = o.customer;
  const f = o.company;
  return `<p><strong>Zákazník:</strong> ${escapeHtml(c.name)}<br>
      E-mail: <a href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a><br>
      Telefon: ${escapeHtml(c.phone || '—')}</p>
    ${f ? `<p><strong>Firma:</strong> ${escapeHtml(f.name)}<br>IČO: ${escapeHtml(f.ico)}${f.dic ? ` · DIČ: ${escapeHtml(f.dic)}` : ''}<br>
      ${escapeHtml([f.street, [f.zip, f.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || '—')}</p>` : ''}`;
}

function hotelOrderEmail(o, opts = {}) {
  const warn = opts.unsaved ? `
    <div style="background:#fbe9e9;border:1px solid #e3a5a5;border-radius:12px;padding:16px 18px;margin:0 0 22px;color:#5c1f1f">
      <p style="margin:0 0 8px;font-size:16px"><strong>Objednávka se neuložila do administrace – databáze byla nedostupná.</strong></p>
      <p style="margin:0 0 12px">Zákazník dostal QR platbu normálně. Až bude databáze zase v pořádku, klikněte na tlačítko níže:
      objednávka se doplní do administrace se stejným VS a platba se spáruje a vouchery odejdou automaticky.</p>
      ${opts.restoreUrl ? `<p style="margin:0"><a href="${escapeHtml(opts.restoreUrl)}" style="display:inline-block;background:#3d5a3a;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px">Doplnit objednávku do administrace</a></p>` : ''}
      <p style="margin:10px 0 0;font-size:12px">V příloze je i celá objednávka jako soubor JSON (záloha).</p>
    </div>` : '';
  return layout(`Nová objednávka č. ${escapeHtml(o.number)} – ${formatCZK(o.total)}`, `${warn}
    ${itemsTable(o.items)}
    <p style="font-size:18px;text-align:right;margin:12px 0 24px">Celkem: <strong>${formatCZK(o.total)}</strong> (VS ${escapeHtml(o.number)})</p>
    ${customerBlock(o)}
    <p><strong>Obdarovaní / věnování:</strong><br>${escapeHtml(o.recipients || '—').replace(/\n/g, '<br>')}</p>
    <p><strong>Poznámka:</strong><br>${escapeHtml(o.note || '—').replace(/\n/g, '<br>')}</p>
    <p style="color:#7e7167;font-size:13px">Platba: QR kód · čeká na připsání · Přijato ${escapeHtml(o.createdAt)}</p>`);
}

/* Voucher do e-mailu – tabulkové rozložení kvůli e-mailovým klientům */
const SERIF = "Georgia,'Times New Roman',serif";

function voucherCard(v, o) {
  const recipient = (v.recipientName != null ? v.recipientName : o.recipientName) || '';
  const dedication = (v.dedication != null ? v.dedication : o.dedication) || '';
  const isValue = v.id === 'hodnotovy';
  const title = isValue ? 'Hodnotový voucher' : String(v.name || '').replace(/\s+–\s+1 noc$/, '');
  const sub = isValue ? 'v hodnotě ' + formatCZK(v.value) : 'pobyt pro 2 osoby · 1 noc';
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin:0 0 20px;background:#0c2219;border-radius:18px">
    <tr><td style="padding:10px">
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;background:#fbf4e3;border-radius:12px;border:1px solid #c9a45c">
        <tr>
          <td style="width:22px;background:#1f4f3d;border-radius:11px 0 0 11px;background-image:linear-gradient(90deg,#0a2218,#2e6a53,#0a2218)">&nbsp;</td>
          <td style="padding:22px 24px 20px">
            <p style="margin:0;font-family:${SERIF};font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#8a6a2c">Palazzo d'Este · Zámecký hotel &amp; Wellness</p>
            <p style="margin:12px 0 0;font-family:${SERIF};font-size:27px;line-height:1.1;letter-spacing:2px;text-transform:uppercase;color:#4d3912">Dárkový voucher</p>
            <p style="margin:6px 0 0;font-family:${SERIF};font-style:italic;font-size:21px;color:#173d2e">${escapeHtml(title)}</p>
            <p style="margin:4px 0 0;font-family:${SERIF};font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#8a6a2c">${escapeHtml(sub)}</p>
            ${recipient ? `<p style="margin:16px 0 0;font-family:${SERIF};font-size:13px;color:#8a6a2c">PRO &nbsp;<em style="font-size:20px;color:#33260c">${escapeHtml(recipient)}</em></p>` : ''}
            ${dedication ? `<p style="margin:6px 0 0;font-family:${SERIF};font-style:italic;font-size:15px;color:#5c4417">${escapeHtml(dedication)}</p>` : ''}
            <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin-top:16px;border-top:1px solid #d8c393">
              <tr>
                <td style="padding-top:12px;font-family:${SERIF};font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#8a6a2c;vertical-align:top">Kód voucheru<br>
                  <span style="display:inline-block;margin-top:4px;padding:4px 10px;border:1px dashed #c9a45c;border-radius:6px;font-family:'Courier New',monospace;font-size:19px;font-weight:bold;letter-spacing:2px;color:#33260c">${escapeHtml(v.code)}</span></td>
                <td style="padding-top:12px;font-family:${SERIF};font-size:10px;letter-spacing:2px;text-transform:uppercase;color:#8a6a2c;text-align:right;vertical-align:top">Platnost<br>
                  <strong style="display:inline-block;margin-top:6px;font-size:14px;letter-spacing:0;color:#33260c">1. 7. 2027 – 31. 12. 2028</strong></td>
              </tr>
            </table>
            ${v.pdfUrl ? `<p style="margin:16px 0 0"><a href="${escapeHtml(v.pdfUrl)}" style="display:inline-block;padding:10px 20px;border-radius:999px;background:#c9a45c;color:#1b2a22;font-family:${SERIF};font-size:15px;text-decoration:none">Stáhnout voucher (PDF)</a></p>` : ''}
          </td>
        </tr>
      </table>
    </td></tr>
  </table>`;
}

function customerVouchersEmail(o) {
  const n = (o.vouchers || []).length;
  return layout(n > 1 ? 'Vaše dárkové vouchery' : 'Váš dárkový voucher', `
    <p>Dobrý den, ${escapeHtml(o.customer.name)},</p>
    <p>děkujeme, platbu za objednávku č. ${escapeHtml(o.number)} jsme přijali. ${n > 1 ? 'Vouchery' : 'Voucher'} najdete níže a v příloze jako PDF připravené k tisku – můžete ${n > 1 ? 'je' : 'ho'} vytisknout, vložit do vánočního přání nebo přeposlat obdarovanému.</p>
    ${(o.vouchers || []).map((v) => voucherCard(v, o)).join('')}
    <h2 style="font-family:${SERIF};font-weight:normal;font-size:20px;margin:8px 0 8px">Jak voucher uplatnit</h2>
    <p>Termín si můžete vybrat už teď: na našem webu zadáte kód voucheru, zvolíte volný den a necháte kontakt. Pobyty jsou od 1. 7. 2027 do 31. 12. 2028 mimo státní svátky a Vánoce. Potvrzení vám přijde e-mailem.</p>
    <p style="margin:16px 0"><a href="https://www.palazzo-d-este.cz/uplatneni-voucheru.html${n === 1 ? '#kod=' + encodeURIComponent(o.vouchers[0].code) : ''}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#14392c;color:#f6ecd8;font-family:${SERIF};font-size:16px;text-decoration:none">Vybrat termín pobytu</a></p>
    <p>Raději osobně? Zavolejte na ${HOTEL.phone} nebo napište na rezervace@palazzo-d-este.cz a sdělte nám kód voucheru a požadovaný termín.</p>
    <p>Těšíme se na vás na zámku!<br>tým Palazzo d'Este</p>`);
}

function hotelPaidEmail(o) {
  return layout(`Zaplaceno: objednávka č. ${escapeHtml(o.number)} – ${formatCZK(o.total)}`, `
    <p>Platba byla spárována ${o.paidManually ? 'ručně v administraci' : 'automaticky z výpisu Fio'}.</p>
    ${(o.payments || []).length ? `<p><strong>Platby:</strong><br>${o.payments.map((p) => `${escapeHtml(p.date)} · ${formatCZK(p.amount)} · ${escapeHtml(p.name || '')} ${escapeHtml(p.account || '')} · VS ${escapeHtml(p.vs || '—')}${p.message ? ' · ' + escapeHtml(p.message) : ''} · ID ${escapeHtml(p.id)}`).join('<br>')}</p>` : ''}
    ${itemsTable(o.items)}
    ${customerBlock(o)}
    <p><strong>Vystavené vouchery:</strong><br>${(o.vouchers || []).map((v) => `${escapeHtml(v.code)} – ${escapeHtml(v.name)}`).join('<br>')}</p>
    <p style="color:#7e7167;font-size:13px">${o.voucherEmailSentAt ? 'Vouchery byly zákazníkovi odeslány e-mailem.' : 'Vouchery zatím nebyly zákazníkovi odeslány – zkontrolujte administraci.'}</p>`);
}

/* Objednávka zůstala nezaplacená i po automatických připomínkách */
function hotelUnpaidEmail(o) {
  const days = Math.max(1, Math.round((Date.now() - Date.parse(o.createdAt)) / 864e5));
  return layout(`Nezaplaceno ${days} dní: objednávka č. ${escapeHtml(o.number)} – ${formatCZK(o.total - (o.paidAmount || 0))}`, `
    <p>Zákazník dostal ${o.reminders || 0}× připomínku platby, ale peníze zatím nepřišly. Doporučujeme mu zavolat –
    možná platbu odeslal se špatným variabilním symbolem, nebo o vouchery už nemá zájem (pak objednávku v administraci stornujte).</p>
    ${itemsTable(o.items)}
    <p style="font-size:18px;text-align:right;margin:12px 0 24px">K úhradě: <strong>${formatCZK(o.total - (o.paidAmount || 0))}</strong> (VS ${escapeHtml(o.number)})</p>
    ${customerBlock(o)}
    <p style="color:#7e7167;font-size:13px">Objednáno ${escapeHtml(new Date(o.createdAt).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' }))}.</p>`);
}

/* Denní záloha – shrnutí v těle, data v přílohách */
function backupEmail(sum) {
  const row = (k, v) => `<tr><td style="padding:4px 16px 4px 0;color:#7e7167">${k}</td><td><strong>${v}</strong></td></tr>`;
  return layout(`Záloha dat e-shopu – ${escapeHtml(sum.date)}`, `
    <p>V příloze je kompletní záloha objednávek, zákazníků (jména, e-maily, telefony), plateb a voucherů ke dni ${escapeHtml(sum.date)}.</p>
    <table style="font-size:15px;border-collapse:collapse">
      ${sum.customers != null ? row('Zákazníci', sum.customers) : ''}
      ${row('Objednávky celkem', sum.orders)}
      ${row('Zaplacené', `${sum.paid} · ${formatCZK(sum.paidAmount)}`)}
      ${row('Čeká na platbu', `${sum.pending} · ${formatCZK(sum.pendingAmount)}`)}
      ${row('Stornované', sum.cancelled)}
      ${row('Vouchery', `${sum.vouchers} (aktivní ${sum.vouchersActive}, uplatněné ${sum.vouchersUsed}, zrušené ${sum.vouchersCancelled})`)}
      ${sum.stays ? row('Rezervace pobytů', `${sum.stays} (čeká ${sum.staysNew}, potvrzené ${sum.staysConfirmed}, proběhlé ${sum.staysDone})`) : ''}
      ${row('Přijaté platby', sum.payments)}
      ${row('Nespárované platby', sum.unmatched)}
    </table>
    <p><strong>Přílohy:</strong> databáze zákazníků, objednávky, vouchery, platby a rezervace pobytů jako CSV (otevřete v Excelu) a kompletní data v JSON (slouží k obnově).</p>
    <p style="margin:18px 0 0;padding:12px 16px;background:#f8f4ec;border-radius:12px;font-size:14px;color:#5c4417">E-mail obsahuje osobní údaje zákazníků. Uchovávejte ho a neposílejte dál.
    Starší zálohy můžete mazat – každá další obsahuje všechna data.</p>`);
}

/* ---------- Uplatnění voucheru: termín pobytu (lib/stays.js) ---------- */
const nl = (s) => escapeHtml(s).replace(/\n/g, '<br>');
const stayTitle = (b) => (b.type === 'hodnotovy' ? b.voucherName : String(b.voucherName || '').replace(/\s+–\s+1 noc$/, ''));
function stayTable(b, extra = []) {
  const row = (k, v) => `<tr><td style="padding:5px 16px 5px 0;color:#7e7167;vertical-align:top">${k}</td><td style="padding:5px 0"><strong>${v}</strong></td></tr>`;
  const nights = b.nights || 1;
  const value = b.type === 'hodnotovy' && !b.room;
  return `<table style="font-size:15px;border-collapse:collapse;margin:0 0 18px">
      ${value ? row('Termín', STAY.long(b.date))
        : row('Příjezd', `${STAY.long(b.date)} od ${STAY.CHECK_IN}`) + row('Odjezd', `${STAY.long(STAY.addDays(b.date, nights))} do ${STAY.CHECK_OUT}`)}
      ${row('Voucher', `${escapeHtml(stayTitle(b))}`)}
      ${row('Kód voucheru', escapeHtml(b.code))}
      ${row('Jméno', escapeHtml(b.guest.name))}
      ${extra.map(([k, v]) => row(k, v)).join('')}
    </table>`;
}
const stayNote = (text) => (text ? `<p style="margin:0 0 18px;padding:12px 16px;background:#f8f4ec;border-radius:12px;color:#5c4417">${nl(text)}</p>` : '');

function stayRequestEmail(b, from) {
  return layout('Přijali jsme vaši žádost o termín', `
    <p>Dobrý den, ${escapeHtml(b.guest.name)},</p>
    <p>děkujeme, vaši žádost o uplatnění voucheru jsme přijali. <strong>Termín zatím není potvrzený</strong> – ověříme kapacitu hotelu a potvrzení vám pošleme na tento e-mail.</p>
    ${from ? stayNote(`Původní termín ${STAY.format(from)} už neplatí.`) : ''}
    ${stayTable(b, b.note ? [['Poznámka', nl(b.note)]] : [])}
    <p>Potřebujete něco změnit? Stačí odpovědět na tento e-mail nebo zavolat na ${HOTEL.phone}.</p>
    <p>S pozdravem<br>tým Palazzo d'Este</p>`);
}

const days = (n) => `${n} ${n === 1 ? 'den' : n > 1 && n < 5 ? 'dny' : 'dní'}`;
const stayButton = (url, text) => `<p style="margin:0 0 18px"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#14392c;color:#f6ecd8;font-family:Georgia,serif;font-size:16px;text-decoration:none">${text}</a></p>`;
/* Změna termínu: sám na webu (manage), nebo přes hotel */
const stayChange = (manage) => (manage
  ? `<p>Potřebujete jiný termín? Změnit nebo zrušit ho můžete sami na webu nejpozději ${manage.days ? days(manage.days) + ' před příjezdem' : 'v den příjezdu'}. Stačí kód voucheru a tento e-mail.</p>${stayButton(manage.url, 'Změnit nebo zrušit termín')}`
  : `<p>Kdybyste potřebovali termín změnit nebo zrušit, dejte nám co nejdříve vědět na ${HOTEL.phone} nebo odpovědí na tento e-mail. Změna a zrušení termínu se řídí rezervačními a storno podmínkami hotelu.</p>`);

/* 1–2 dny před příjezdem (lib/stay-robot.js) */
function stayReminderEmail(b, manage) {
  return layout('Brzy se uvidíme', `
    <p>Dobrý den, ${escapeHtml(b.guest.name)},</p>
    <p>připomínáme váš pobyt v zámeckém hotelu Palazzo d'Este.</p>
    ${stayTable(b)}
    <p><strong>Kde nás najdete:</strong> Chlum u Třeboně 1, 378 04 Chlum u Třeboně. Parkování v areálu hotelu je zdarma. Kód voucheru mějte prosím při příjezdu po ruce.</p>
    <p>Máte přání k příjezdu, večeři nebo wellness, nebo se něco změnilo? Zavolejte nám na ${HOTEL.phone} nebo odpovězte na tento e-mail.</p>
    ${manage ? stayChange(manage) : ''}
    <p>Těšíme se na vás na zámku!<br>tým Palazzo d'Este</p>`);
}

/* Ranní přehled pro hotel (lib/stay-robot.js) */
function stayDigestEmail(d, adminUrl) {
  const prepare = { romantika: 'večeře, sekt, privátní wellness 60 min', 'wellness-pobyt': 'pivní lázně, župany a osušky' };
  const table = (title, list, { date, full } = {}) => (list.length ? `<h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:22px 0 8px">${title} (${list.length})</h2>
    <table style="width:100%;border-collapse:collapse;font-size:14px">${list.map((b) => `<tr><td style="padding:8px 10px 8px 0;border-top:1px solid #eadfc8;vertical-align:top;white-space:nowrap">${date ? `<strong>${STAY.weekday(b.date, true)} ${STAY.format(b.date)}</strong><br>` : ''}${escapeHtml(b.roomName || (b.type === 'hodnotovy' ? '' : 'bez pokoje'))}</td>
      <td style="padding:8px 0;border-top:1px solid #eadfc8"><strong>${escapeHtml(b.guest.name)}</strong> · ${escapeHtml(stayTitle(b))}${full ? `<br><span style="color:#5c4417">${escapeHtml([prepare[b.type], b.guest.phone, b.guest.email, b.code].filter(Boolean).join(' · '))}</span>` : ''}${b.note ? `<br><em>${nl(b.note)}</em>` : ''}</td></tr>`).join('')}</table>` : '');
  return layout('Pobyty na vouchery', `
    ${d.noRoom.length ? `<p style="padding:12px 16px;background:#fbe9e9;border-radius:12px"><strong>Pozor, na tyto pobyty nevychází volný pokoj.</strong> Upravte je prosím v administraci.</p>` : ''}
    ${table('Bez pokoje', d.noRoom, { date: true, full: true })}
    ${table('Příjezdy dnes', d.today, { full: true })}
    ${table('Příjezdy zítra', d.tomorrow, { full: true })}
    ${table('Čeká na vaše potvrzení', d.waiting, { date: true, full: true })}
    ${table('Nové rezervace', d.added, { date: true })}
    ${table('Změněné termíny', d.changed, { date: true })}
    ${table('Zrušené termíny', d.cancelled, { date: true })}
    ${d.waiting.length || d.noRoom.length ? '' : '<p style="margin-top:22px">Pokoje i potvrzení hostům vyřídil systém sám.</p>'}
    <div style="margin-top:22px">${stayButton(adminUrl, 'Otevřít kalendář pobytů')}</div>`);
}

/* from = původní datum, když jde o změnu už oznámeného termínu */
function stayConfirmedEmail(b, message, manage, from) {
  const includes = b.type === 'hodnotovy' ? [] : (CATALOG.vouchers[b.type] || {}).includes || [];
  return layout(from ? 'Váš termín je změněný' : 'Váš termín je potvrzený', `
    <p>Dobrý den, ${escapeHtml(b.guest.name)},</p>
    <p>${from ? `změnili jsme termín vašeho pobytu v zámeckém hotelu Palazzo d'Este. <strong>Platí nový termín níže, původní ${STAY.format(from)} už neplatí.</strong>` : "s radostí potvrzujeme váš termín v zámeckém hotelu Palazzo d'Este."}</p>
    ${stayNote(message)}
    ${stayTable(b)}
    ${includes.length ? `<h2 style="font-family:Georgia,serif;font-weight:normal;font-size:20px;margin:0 0 8px">Co váš voucher zahrnuje</h2>
    <ul style="margin:0 0 18px;padding-left:20px">${includes.map((i) => `<li style="margin:3px 0">${escapeHtml(i)}</li>`).join('')}</ul>` : ''}
    <p><strong>Kde nás najdete:</strong> Chlum u Třeboně 1, 378 04 Chlum u Třeboně. Kód voucheru mějte prosím při příjezdu po ruce. Termín si můžete uložit do kalendáře z přílohy.</p>
    ${stayChange(manage)}
    <p>Těšíme se na vás na zámku!<br>tým Palazzo d'Este</p>`);
}

function stayCancelledEmail(b, message, url) {
  const own = b.cancelledBy === 'host';
  return layout(b.confirmedAt || own ? 'Termín je zrušený' : 'Termín bohužel nevychází', `
    <p>Dobrý den, ${escapeHtml(b.guest.name)},</p>
    <p>${own ? 'zrušili jsme termín, jak jste si přáli.' : b.confirmedAt ? 'rezervace vašeho termínu byla zrušena.' : 'požadovaný termín bohužel nemůžeme potvrdit.'}</p>
    ${stayNote(message)}
    ${stayTable(b)}
    <p>Váš voucher je dál aktivní, jiný termín si můžete vybrat online.</p>
    ${url ? stayButton(url, 'Vybrat nový termín') : ''}
    <p>Raději po telefonu? Zavolejte na ${HOTEL.phone} nebo odpovězte na tento e-mail.</p>
    <p>S pozdravem<br>tým Palazzo d'Este</p>`);
}

function stayHotelEmail(b, adminUrl) {
  return layout(`Nová žádost o termín – ${STAY.format(b.date)}`, `
    <p>Host chce uplatnit voucher. Termín potvrďte nebo změňte v administraci, host na potvrzení čeká.</p>
    ${stayTable(b, [
      ['E-mail', `<a href="mailto:${escapeHtml(b.guest.email)}">${escapeHtml(b.guest.email)}</a>`],
      ['Telefon', escapeHtml(b.guest.phone || '—')],
      ['Poznámka hosta', b.note ? nl(b.note) : '—'],
      ['Rezervace', escapeHtml(b.id)]
    ])}
    <p><a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:#3d5a3a;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px">Otevřít v administraci</a></p>`);
}

function hotelPaymentIssueEmail(title, lines) {
  return layout(escapeHtml(title), `<p>${lines.map(escapeHtml).join('<br>')}</p><p>Podrobnosti najdete v administraci webu (/admin).</p>`);
}

function testEmail() {
  return layout('Zkušební e-mail', `
    <p>Dobrý den,</p>
    <p>toto je zkušební e-mail z webu vánočních voucherů Palazzo d'Este. Pokud ho čtete, odesílání e-mailů funguje –
    zákazníci budou dostávat potvrzení objednávek s QR platbou a po zaplacení vouchery.</p>
    <p>Odesílatel: ${escapeHtml(process.env.ORDER_FROM_EMAIL || '(výchozí)')}<br>Upozornění pro hotel chodí na: ${escapeHtml(notifyAddress())}</p>`);
}

/* Jednorázově všem s voucherem bez termínu: rezervace jsou spuštěné (lib/stay-notice.js) */
function stayNoticeEmail(p, site) {
  const many = p.vouchers.length > 1;
  const link = (code) => `${site}/uplatneni-voucheru.html#kod=${encodeURIComponent(code)}`;
  return layout('Termín pobytu si vyberete online', `
    <p>Dobrý den, ${escapeHtml(p.name)},</p>
    <p>děkujeme za nákup v Palazzo d'Este. Online rezervace jsou spuštěné a na ${many ? 'své vouchery' : 'svůj voucher'} si už teď můžete vybrat termín. Pobyty jsou <strong>od 1. 7. 2027 do 31. 12. 2028</strong>, mimo státní svátky a Vánoce.</p>
    ${p.vouchers.map((v) => `
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;margin:0 0 12px;background:#fbf4e3;border:1px solid #c9a45c;border-radius:14px">
      <tr><td style="padding:18px 20px">
        <p style="margin:0;font-family:${SERIF};font-size:19px;color:#173d2e">${escapeHtml(String(v.name).replace(/\s+–\s+1 noc$/, ''))}</p>
        ${v.recipient ? `<p style="margin:2px 0 0;font-size:14px;color:#7e7167">pro: ${escapeHtml(v.recipient)}</p>` : ''}
        <p style="margin:8px 0 14px;font-size:14px;color:#5c4417">Kód voucheru: <strong style="font-family:'Courier New',monospace;font-size:17px;letter-spacing:1px;color:#33260c">${escapeHtml(v.code)}</strong></p>
        <a href="${escapeHtml(link(v.code))}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#14392c;color:#f6ecd8;font-family:${SERIF};font-size:16px;text-decoration:none">Vybrat termín</a>
      </td></tr>
    </table>`).join('')}
    <h2 style="font-family:${SERIF};font-weight:normal;font-size:20px;margin:22px 0 8px">Jak na to</h2>
    <ol style="margin:0 0 16px;padding-left:20px;line-height:1.6">
      <li>Klikněte na „Vybrat termín“. Kód voucheru se vyplní sám.</li>
      <li>V kalendáři zvolte volný den a nechte nám kontakt.</li>
      <li>${p.auto === false ? 'Termín vám potvrdíme e-mailem. Platí až po našem potvrzení.' : 'Potvrzení termínu vám hned přijde e-mailem.'}${p.vouchers.some((v) => v.id === 'hodnotovy') ? ' U hodnotového voucheru se s vámi nejdřív domluvíme na službách.' : ''}</li>
    </ol>
    <p><strong>Darovali jste voucher?</strong> Přepošlete tento e-mail obdarovanému, termín si vybere sám.</p>
    <p>Vybírat hned nemusíte, ${many ? 'vouchery platí' : 'voucher platí'} do 31. 12. 2028. Při rezervaci termínu se nic neplatí.</p>
    <p>Raději po telefonu? Zavolejte na ${HOTEL.phone} nebo odpovězte na tento e-mail.</p>
    <p>Těšíme se na vás na zámku!<br>tým Palazzo d'Este</p>`);
}

module.exports = {
  HOTEL, PAYMENT_NOTE, isConfigured, notifyAddress, sendEmail,
  customerOrderEmail, customerReminderEmail, hotelOrderEmail, customerVouchersEmail, hotelPaidEmail, hotelPaymentIssueEmail, hotelUnpaidEmail, backupEmail, testEmail,
  stayRequestEmail, stayConfirmedEmail, stayCancelledEmail, stayHotelEmail, stayNoticeEmail, stayReminderEmail, stayDigestEmail
};
