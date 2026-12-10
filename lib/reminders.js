/* ==========================================================================
   Automatické připomínky nezaplacených objednávek (spouští cron /api/cron/fio)
     1. připomínka zákazníkovi 24 h po objednávce
     2. připomínka 48 h po té předchozí (ruční připomínka z adminu se počítá)
     potom upozornění hotelu (jednou), ať zákazníkovi zavolá
   Posílá se jen 8–20 h pražského času a jen když je kontrola plateb z Fio
   čerstvá a bez chyby – aby připomínka nepřišla někomu, kdo už zaplatil.
   Vypnutí: proměnná AUTO_REMINDERS=off
   ========================================================================== */
'use strict';

const store = require('./store');
const orders = require('./orders');
const email = require('./email');

const H = 3600e3;
const FIRST_AFTER = 24 * H;   // od objednávky
const NEXT_AFTER = 48 * H;    // od poslední připomínky
const HOTEL_AFTER = 48 * H;   // od poslední připomínky, když už odešly 2
const RETRY_AFTER = 2 * H;    // po chybě odeslání
const MAX_REMINDERS = 2;
const MAX_PER_RUN = 10;
const HOURS = [8, 20];

const enabled = () => !/^(off|0|false|ne)$/i.test(process.env.AUTO_REMINDERS || '');

function pragueHour(d = new Date()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Prague', hour: '2-digit', hourCycle: 'h23' }).format(d));
}

/* Co je u objednávky na řadě: 'remind' | 'hotel' | null, a kdy (ms) */
function plan(o) {
  if (o.status !== 'pending' && o.status !== 'partial') return null;
  const n = o.reminders || 0;
  const last = Date.parse(o.remindedAt || '') || 0;
  if (n === 0) return { step: 'remind', at: Date.parse(o.createdAt) + FIRST_AFTER };
  if (n < MAX_REMINDERS) return { step: 'remind', at: last + NEXT_AFTER };
  if (!o.unpaidAlertAt) return { step: 'hotel', at: last + HOTEL_AFTER };
  return null;
}

function due(o, now) {
  const p = plan(o);
  if (!p || now < p.at) return null;
  if (p.step === 'remind' && o.reminderErrorAt && now - Date.parse(o.reminderErrorAt) < RETRY_AFTER) return null;
  return p.step;
}

async function run({ siteUrl, now = Date.now() } = {}) {
  const res = { at: new Date(now).toISOString(), ok: true, reminded: [], hotel: [], failed: [] };
  const skip = async (why) => { res.skipped = why; await store.setJSON('reminders:last', res); return res; };
  if (!enabled()) return skip('vypnuto (AUTO_REMINDERS)');
  if (!email.isConfigured()) return skip('e-maily nejsou aktivní');
  const h = pragueHour(new Date(now));
  if (h < HOURS[0] || h >= HOURS[1]) { res.skipped = 'mimo 8–20 h'; return res; }
  const fioLast = await store.getJSON('fio:last');
  if (!fioLast || !fioLast.ok || now - Date.parse(fioLast.at) > 20 * 60e3) return skip('čeká se na úspěšnou kontrolu plateb z Fio');
  if ((await store.cmd('SET', 'reminders:lock', '1', 'NX', 'EX', 240)) !== 'OK') { res.skipped = 'právě běží'; return res; }
  try {
    const open = (await orders.listOrders(1000)).filter((o) => due(o, now));
    for (const stale of open) {
      if (res.reminded.length + res.hotel.length >= MAX_PER_RUN) break;
      const o = await orders.getOrder(stale.number);   // čerstvá data – mohla mezitím přijít platba
      const step = o && due(o, now);
      if (step === 'remind') {
        const r = await orders.sendPaymentReminder(o, { by: 'automaticky', siteUrl });
        (r.ok ? res.reminded : res.failed).push(o.number);
        if (!r.ok) console.error('REMINDER_FAILED', o.number, r.error);
      } else if (step === 'hotel') {
        o.unpaidAlertAt = new Date(now).toISOString();
        orders.addHistory(o, `Hotel upozorněn: ani po ${o.reminders} připomínkách nezaplaceno – zavolat zákazníkovi`, 'automaticky');
        await orders.saveOrder(o);
        await orders.notifyHotel(`Nezaplacená objednávka ${o.number} – zavolejte zákazníkovi`, email.hotelUnpaidEmail(o));
        res.hotel.push(o.number);
      }
    }
  } finally {
    await store.cmd('DEL', 'reminders:lock');
  }
  await store.setJSON('reminders:last', res);
  return res;
}

module.exports = { enabled, plan, run, pragueHour, FIRST_AFTER, NEXT_AFTER, MAX_REMINDERS };
