/* ==========================================================================
   Párování plateb z Fio banky (API jen pro čtení)
     FIO_API_TOKEN   token z internetového bankovnictví (oprávnění „Pouze sledovat účet“)
     FIO_API_BASE    volitelné, výchozí https://fioapi.fio.cz/v1/rest
   Fio dovoluje jeden dotaz za 30 s na token – proto zámek fio:lock.
   ========================================================================== */
'use strict';

const store = require('./store');
const orders = require('./orders');
const email = require('./email');
const { formatCZK, pragueDay } = require('./http');

const isConfigured = () => Boolean(process.env.FIO_API_TOKEN);
const base = () => (process.env.FIO_API_BASE || 'https://fioapi.fio.cz/v1/rest').replace(/\/$/, '');

function col(t, n) {
  const c = t['column' + n];
  return c && c.value != null ? c.value : null;
}

function parse(json) {
  const list = (((json || {}).accountStatement || {}).transactionList || {}).transaction || [];
  return list.map((t) => ({
    id: String(col(t, 22)),
    date: String(col(t, 0) || '').slice(0, 10),
    amount: Number(col(t, 1)),
    currency: col(t, 14) || 'CZK',
    account: [col(t, 2), col(t, 3)].filter(Boolean).join('/'),
    name: col(t, 10) || col(t, 7) || '',
    vs: col(t, 5) ? String(col(t, 5)).trim() : '',
    message: [col(t, 16), col(t, 7), col(t, 25)].filter(Boolean).join(' · '),
    type: col(t, 8) || ''
  }));
}

async function fetchTransactions(from, to) {
  const token = process.env.FIO_API_TOKEN;
  // Token je součástí adresy (tak to Fio vyžaduje) – adresu proto nikdy nelogujeme.
  const res = await fetch(`${base()}/periods/${encodeURIComponent(token)}/${from}/${to}/transactions.json`, {
    headers: { Accept: 'application/json' }
  });
  if (res.status === 409) throw new Error('Fio: příliš častý dotaz (limit 30 s), zkuste to za chvíli');
  if (res.status === 401 || res.status === 403 || res.status === 404) throw new Error('Fio: neplatný nebo neaktivní token (HTTP ' + res.status + ')');
  if (!res.ok) throw new Error('Fio HTTP ' + res.status);
  return parse(await res.json());
}

const normVs = (v) => String(v || '').replace(/\D/g, '').replace(/^0+/, '');

/* Čísla, podle kterých se platba páruje na objednávku: VS a 10místná čísla ve zprávě */
function orderRefs(tx) {
  const candidates = [];
  if (tx.vs) candidates.push(normVs(tx.vs));
  (String(tx.message || '').match(/\b\d{10}\b/g) || []).forEach((m) => candidates.push(normVs(m)));
  return candidates;
}

async function findOrderFor(tx) {
  const candidates = orderRefs(tx);
  for (const vs of candidates) {
    if (!vs) continue;
    const o = await orders.getOrder(vs);
    if (o) return o;
  }
  return null;
}

/* ---------- Platby parku Svět obrů (svetobru.cz) ----------
   Chodí na stejný účet, ale páruje je a vstupenky vydává web Světa obrů.
   V Palazzo se jen odloží stranou (payments:svetobru) – nic se s nimi nedělá,
   neposílá se e-mail a nepočítají se mezi nespárované.
   Poznáváme je jen podle zprávy: VS objednávek Palazzo je náhodné 10místné číslo
   a může vypadat stejně jako VS Světa obrů (RRMMDD + 4 číslice). Jméno plátce se
   nekontroluje a samotný název firmy „Svět obrů s.r.o.“ nestačí – firma Světa obrů
   sama platí i vouchery Palazzo. Platba s VS objednávky Palazzo má vždy přednost. */
const SVETOBRU_KEY = 'payments:svetobru';
const plainUpper = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
function isSvetObru(tx) {
  const t = plainUpper(tx.message);
  return /\b(VSTUPENKY|POUKAZ)\s*SO\s*-\s*\d/.test(t) || /\bSO\s*-\s*20\d{6}\b/.test(t) ||
    /SVET\s*OBRU(?!\s*,?\s*S\s*\.?\s*R\s*\.?\s*O\b)/.test(t);
}
const svetObruRecord = (tx, extra) => Object.assign({}, tx, { status: 'ignored', source: 'svet_obru' }, extra);

async function recordSvetObru(tx) {
  await store.pipeline([
    ['LPUSH', SVETOBRU_KEY, JSON.stringify(svetObruRecord(tx, { at: new Date().toISOString() }))],
    ['LTRIM', SVETOBRU_KEY, 0, 1999]
  ]);
}

/* Zpětně: platby Světa obrů, které už visí mezi nespárovanými, přesune stranou
   (nemaže je). Opakované spuštění nic nezdvojí. Volá ji Vercel Cron (jen ostrý web). */
async function hideSvetObruUnmatched() {
  const raw = (await store.cmd('LRANGE', 'payments:unmatched', 0, -1)) || [];
  const moves = [];
  for (const r of raw.slice().reverse()) {          // od nejstarší, ať ve skrytých zůstane pořadí
    let tx;
    try { tx = JSON.parse(r); } catch (e) { continue; }
    if (!isSvetObru(tx) || await findOrderFor(tx)) continue;
    moves.push({ r, tx });
  }
  if (!moves.length) return { moved: 0 };
  const have = new Set(((await store.cmd('LRANGE', SVETOBRU_KEY, 0, -1)) || []).map((x) => { try { return JSON.parse(x).id; } catch (e) { return null; } }));
  const now = new Date().toISOString();
  const cmds = [];
  for (const m of moves) {
    if (have.has(m.tx.id)) continue;
    have.add(m.tx.id);
    cmds.push(['LPUSH', SVETOBRU_KEY, JSON.stringify(svetObruRecord(m.tx, { hiddenAt: now }))]);
  }
  for (const m of moves) cmds.push(['LREM', 'payments:unmatched', 1, m.r]);
  cmds.push(['LTRIM', SVETOBRU_KEY, 0, 1999]);
  await store.pipeline(cmds);
  const res = { at: now, moved: moves.length, examples: moves.slice(-3).reverse().map((m) => ({ vs: m.tx.vs, amount: m.tx.amount, message: m.tx.message })) };
  await store.setJSON('svetobru:lastSweep', res);
  return res;
}

/* Na účet chodí i jiné platby než za vouchery – do nespárovaných dáváme jen ty,
   které na platbu za voucher vypadají. */
function looksLikeVoucherPayment(tx) {
  return /^\d{10}$/.test(normVs(tx.vs)) || /voucher|poukaz|palazzo|d.este/i.test(tx.message || '');
}

async function recordUnmatched(tx, reason) {
  await store.pipeline([
    ['LPUSH', 'payments:unmatched', JSON.stringify(Object.assign({ reason, at: new Date().toISOString() }, tx))],
    ['LTRIM', 'payments:unmatched', 0, 999]
  ]);
  // Hotel o ní ví hned – zákazník mohl zaplatit se špatným VS a čeká na vouchery
  await orders.notifyHotel(`Nespárovaná platba ${formatCZK(tx.amount).replace(/\u00a0/g, ' ')} – ${tx.name || 'neznámý plátce'}`, email.hotelPaymentIssueEmail(
    'Přišla platba, kterou se nepodařilo automaticky spárovat',
    [`Důvod: ${reason}`, `Částka: ${formatCZK(tx.amount)}`, `Datum: ${tx.date}`, `Plátce: ${tx.name || '—'} (${tx.account || '—'})`,
      `VS: ${tx.vs || '—'}`, `Zpráva: ${tx.message || '—'}`, `ID pohybu: ${tx.id}`, 'Spárujte ji v administraci (Platby → Nespárované platby).']
  ));
}

async function checkPayments({ days = 14, by = 'Fio' } = {}) {
  if (!isConfigured()) return { ok: false, error: 'Chybí FIO_API_TOKEN' };
  const lock = await store.cmd('SET', 'fio:lock', '1', 'NX', 'EX', 31);
  if (lock !== 'OK') return { ok: true, skipped: true, message: 'Kontrola proběhla před chvílí (limit Fio 30 s).' };

  const result = { at: new Date().toISOString(), ok: true, fetched: 0, incoming: 0, new: 0, matched: 0, partial: 0, unmatched: 0 };
  try {
    const to = pragueDay();
    const from = pragueDay(new Date(Date.now() - days * 864e5));
    const txs = await fetchTransactions(from, to);
    result.fetched = txs.length;
    const incoming = txs.filter((t) => t.amount > 0 && t.id && t.id !== 'null');
    result.incoming = incoming.length;
    result.ignored = 0;
    result.svetObru = 0;
    let openOrders = null;
    const openByAmount = async (amount) => {
      if (!openOrders) openOrders = (await orders.listOrders(1000)).filter((o) => o.status === 'pending' || o.status === 'partial');
      return openOrders.filter((o) => Math.abs(o.total - (o.paidAmount || 0) - amount) < 0.01);
    };
    if (incoming.length) {
      const seen = await store.pipeline(incoming.map((t) => ['SISMEMBER', 'fio:seen', t.id]));
      for (let i = 0; i < incoming.length; i++) {
        if (Number(seen[i]) === 1) continue;
        const tx = incoming[i];
        result.new++;
        const o = await findOrderFor(tx);
        if (!o && isSvetObru(tx)) {
          await recordSvetObru(tx);
          result.svetObru++;
        } else if (!o) {
          const candidates = await openByAmount(tx.amount);
          if (candidates.length) {
            await recordUnmatched(tx, 'Možná patří k objednávce ' + candidates.slice(0, 3).map((c) => c.number).join(', ') + ' (sedí částka, nesedí VS)');
            result.unmatched++;
          } else if (looksLikeVoucherPayment(tx)) {
            await recordUnmatched(tx, tx.vs ? 'Neznámý variabilní symbol' : 'Platba bez variabilního symbolu');
            result.unmatched++;
          } else {
            result.ignored++;
          }
        } else if (o.status === 'paid' || o.status === 'cancelled') {
          await recordUnmatched(tx, `Objednávka ${o.number} už je ${o.status === 'paid' ? 'zaplacená' : 'stornovaná'}`);
          result.unmatched++;
        } else {
          o.payments = o.payments || [];
          o.payments.push(tx);
          o.paidAmount = o.payments.reduce((s, p) => s + p.amount, 0);
          if (tx.currency !== 'CZK') {
            orders.addHistory(o, `Platba v jiné měně (${tx.amount} ${tx.currency}) – zkontrolujte ručně`, by);
            await orders.saveOrder(o);
            await recordUnmatched(tx, 'Jiná měna než CZK');
            result.unmatched++;
          } else if (o.paidAmount + 0.001 >= o.total) {
            orders.addHistory(o, `Přijata platba ${formatCZK(tx.amount)} od ${tx.name || 'neznámého plátce'}`, by);
            await orders.markPaid(o, { by });
            result.matched++;
          } else {
            o.status = 'partial';
            orders.addHistory(o, `Přijata částečná platba ${formatCZK(tx.amount)} (celkem ${formatCZK(o.paidAmount)} z ${formatCZK(o.total)})`, by);
            await orders.saveOrder(o);
            await orders.notifyHotel(`Částečná platba: objednávka ${o.number}`, email.hotelPaymentIssueEmail(
              'Přišla nižší platba, než je cena objednávky',
              [`Objednávka: ${o.number} (${o.customer.name})`, `Cena: ${formatCZK(o.total)}`, `Zaplaceno: ${formatCZK(o.paidAmount)}`]
            ));
            result.partial++;
          }
        }
        await store.cmd('SADD', 'fio:seen', tx.id);
      }
    }
  } catch (e) {
    result.ok = false;
    result.error = e.message.slice(0, 200);
    console.error('FIO_CHECK_FAILED', result.error);
  }
  await store.setJSON('fio:last', result);
  if (result.ok) await store.setJSON('fio:lastOk', { at: result.at });
  return result;
}

module.exports = { isConfigured, checkPayments, parse, isSvetObru, orderRefs, hideSvetObruUnmatched, SVETOBRU_KEY };
