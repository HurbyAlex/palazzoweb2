/* ==========================================================================
   Bezobslužný provoz pobytů na vouchery (volá cron /api/cron/fio každých 5 minut)
     1. hosté bez pokoje dostanou volný pokoj
     2. po poledni v den odjezdu se pobyt označí za proběhlý a voucher za uplatněný
     3. e-maily hostům, které neodešly, se zkusí znovu (po chybě za půl hodiny)
     4. připomínka hostovi 1–2 dny před příjezdem
     5. ranní přehled hotelu po 7. hodině: příjezdy dnes a zítra, nové, změněné
        a zrušené termíny, žádosti čekající na potvrzení; bez novinek se neposílá
   Kroky 1 a 2 běží jen při zapnutém automatickém provozu (Pobyty → Nastavení).
   ========================================================================== */
'use strict';

const store = require('./store');
const stays = require('./stays');
const email = require('./email');
const R = require('../js/stay-rules.js');
const { pragueHour } = require('./reminders');

const WAIT = 'stay:mail:wait';
const DIGEST = 'stay:digest';
const DIGEST_HOUR = 7;
const MAX_MAILS = 8;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const dayOf = (now) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(new Date(now));

/* Má ten e-mail ještě smysl? */
const RELEVANT = {
  request: (b) => b.status === 'new',
  confirmed: (b, today) => b.status === 'confirmed' && b.date >= today,
  cancelled: (b) => b.status === 'cancelled',
  reminder: (b, today) => b.status === 'confirmed' && b.date > today
};

/* Co je nového pro hotel od posledního přehledu */
function digest(list, config, since, today) {
  const tomorrow = R.addDays(today, 1);
  const real = list.filter((b) => !b.test);
  const line = (b) => Object.assign({}, b, { roomName: b.room ? stays.roomName(config, b.room) : '' });
  const byDate = (a, b) => a.date.localeCompare(b.date) || a.guest.name.localeCompare(b.guest.name, 'cs');
  const pick = (fn) => real.filter(fn).sort(byDate).map(line);
  return {
    today: pick((b) => stays.isActive(b) && b.date === today),
    tomorrow: pick((b) => stays.isActive(b) && b.date === tomorrow),
    added: pick((b) => b.status === 'confirmed' && b.source === 'web' && b.createdAt > since),
    changed: pick((b) => stays.isActive(b) && b.changedAt > since && b.createdAt <= since),
    cancelled: pick((b) => b.status === 'cancelled' && b.cancelledAt > since && b.createdAt <= since),
    waiting: pick((b) => b.status === 'new'),
    noRoom: pick((b) => stays.isActive(b) && stays.usesRoom(b) && !b.room && b.date >= today)
  };
}

async function run({ now = Date.now(), gap = 600 } = {}) {
  const [config, list] = await Promise.all([stays.getConfig(), stays.listAll()]);
  if (!list.length) return null;
  if ((await store.cmd('SET', 'stay:robot:lock', '1', 'NX', 'EX', 240)) !== 'OK') return { skipped: 'právě běží' };
  const today = dayOf(now), hour = pragueHour(new Date(now));
  const res = {};
  try {
    if (config.auto && list.some((b) => stays.isActive(b) && stays.usesRoom(b) && !b.room && b.date >= today)) {
      const r = await stays.autoAssign({ by: 'automaticky' });
      if (r.assigned) res.assigned = r.assigned;
      if (r.failed.length) res.noRoom = r.failed.length;
    }
    if (config.auto && hour >= 12 && list.some((b) => b.status === 'confirmed' && stays.departure(b) <= today)) res.finished = await stays.finishPast({ by: 'automaticky', today });

    if (!email.isConfigured() || await store.cmd('GET', WAIT)) return res;
    let left = MAX_MAILS;
    const send = async (b, kind) => {
      const m = await stays.mail(b, kind, { by: 'automaticky' });
      left--;
      if (!m.ok) { res.mailError = m.error; await store.cmd('SET', WAIT, '1', 'EX', 1800); left = 0; } else { res[kind] = (res[kind] || 0) + 1; await pause(gap); }
      return m.ok;
    };
    for (const item of (await store.cmd('SMEMBERS', stays.MAIL_FAILED)) || []) {
      if (left <= 0) break;
      const [id, kind] = item.split('|');
      const b = await stays.get(id);
      if (!b || !RELEVANT[kind] || !RELEVANT[kind](b, today)) { await store.cmd('SREM', stays.MAIL_FAILED, item); continue; }
      await send(b, kind);
    }
    if (hour >= 9 && hour < 20) {
      const soon = list.filter((b) => b.status === 'confirmed' && b.guest.email && !b.remindedAt && b.date > today && b.date <= R.addDays(today, 2) && now - Date.parse(b.confirmedAt || b.createdAt) > 20 * 3600e3);
      for (const x of soon) {
        if (left <= 0) break;
        const b = await stays.get(x.id);
        if (!b || b.status !== 'confirmed' || b.remindedAt) continue;
        b.remindedAt = new Date(now).toISOString();               // nejdřív zapsat, ať se neposílá dvakrát
        await stays.save(b);
        await send(b, 'reminder');
      }
    }
    if (hour >= DIGEST_HOUR && left > 0) {
      const last = (await store.getJSON(DIGEST)) || {};
      if (last.day !== today) {
        const fresh = await stays.listAll();
        const d = digest(fresh, config, last.at || new Date(now - 864e5).toISOString(), today);
        const news = ['today', 'tomorrow', 'added', 'changed', 'cancelled'].some((k) => d[k].length) || d.noRoom.length;
        if (news) {
          const n = (c, one, few, many) => `${c} ${c === 1 ? one : c > 1 && c < 5 ? few : many}`;
          const parts = [d.noRoom.length ? 'chybí pokoj' : '', d.today.length ? n(d.today.length, 'příjezd dnes', 'příjezdy dnes', 'příjezdů dnes') : '', d.added.length ? n(d.added.length, 'nová rezervace', 'nové rezervace', 'nových rezervací') : ''].filter(Boolean);
          const subject = 'Pobyty na vouchery: ' + (parts.join(', ') || 'denní přehled');
          try {
            await email.sendEmail({ to: email.notifyAddress(), subject, html: email.stayDigestEmail(d, (process.env.SITE_URL || 'https://www.palazzo-d-este.cz').replace(/\/$/, '') + '/admin#pobyty') });
            res.digest = 'odeslán';
          } catch (e) { res.mailError = e.message.slice(0, 160); await store.cmd('SET', WAIT, '1', 'EX', 1800); return res; }
        }
        await store.setJSON(DIGEST, { day: today, at: new Date(now).toISOString() });
      }
    }
  } finally {
    await store.cmd('DEL', 'stay:robot:lock');
  }
  return Object.keys(res).length ? res : null;
}

module.exports = { run, digest };
