/* GET /api/admin/data – data pro administraci (jen po přihlášení) */
'use strict';

const { send, pragueDay } = require('../../lib/http');
const auth = require('../../lib/auth');
const store = require('../../lib/store');
const orders = require('../../lib/orders');
const qlog = require('../../lib/assistant-log');
const metrics = require('../../lib/metrics');
const fio = require('../../lib/fio');
const email = require('../../lib/email');
const { bankDetails } = require('../../lib/payment');
const CATALOG = require('../../js/catalog.js');
const meta = require('../../lib/meta');
const reminders = require('../../lib/reminders');
const backup = require('../../lib/backup');

/* AI asistent: zapnuto/vypnuto a počty dotazů za posledních 7 dní (bez obsahu konverzací) */
async function assistantInfo() {
  const days = [];
  for (let i = 0; i < 7; i++) days.push(pragueDay(new Date(Date.now() - i * 86400000)));
  const r = await store.pipeline([['GET', 'assistant:off']].concat(days.map((d) => ['HGETALL', 'assistant:stats:' + d])));
  const sum = {};
  r.slice(1).forEach((arr) => {
    const o = store.toObject(arr);
    Object.keys(o).forEach((k) => { sum[k] = (sum[k] || 0) + (Number(o[k]) || 0); });
  });
  return {
    configured: Boolean(process.env.ANTHROPIC_API_KEY),
    model: process.env.ASSISTANT_MODEL || 'claude-opus-5-5',
    off: r[0] === '1',
    today: store.toObject(r[1]),
    week: sum
  };
}

function stats(list) {
  const s = {
    count: list.length,
    byStatus: { pending: { count: 0, amount: 0 }, partial: { count: 0, amount: 0 }, paid: { count: 0, amount: 0 }, cancelled: { count: 0, amount: 0 } },
    vouchersSold: 0,
    byType: {},
    bySource: {},
    daily: []
  };
  const days = {};
  for (let i = 29; i >= 0; i--) {
    const d = pragueDay(new Date(Date.now() - i * 864e5));
    days[d] = { day: d, orders: 0, ordered: 0, paid: 0 };
  }
  for (const o of list) {
    const st = s.byStatus[o.status] || (s.byStatus[o.status] = { count: 0, amount: 0 });
    st.count++;
    st.amount += o.total;
    const src = (o.source && o.source.src) || 'direct';
    const bs = s.bySource[src] = s.bySource[src] || { source: src, label: metrics.SOURCE_LABELS[metrics.normSource(src)] || src, orders: 0, paid: 0, revenue: 0 };
    bs.orders++;
    if (o.status === 'paid') { bs.paid++; bs.revenue += o.total; }
    for (const it of o.items) {
      const t = s.byType[it.id] = s.byType[it.id] || { id: it.id, name: (CATALOG.vouchers[it.id] || {}).name || it.id, qty: 0, qtyPaid: 0, revenuePaid: 0 };
      t.qty += it.qty;
      if (o.status === 'paid') { t.qtyPaid += it.qty; t.revenuePaid += it.total; s.vouchersSold += it.qty; }
    }
    const d = pragueDay(new Date(o.createdAt));
    if (days[d]) {
      days[d].orders++;
      days[d].ordered += o.total;
      if (o.status === 'paid') days[d].paid += o.total;
    }
  }
  s.daily = Object.values(days);
  s.byType = Object.values(s.byType);
  s.bySource = Object.values(s.bySource).sort((a, b) => b.orders - a.orders);
  return s;
}

module.exports = async function handler(req, res) {
  if (!auth.isAuthed(req)) return send(res, 401, { ok: false, error: 'Nepřihlášeno' });
  const bank = bankDetails();
  const config = {
    database: store.isConfigured(),
    fio: fio.isConfigured(),
    email: email.isConfigured(),
    emailFrom: process.env.ORDER_FROM_EMAIL || null,
    notify: email.notifyAddress(),
    account: bank.account,
    recipient: bank.recipient,
    social: { meta: Boolean(process.env.META_ACCESS_TOKEN) },
    meta: { pixelId: meta.PIXEL_ID(), capi: meta.isConfigured(), testCode: Boolean(process.env.META_TEST_EVENT_CODE) },
    autoReminders: reminders.enabled(),
    backupTo: backup.recipients(),
    backupHour: backup.DAILY_HOUR
  };
  if (!config.database) return send(res, 200, { ok: true, config, orders: [], stats: stats([]), metrics: null, unmatched: [], svetObru: { items: [], total: 0 }, fioLast: null, assistantLog: null, marketingOptOut: [] });
  try {
    // Nová databáze čeká na načtení původních dat (lib/recover.js) – administrace nabídne tlačítko
    config.dbReady = await store.isReady();
    const [list, m, unmatchedRaw, fioLast, remindersLast, backupLast, backupLastOk, fioLastOk, soRaw, soLen, soSweep, assistant, assistantLog, optOut] = await Promise.all([
      orders.listOrders(1000),
      metrics.getMetrics(30),
      store.cmd('LRANGE', 'payments:unmatched', 0, 999),
      store.getJSON('fio:last'),
      store.getJSON('reminders:last'),
      store.getJSON('backup:last'),
      store.getJSON('backup:lastOk'),
      store.getJSON('fio:lastOk'),
      store.cmd('LRANGE', fio.SVETOBRU_KEY, 0, 199),
      store.cmd('LLEN', fio.SVETOBRU_KEY),
      store.getJSON('svetobru:lastSweep'),
      assistantInfo().catch(() => null),
      qlog.getLog(30, 400).catch(() => null),
      store.cmd('SMEMBERS', 'marketing:optout').catch(() => [])
    ]);
    // Platby parku Svět obrů se mezi nespárovanými nezobrazují ani nepočítají – i ty,
    // které ještě nestihl odložit Cron (hideSvetObruUnmatched). Platba s VS objednávky Palazzo zůstává.
    const orderNums = new Set(list.map((o) => o.number));
    const isSO = (p) => fio.isSvetObru(p) && !fio.orderRefs(p).some((v) => orderNums.has(v));
    const unmatchedAll = (unmatchedRaw || []).map((r) => JSON.parse(r));
    const unmatched = unmatchedAll.filter((p) => !isSO(p)).slice(0, 50);
    const soPending = unmatchedAll.filter(isSO).map((p) => Object.assign({}, p, { status: 'ignored', source: 'svet_obru', pending: true }));
    const svetObru = {
      items: soPending.concat((soRaw || []).map((r) => JSON.parse(r)))
        .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.at || '').localeCompare(String(a.at || ''))),
      total: soPending.length + (Number(soLen) || 0),
      pending: soPending.length,
      lastSweep: soSweep
    };
    return send(res, 200, {
      ok: true,
      config,
      statusLabels: orders.STATUS_LABELS,
      orders: list.map((o) => {
        const p = reminders.plan(o);
        return Object.assign({}, o, {
          paymentInfo: o.paymentInfo ? { vs: o.paymentInfo.vs, amount: o.paymentInfo.amount } : null,
          nextAuto: p && config.autoReminders ? { step: p.step, at: new Date(p.at).toISOString() } : null
        });
      }),
      stats: stats(list),
      metrics: m,
      unmatched,
      svetObru,
      fioLast,
      fioLastOk,
      remindersLast,
      backupLast,
      backupLastOk,
      assistant,
      assistantLog,
      marketingOptOut: optOut || []
    });
  } catch (e) {
    // Databáze neodpovídá: administrace se přesto otevře a ukáže proč (objednávky v databázi zůstávají)
    console.error('ADMIN_DATA_FAILED', e.message);
    return send(res, 200, { ok: true, config, orders: [], stats: stats([]), metrics: null, unmatched: [], svetObru: { items: [], total: 0 }, fioLast: null, assistantLog: null, marketingOptOut: [], dbError: store.describeError(e) });
  }
};
