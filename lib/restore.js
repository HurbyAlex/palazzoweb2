/* Nahrání zálohy e-shopu (soubor zaloha-RRRR-MM-DD.json) do databáze.
   Používá administrace (lib/recover.js) i skript scripts/restore-backup.js.
   Výchozí je bezpečný režim: co už v databázi je, zůstane beze změny (jde spustit opakovaně). */
'use strict';

const store = require('./store');
const stays = require('./stays');

const FORMAT = 'palazzo-backup-1';

async function inChunks(commands, size = 60) {
  const out = [];
  for (let i = 0; i < commands.length; i += size) out.push(...await store.pipeline(commands.slice(i, i + size)));
  return out;
}
async function sadd(key, members) {
  let n = 0;
  for (let i = 0; i < members.length; i += 500) n += Number(await store.cmd('SADD', key, ...members.slice(i, i + 500))) || 0;
  return n;
}

function check(b) {
  if (!b || b.format !== FORMAT || !Array.isArray(b.orders)) throw new Error('Tohle není záloha e-shopu (chybí format ' + FORMAT + ').');
}

/* Platby do seznamu (nejnovější první), bez těch, které tam už jsou */
async function addPayments(key, list) {
  if (!list.length) return 0;
  const have = new Set(((await store.cmd('LRANGE', key, 0, -1)) || []).map((r) => { try { return String(JSON.parse(r).id); } catch (e) { return ''; } }));
  const fresh = list.filter((p) => !have.has(String(p.id)));
  if (fresh.length) await inChunks(fresh.map((p) => ['RPUSH', key, JSON.stringify(p)]));
  return fresh.length;
}

async function restoreBackup(b, { overwrite = false } = {}) {
  check(b);
  const list = b.orders;
  const vouchers = b.vouchers || [];
  const unmatched = b.unmatchedPayments || [];
  const svetObru = b.svetObruPayments || [];   // platby parku Svět obrů (v adminu skryté)
  // ID zpracovaných pohybů: ze zálohy, a pro jistotu i ze spárovaných a nespárovaných plateb
  const seen = new Set((b.fioSeen || []).map(String));
  list.forEach((o) => (o.payments || []).forEach((p) => p.id && seen.add(String(p.id))));
  unmatched.concat(svetObru).forEach((p) => p.id && seen.add(String(p.id)));

  // nejdřív zpracované platby – kdyby se nahrávání přerušilo, nesmí se žádná započítat podruhé
  if (seen.size) await sadd('fio:seen', [...seen]);
  const set = (key, value) => (overwrite ? ['SET', key, JSON.stringify(value)] : ['SET', key, JSON.stringify(value), 'NX']);
  const v = await inChunks(vouchers.map((x) => set('voucher:' + x.code, x)));
  if (vouchers.length) await sadd('vouchers', vouchers.map((x) => x.code));
  const o = await inChunks(list.map((x) => set('order:' + x.number, x)));
  if (list.length) await inChunks(list.map((x) => ['ZADD', 'orders', Date.parse(x.createdAt) || Date.now(), x.number]));
  const u = await addPayments('payments:unmatched', unmatched);
  const s = await addPayments('payments:svetobru', svetObru);
  if ((b.marketingOptOut || []).length) await sadd('marketing:optout', b.marketingOptOut);

  // Rezervace pobytů, pokoje a jejich zámky (jeden voucher = jedna rezervace, jeden pokoj = jeden host)
  const bookings = b.stays || [];
  if (b.stayConfig) await store.pipeline([set(stays.CONFIG, b.stayConfig)]);
  const st = await inChunks(bookings.map((x) => set(stays.bKey(x.id), x)));
  if (bookings.length) {
    await inChunks(bookings.map((x) => ['ZADD', stays.LIST, Date.parse(x.createdAt) || Date.now(), x.id]));
    // zámky jen k tomu, co je v databázi teď – ta může být novější než záloha
    const locks = [];
    for (const x of (await stays.listAll()).filter((y) => !y.test && stays.occupies(y))) {
      locks.push(['SET', stays.vKey(x.code), stays.lockValue(x.id), 'NX']);
      if (x.room) stays.nightsOf(x).forEach((d) => locks.push(['SET', stays.nKey(x.room, d), stays.lockValue(x.id), 'NX']));
    }
    await inChunks(locks);
  }

  const n = await store.pipeline([['ZCARD', 'orders'], ['SCARD', 'vouchers'], ['LLEN', 'payments:unmatched'], ['SCARD', 'fio:seen']]);
  return {
    generatedAt: b.generatedAt,
    inBackup: { orders: list.length, vouchers: vouchers.length, unmatched: unmatched.length, svetObru: svetObru.length, seen: seen.size, stays: bookings.length },
    added: { orders: o.filter((x) => x === 'OK').length, vouchers: v.filter((x) => x === 'OK').length, unmatched: u, svetObru: s, stays: st.filter((x) => x === 'OK').length },
    inDatabase: { orders: Number(n[0]), vouchers: Number(n[1]), unmatched: Number(n[2]), seen: Number(n[3]) }
  };
}

module.exports = { restoreBackup, check };
