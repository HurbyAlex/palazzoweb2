/* ==========================================================================
   Jednorázový převod staré statistiky z Upstash do Supabase
   Původní databáze (Upstash, tarif zdarma) má do konce prosince 2026 vyčerpaný
   limit příkazů, číst z ní jde až po jeho obnovení. Pravidelná kontrola
   (api/cron/fio.js) to proto od 1. 1. 2027 jednou za hodinu zkusí, a jakmile se
   to povede, převod se už neopakuje.
     m:{den}                 návštěvnost         → přičte se k novým číslům
     assistant:stats:{den}   provoz asistenta    → přičte se
     assistant:topics:{den}  témata dotazů       → přičte se
     assistant:log:{den}     dotazy (90 dní)     → doplní se za novější
   Objednávek, plateb ani voucherů se nedotýká a do Upstash nic nezapisuje.
   Převedené klíče jsou v sadě stats:moved (zapisuje se ve stejné transakci jako
   data), takže ani přerušený převod nic nepřičte dvakrát.
   ========================================================================== */
'use strict';

const store = require('./store');

const START = Date.parse('2027-01-01T00:05:00Z');   // obnovení měsíčního limitu Upstash
const DAYS = ['2026-10-01', '2026-12-31'];           // období, kdy web běžel na Upstash
const STATE = 'stats:migration';
const MOVED = 'stats:moved';
const DAY = 86400;
const HASHES = { 'm:': 400, 'assistant:stats:': 400, 'assistant:topics:': 400 };   // předpona → platnost ve dnech
const LOG = 'assistant:log:';
const LOG_DAYS = 90;
const LOG_MAX = 1000;

function dayList() {
  const out = [];
  for (let t = Date.parse(DAYS[0]); t <= Date.parse(DAYS[1]); t += DAY * 1000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/* Kolik sekund má klíč daného dne ještě platit (stejně, jako kdyby se nepřeváděl) */
const ttl = (day, keepDays, now) => Math.floor((Date.parse(day) + (keepDays + 1) * DAY * 1000 - now) / 1000);

async function readOld(now) {
  const plan = [];
  for (const day of dayList()) {
    for (const p of Object.keys(HASHES)) plan.push({ key: p + day, cmd: ['HGETALL', p + day], ttl: ttl(day, HASHES[p], now) });
    plan.push({ key: LOG + day, cmd: ['LRANGE', LOG + day, 0, LOG_MAX - 1], list: true, ttl: ttl(day, LOG_DAYS, now) });
  }
  const alive = plan.filter((x) => x.ttl > 0);
  const found = [];
  for (let i = 0; i < alive.length; i += 40) {
    const part = alive.slice(i, i + 40);
    const raw = await store.oldPipeline(part.map((x) => x.cmd));
    part.forEach((x, j) => {
      if (x.list) { if ((raw[j] || []).length) found.push(Object.assign({ items: raw[j] }, x)); return; }
      const fields = Object.entries(store.toObject(raw[j])).map(([f, v]) => [f, Math.round(Number(v))]).filter(([, v]) => v);
      if (fields.length) found.push(Object.assign({ fields }, x));
    });
  }
  return found;
}

function writeCommands(x) {
  const cmds = x.list
    ? [['RPUSH', x.key, ...x.items], ['LTRIM', x.key, 0, LOG_MAX - 1]]          // nejnovější jsou první, starší patří na konec
    : x.fields.map(([f, v]) => ['HINCRBY', x.key, f, v]);
  return cmds.concat([['EXPIRE', x.key, x.ttl], ['SADD', MOVED, x.key]]);
}

async function run({ now = Date.now(), force = false } = {}) {
  if (store.backend() !== 'supabase' || !store.hasOld()) return null;
  if (!force && now < START) return null;
  const last = await store.getJSON(STATE);
  if (last && last.ok) return force ? last : null;
  // zámek zároveň drží rozestup mezi pokusy (bez vynucení nejvýš jeden za hodinu)
  if ((await store.cmd('SET', 'stats:lock', '1', 'NX', 'EX', force ? 120 : 3500)) !== 'OK') return force ? { ok: false, error: 'Převod právě běží nebo proběhl před chvílí' } : null;

  const state = { at: new Date(now).toISOString(), ok: false };
  try {
    const found = await readOld(now);                     // nejdřív celé přečíst, pak teprve zapisovat
    const done = new Set((await store.cmd('SMEMBERS', MOVED)) || []);
    const todo = found.filter((x) => !done.has(x.key));
    for (let i = 0; i < todo.length;) {
      const batch = [];
      let size = 0;
      do {
        size += (todo[i].items || todo[i].fields).length;
        batch.push(...writeCommands(todo[i++]));
      } while (i < todo.length && size < 80);
      await store.pipeline(batch);                        // jedno volání = jedna transakce
    }
    const visits = found.filter((x) => x.key.startsWith('m:'));
    const sum = (re) => visits.reduce((s, x) => s + x.fields.reduce((a, [f, v]) => a + (re.test(f) ? v : 0), 0), 0);
    Object.assign(state, {
      ok: true, keys: found.length, moved: todo.length,
      days: visits.length, from: visits.length ? visits[0].key.slice(2) : null, to: visits.length ? visits[visits.length - 1].key.slice(2) : null,
      visits: sum(/^visit:src:/), questions: found.filter((x) => x.list).reduce((s, x) => s + x.items.length, 0)
    });
  } catch (e) {
    state.error = e.message.slice(0, 200);
  }
  await store.setJSON(STATE, state);
  if (force) await store.cmd('DEL', 'stats:lock');
  return state;
}

module.exports = { run, STATE, START };
