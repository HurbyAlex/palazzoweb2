/* POST /api/admin/action { action, ... } – akce v administraci (jen po přihlášení) */
'use strict';

const { send, readBody, sameOrigin } = require('../../lib/http');
const auth = require('../../lib/auth');
const store = require('../../lib/store');
const orders = require('../../lib/orders');
const fio = require('../../lib/fio');
const email = require('../../lib/email');
const outage = require('../../lib/outage');
const stays = require('../../lib/stays');

const BY = 'administrace';

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
  if (!auth.isAuthed(req)) return send(res, 401, { ok: false, error: 'Nepřihlášeno' });
  if (!sameOrigin(req)) return send(res, 403, { ok: false, error: 'Zakázáno' });
  if (!store.isConfigured()) return send(res, 503, { ok: false, error: 'Databáze není nastavená' });

  let b;
  try { b = await readBody(req, 64 * 1024); } catch (e) { return send(res, 400, { ok: false, error: 'Neplatná data' }); }
  const action = String(b.action || '');

  try {
    if (action === 'checkPayments') {
      return send(res, 200, Object.assign({ ok: true }, await fio.checkPayments({ by: BY })));
    }

    if (action === 'voucherLookup') {
      const v = await orders.getVoucher(String(b.code || ''));
      if (!v) return send(res, 404, { ok: false, error: 'Voucher s tímto kódem neexistuje.' });
      const o = await orders.getOrder(v.order);
      const stay = await stays.forVoucher(v.code).catch(() => null);
      return send(res, 200, { ok: true, voucher: v, stay: stay ? { id: stay.id, date: stay.date, status: stay.status, guest: stay.guest.name } : null, order: o ? { number: o.number, status: o.status, customer: o.customer, recipientName: o.recipientName, dedication: o.dedication } : null });
    }

    if (action === 'voucherStatus') {
      const status = String(b.status || '');
      if (!['used', 'active'].includes(status)) return send(res, 400, { ok: false, error: 'Neplatný stav' });
      const note = String(b.note || '').slice(0, 200);
      // Voucher s rezervovaným termínem: změna stavu platí i pro rezervaci (lib/stays.js)
      const stay = await stays.forVoucher(String(b.code || '')).catch(() => null);
      if (stay && (status === 'used' ? stay.status !== 'done' : stay.status === 'done')) {
        await stays.setStatus(stay.id, status === 'used' ? 'done' : 'confirmed', { by: BY, note });
        return send(res, 200, { ok: true, voucher: await orders.getVoucher(stay.code) });
      }
      const v = await orders.setVoucherStatus(String(b.code || ''), status, BY, note);
      if (!v) return send(res, 404, { ok: false, error: 'Voucher nenalezen' });
      return send(res, 200, { ok: true, voucher: v });
    }

    if (action === 'voucherDetails') {
      // Vlastní jméno / věnování jednoho voucheru; zákazníkovi se nic neposílá (to dělá „Znovu poslat vouchery“)
      const recipientName = String(b.recipientName || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const dedication = String(b.dedication || '').replace(/\r\n?/g, '\n').trim().slice(0, 200);
      if (!recipientName) return send(res, 400, { ok: false, error: 'Vyplňte jméno obdarovaného.' });
      const r = await orders.setVoucherDetails(String(b.code || ''), { recipientName, dedication }, BY);
      if (!r) return send(res, 404, { ok: false, error: 'Voucher nenalezen' });
      return send(res, 200, { ok: true, voucher: r.voucher });
    }

    if (action === 'testEmail') {
      if (!email.isConfigured()) return send(res, 200, { ok: false, error: 'Chybí RESEND_API_KEY ve Vercelu.' });
      try {
        await email.sendEmail({ to: email.notifyAddress(), subject: "Zkušební e-mail – Palazzo d'Este vouchery", html: email.testEmail() });
        return send(res, 200, { ok: true, message: 'Zkušební e-mail odeslán na ' + email.notifyAddress() + '.' });
      } catch (e) {
        return send(res, 200, { ok: false, error: 'Odeslání selhalo: ' + e.message.slice(0, 200) });
      }
    }

    if (action === 'sampleVoucherEmail') {
      if (!email.isConfigured()) return send(res, 200, { ok: false, error: 'Chybí RESEND_API_KEY ve Vercelu.' });
      const { renderVoucherPdf, sampleVoucher } = require('../../lib/voucher-pdf');
      const id = ['zamecky-pobyt', 'wellness-pobyt', 'romantika', 'hodnotovy'].includes(b.id) ? b.id : 'romantika';
      const v = sampleVoucher(id, 2000);
      const sample = {
        number: 'UKÁZKA', customer: { name: 'Jana Nováková' }, recipientName: 'Janu a Petra',
        dedication: 'Krásné Vánoce a nezapomenutelné chvíle na zámku!', vouchers: [v]
      };
      const pdf = await renderVoucherPdf([v], sample);
      await email.sendEmail({
        to: email.notifyAddress(),
        subject: "Ukázka: Váš dárkový voucher – Palazzo d'Este",
        html: email.customerVouchersEmail(sample),
        attachments: [{ filename: 'voucher-ukazka.pdf', content: pdf.toString('base64') }]
      });
      return send(res, 200, { ok: true, message: 'Ukázkový voucher odeslán na ' + email.notifyAddress() + '.' });
    }

    if (action === 'sampleOrderEmails') {
      if (!email.isConfigured()) return send(res, 200, { ok: false, error: 'Chybí RESEND_API_KEY ve Vercelu.' });
      const to = String(b.to || '').trim().toLowerCase() || email.notifyAddress();
      if (to.length > 120 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[a-z]{2,}$/i.test(to)) return send(res, 400, { ok: false, error: 'Neplatná e-mailová adresa.' });
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const siteUrl = (process.env.SITE_URL || (host ? 'https://' + host : '')).replace(/\/$/, '');
      const number = await require('../../lib/sample').sendSampleOrderEmails(to, siteUrl);
      return send(res, 200, { ok: true, message: `Ukázka nákupu (potvrzení objednávky č. ${number} a vouchery) odeslána na ${to}. Nic se neuložilo.` });
    }

    if (action === 'metaTest') {
      const meta = require('../../lib/meta');
      if (!meta.isConfigured()) return send(res, 200, { ok: false, error: 'Chybí META_CAPI_TOKEN ve Vercelu.' });
      const code = String(b.code || '').trim().slice(0, 40);
      const r = await meta.sendEvents([meta.event({
        name: 'PageView', id: 'admin-test-' + Date.now(), url: (process.env.SITE_URL || 'https://www.palazzo-d-este.cz') + '/',
        user: meta.userData({ ip: '127.0.0.1', ua: 'Palazzo admin test' })
      })], { testEventCode: code || undefined });
      if (!r.ok) return send(res, 200, { ok: false, error: r.error });
      return send(res, 200, { ok: true, message: 'Meta přijala testovací událost (' + r.eventsReceived + ').' + (code ? ' Najdete ji v Events Manageru → Testovat události.' : '') });
    }

    if (action === 'backupDownload') {
      const a = await require('../../lib/backup').archive();
      return send(res, 200, { ok: true, filename: a.filename, summary: a.summary, content: a.buffer.toString('base64') });
    }

    if (action === 'backupNow') {
      const r = await require('../../lib/backup').send({ reason: 'ručně z administrace' });
      return send(res, 200, { ok: true, to: r.to, summary: r.summary });
    }

    if (action === 'assistantToggle') {
      const off = Boolean(b.off);
      if (off) await store.cmd('SET', 'assistant:off', '1'); else await store.cmd('DEL', 'assistant:off');
      return send(res, 200, { ok: true, off });
    }

    if (action === 'marketingOptOut') {
      // Odvolání souhlasu se zasíláním novinek (zákazník napsal, že nechce) – nebo jeho vrácení
      const addr = String(b.email || '').trim().toLowerCase().slice(0, 200);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(addr)) return send(res, 400, { ok: false, error: 'Neplatný e-mail.' });
      if (b.optOut === false) await store.cmd('SREM', 'marketing:optout', addr);
      else await store.cmd('SADD', 'marketing:optout', addr);
      return send(res, 200, { ok: true, optOut: b.optOut !== false });
    }

    if (action === 'dismissAllUnmatched') {
      // Platby Světa obrů se nemažou – nejdřív se odloží stranou (lib/fio.js)
      await fio.hideSvetObruUnmatched();
      await store.cmd('DEL', 'payments:unmatched');
      return send(res, 200, { ok: true });
    }

    if (action === 'dismissUnmatched') {
      const raw = await store.cmd('LRANGE', 'payments:unmatched', 0, 999);
      const item = (raw || []).find((r) => JSON.parse(r).id === String(b.id));
      if (item) await store.cmd('LREM', 'payments:unmatched', 1, item);
      return send(res, 200, { ok: true });
    }

    if (action === 'restoreOrder') {
      // objednávka z výpadku databáze – odkaz z e-mailu hotelu (lib/outage.js)
      const r = await outage.restoreOrder(String(b.token || ''), BY);
      return send(res, 200, r);
    }

    if (action === 'pairPayment') {
      const r = await fio.pairUnmatched(String(b.id || ''), String(b.vs || ''), BY);
      return send(res, 200, r);
    }

    const o = await orders.getOrder(String(b.vs || ''));
    if (!o) return send(res, 404, { ok: false, error: 'Objednávka nenalezena' });

    if (action === 'markPaid') {
      if (o.status === 'paid') return send(res, 400, { ok: false, error: 'Objednávka už je zaplacená' });
      if (o.status === 'cancelled') return send(res, 400, { ok: false, error: 'Objednávka je stornovaná' });
      await orders.markPaid(o, { by: BY, manual: true });
    } else if (action === 'paymentReminder') {
      const host = req.headers['x-forwarded-host'] || req.headers.host;
      const siteUrl = process.env.SITE_URL || (host ? 'https://' + host : '');
      const r = await orders.sendPaymentReminder(o, { by: BY, siteUrl });
      if (!r.ok) return send(res, 200, { ok: false, error: r.error, order: o });
    } else if (action === 'customerEmail') {
      // Oprava překlepu v adrese; send = rovnou poslat vouchery na novou adresu
      const addr = String(b.email || '').trim().toLowerCase();
      if (addr.length > 200 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]{2,}$/.test(addr)) return send(res, 400, { ok: false, error: 'Vyplňte platný e-mail.' });
      const changed = await orders.setCustomerEmail(o, addr, BY);
      if (b.send === true && o.status === 'paid') {
        const sent = await orders.sendVoucherEmail(o, BY);
        await orders.saveOrder(o);
        if (!sent) return send(res, 200, { ok: false, saved: true, error: 'E-mail je uložený, ale vouchery se nepodařilo odeslat. Systém to brzy zkusí znovu sám. (' + (o.voucherEmailError || 'neznámá chyba') + ')', order: o });
      } else if (!changed) return send(res, 400, { ok: false, error: 'Tahle adresa už v objednávce je.' });
    } else if (action === 'resendVouchers') {
      if (o.status !== 'paid') return send(res, 400, { ok: false, error: 'Vouchery lze poslat jen u zaplacené objednávky' });
      const sent = await orders.sendVoucherEmail(o, BY);
      await orders.saveOrder(o);
      if (!sent) return send(res, 200, { ok: false, error: o.voucherEmailError || 'Odeslání se nezdařilo', order: o });
    } else if (action === 'cancel') {
      if (o.status === 'cancelled') return send(res, 400, { ok: false, error: 'Objednávka už je stornovaná' });
      Object.assign(o, await orders.cancelOrder(o, { by: BY, reason: String(b.reason || '').slice(0, 200) }));
    } else if (action === 'issueResolved') {
      // přeplatek apod. vyřešen (vráceno / domluveno) – zmizí z Chyb v platbách
      o.issueResolvedAt = new Date().toISOString();
      orders.addHistory(o, 'Chyba v platbě vyřešena' + (b.text ? ': ' + String(b.text).trim().slice(0, 200) : ''), BY);
      await orders.saveOrder(o);
    } else if (action === 'note') {
      const text = String(b.text || '').trim().slice(0, 500);
      if (!text) return send(res, 400, { ok: false, error: 'Prázdná poznámka' });
      orders.addHistory(o, 'Poznámka: ' + text, BY);
      await orders.saveOrder(o);
    } else if (action === 'delete') {
      if (o.status !== 'cancelled') return send(res, 400, { ok: false, error: 'Smazat lze jen stornovanou objednávku' });
      await orders.deleteOrder(o);
      return send(res, 200, { ok: true, deleted: true });
    } else {
      return send(res, 400, { ok: false, error: 'Neznámá akce' });
    }
    return send(res, 200, { ok: true, order: o });
  } catch (e) {
    console.error('ADMIN_ACTION_FAILED', action, e.message);
    return send(res, 500, { ok: false, error: e.message.slice(0, 160) });
  }
};
