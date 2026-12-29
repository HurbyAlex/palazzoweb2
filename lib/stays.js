/* ==========================================================================
   Uplatnění voucherů: žádosti o termín, pokoje a obsazenost
     stay:config            JSON nastavení (spuštěno, pokoje, blokace, limity)
     stay:b:{id}            JSON rezervace
     stays                  ZSET čísel rezervací podle času vytvoření
     stay:v:{kód}           zámek voucheru: jeden voucher = jedna platná rezervace
     stay:n:{pokoj}:{den}   zámek noci v pokoji: jeden pokoj = jeden host
     stay:d:{den}           krátký zámek dne: rezervace na stejný den se počítají jedna po druhé
     stay:mail:failed       e-maily hostům, které neodešly (cron je zkouší znovu, lib/stay-robot.js)
   Stavy rezervace: new (čeká na potvrzení hotelem), confirmed (potvrzeno),
                    done (pobyt proběhl, voucher uplatněn), cancelled (zrušeno)
   Automatický provoz (config.auto, výchozí): rezervace z webu dostane rovnou pokoj
   a je potvrzená. Ručně se potvrzuje jen hodnotový voucher, tam jde o domluvu služeb.
   Pravidla termínů (platnost, svátky, Vánoce) jsou v js/stay-rules.js.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const store = require('./store');
const orders = require('./orders');
const email = require('./email');
const { pragueDay } = require('./http');
const CATALOG = require('../js/catalog.js');
const stayMail = require('./stay-mail');
const R = require('../js/stay-rules.js');

const ROOM_COUNT = 41;           // počet pokojů hotelu; názvy a určení se upravují v administraci
const MAX_NIGHTS = 14;
const LOCK_GRACE = 60e3;         // zámek bez rezervace je po minutě neplatný (přerušené ukládání)
const CONFIG = 'stay:config';
const LIST = 'stays';
const MAIL_FAILED = 'stay:mail:failed';
const bKey = (id) => 'stay:b:' + id;
const vKey = (code) => 'stay:v:' + code;
const nKey = (room, day) => 'stay:n:' + room + ':' + day;

const STATUS_LABELS = { new: 'Čeká na potvrzení', confirmed: 'Potvrzeno', done: 'Pobyt proběhl', cancelled: 'Zrušeno' };
const TYPES = Object.keys(CATALOG.vouchers);
const ROOM_TYPES = TYPES.filter((t) => t !== 'hodnotovy');
const isActive = (b) => b.status === 'new' || b.status === 'confirmed';
const occupies = (b) => b.status !== 'cancelled';

/* Zkušební kódy – fungují jen přihlášené administraci (0 a 1 se ve skutečných kódech nepoužívají) */
const TEST_CODES = { 'PDE-TEST-0001': 'zamecky-pobyt', 'PDE-TEST-0002': 'wellness-pobyt', 'PDE-TEST-0003': 'romantika', 'PDE-TEST-0004': 'hodnotovy' };

/* Chyba určená uživateli; force = administrace ji smí po potvrzení přejít */
class StayError extends Error {
  constructor(message, extra) { super(message); Object.assign(this, { user: true }, extra); }
}

/* ---------- Kód voucheru ---------- */
function normCode(raw) {
  let s = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length === 8 && !s.startsWith('PDE')) s = 'PDE' + s;
  return /^PDE[A-Z0-9]{8}$/.test(s) ? `PDE-${s.slice(3, 7)}-${s.slice(7)}` : '';
}

async function loadVoucher(code, { test } = {}) {
  if (TEST_CODES[code]) {
    if (!test) return null;
    const id = TEST_CODES[code];
    const def = CATALOG.vouchers[id];
    return { code, id, name: id === 'hodnotovy' ? def.name + ' 2 000 Kč' : def.name, short: def.short, value: def.price || 2000, status: 'active', order: '', test: true };
  }
  return orders.getVoucher(code);
}

/* ---------- Nastavení ---------- */
const defaultRooms = () => Array.from({ length: ROOM_COUNT }, (_, i) => ({ id: 'r' + (i + 1), name: 'Pokoj ' + (i + 1), note: '', types: [], active: true }));

async function getConfig() {
  const c = (await store.getJSON(CONFIG)) || {};
  return {
    open: c.open === undefined ? true : Boolean(c.open),            // spuštěno 29. 12. 2026; vypnout jde v administraci
    openFrom: typeof c.openFrom === 'string' ? c.openFrom : R.FROM,  // od tohoto dne spuštěno samo ('' = jen ručně)
    minDays: Number.isInteger(c.minDays) ? c.minDays : 3,
    perDay: Number.isInteger(c.perDay) ? c.perDay : null,
    perType: Object.fromEntries(ROOM_TYPES.map((t) => [t, Number.isInteger((c.perType || {})[t]) ? c.perType[t] : null])),   // nejvýš pobytů daného druhu za den
    auto: c.auto === undefined ? true : Boolean(c.auto),             // pokoj a potvrzení bez zásahu hotelu
    changeDays: c.changeDays === null ? null : Number.isInteger(c.changeDays) ? c.changeDays : 7,   // host mění/ruší termín sám nejpozději X dní předem (null = nikdy)
    rooms: Array.isArray(c.rooms) ? c.rooms : defaultRooms(),
    blocks: Array.isArray(c.blocks) ? c.blocks : []
  };
}
const isOpen = (c, today = pragueDay()) => c.open || Boolean(c.openFrom && today >= c.openFrom);
const saveConfig = (c) => store.setJSON(CONFIG, c);
async function changeConfig(fn) {
  const c = await getConfig();
  await fn(c);
  await saveConfig(c);
  return c;
}

const byName = (a, b) => a.name.localeCompare(b.name, 'cs', { numeric: true });
const cleanTypes = (list) => { const t = ROOM_TYPES.filter((x) => (list || []).includes(x)); return t.length === ROOM_TYPES.length ? [] : t; };   // prázdné = všechny
const newId = (n = 6) => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join('');

/* ---------- Čtení rezervací ---------- */
const get = (id) => store.getJSON(bKey(String(id)));
async function listAll() {
  const ids = (await store.cmd('ZREVRANGE', LIST, 0, -1)) || [];
  const out = [];
  for (let i = 0; i < ids.length; i += 200) {
    const raw = await store.cmd('MGET', ...ids.slice(i, i + 200).map(bKey));
    (raw || []).forEach((r) => { if (r) out.push(JSON.parse(r)); });
  }
  return out;
}

const nightsOf = (b) => Array.from({ length: b.nights || 1 }, (_, i) => R.addDays(b.date, i));
const departure = (b) => R.addDays(b.date, b.nights || 1);
const usesRoom = (b) => Boolean(b.room) || b.type !== 'hodnotovy';

/* ---------- Dostupnost ---------- */
const blockOf = (config, day, room) => config.blocks.find((x) => day >= x.from && day <= x.to && (room ? x.room === room : !x.room)) || null;
const roomFits = (room, type) => type === 'hodnotovy' || !(room.types || []).length || room.types.includes(type);

/* Obsazenost po dnech: { den: [rezervace] } */
function occupancy(list) {
  const days = {};
  for (const b of list) if (occupies(b) && usesRoom(b)) for (const d of nightsOf(b)) (days[d] = days[d] || []).push(b);
  return days;
}

/* Vejde se do hotelu ten den ještě jeden pobyt daného typu? Pokoje mohou být určené
   jen pro některé vouchery, proto se hledá přiřazení všech nepřiřazených hostů (párování). */
function hasRoom(config, taken, day, type) {
  if (config.perDay !== null && taken.length >= config.perDay) return false;
  const max = (config.perType || {})[type];
  if (max != null && taken.filter((b) => b.type === type).length >= max) return false;
  return fitsAll(config, taken, day, taken.filter((b) => !b.room).map((b) => b.type).concat(type));
}
function fitsAll(config, taken, day, guests, without) {
  const used = new Set(taken.filter((b) => b.room).map((b) => b.room));
  const free = config.rooms.filter((r) => r.active && r.id !== without && !used.has(r.id) && !blockOf(config, day, r.id));
  if (guests.length > free.length) return false;
  const owner = {};
  const place = (g, seen) => free.some((r) => {
    if (seen.has(r.id) || !roomFits(r, guests[g])) return false;
    seen.add(r.id);
    if (owner[r.id] === undefined || place(owner[r.id], seen)) { owner[r.id] = g; return true; }
    return false;
  });
  return guests.every((_, g) => place(g, new Set()));
}

/* Proč termín nejde vybrat ('' = jde) */
function dayProblem(day, { config, days, type }) {
  const h = R.holiday(day);
  if (h) return /^12-2[456]$/.test(day.slice(5)) ? 'vanoce' : 'svatek';
  if (blockOf(config, day)) return 'zavreno';
  if (type !== 'hodnotovy' && !hasRoom(config, days[day] || [], day, type)) return 'plno';
  return '';
}

/* Kalendář pro veřejnou stránku: od kdy do kdy a které dny nejdou (s důvodem) */
function calendar({ config, list, type, today = pragueDay() }) {
  const days = occupancy(list);
  const soon = R.addDays(today, config.minDays);
  const from = soon > R.FROM ? soon : R.FROM;
  const off = {};
  for (let d = from; d <= R.TO; d = R.addDays(d, 1)) {
    const p = dayProblem(d, { config, days, type });
    if (p) off[d] = p;
  }
  return { from, to: R.TO, off };
}

/* ---------- Zámky ---------- */
const lockValue = (id) => id + '|' + Date.now();
function readLock(v) { const [id, ts] = String(v || '').split('|'); return { id, fresh: Date.now() - Number(ts) < LOCK_GRACE }; }

async function lockVoucher(code, id) {
  if ((await store.cmd('SET', vKey(code), lockValue(id), 'NX')) === 'OK') return null;
  const lock = readLock(await store.cmd('GET', vKey(code)));
  if (lock.id === id) return null;
  const other = lock.id ? await get(lock.id) : null;
  if (other && other.code === code && occupies(other)) return other;
  if (!other && lock.fresh) return { id: lock.id };
  await store.cmd('SET', vKey(code), lockValue(id));
  return null;
}
async function unlock(keys, id) {
  if (!keys.length) return;
  const held = await store.cmd('MGET', ...keys);
  const mine = keys.filter((k, i) => readLock(held[i]).id === id);
  if (mine.length) await store.cmd('DEL', ...mine);
}

/* Zamkne noci v pokoji; když je některá obsazená, nic nezůstane zamčené a vyhodí chybu */
async function lockNights(room, dates, id, roomName) {
  if (!dates.length) return;
  const r = await store.pipeline(dates.map((d) => ['SET', nKey(room, d), lockValue(id), 'NX']));
  const got = dates.filter((d, i) => r[i] === 'OK');
  for (const d of dates.filter((x, i) => r[i] !== 'OK')) {
    const lock = readLock(await store.cmd('GET', nKey(room, d)));
    if (lock.id === id) continue;
    const other = lock.id ? await get(lock.id) : null;
    const real = other && occupies(other) && other.room === room && nightsOf(other).includes(d);
    if (real || lock.fresh) {
      await unlock(got.map((x) => nKey(room, x)), id);
      throw new StayError(`${roomName || 'Pokoj'} je ${R.format(d)} už obsazený${real ? ' (' + other.guest.name + ')' : ''}.`);
    }
    await store.cmd('SET', nKey(room, d), lockValue(id));
    got.push(d);
  }
}

/* Dvě rezervace na stejný den ve stejnou chvíli: druhá počká, až se první uloží (kvůli limitům a volným pokojům) */
async function withDay(day, id, fn) {
  const key = 'stay:d:' + day, value = lockValue(id);
  for (let i = 0; (await store.cmd('SET', key, value, 'NX', 'EX', 20)) !== 'OK'; i++) {
    if (i >= 40) throw new StayError('Na tento den se právě rezervuje víc lidí najednou. Zkuste to prosím za chvíli znovu.');
    await new Promise((r) => setTimeout(r, 150 + Math.random() * 100));
  }
  try { return await fn(); } finally { if ((await store.cmd('GET', key).catch(() => null)) === value) await store.cmd('DEL', key).catch(() => {}); }
}

/* Vhodné volné pokoje pro rezervaci, nejlepší první: stejný pokoj jako navazující noc téhož hosta,
   pak pokoje určené jen pro tento voucher. Pokoj nesmí vzít místo hostům, kteří ho ještě nemají. */
function roomChoice(config, list, b) {
  const days = occupancy(list.filter((x) => x.id !== b.id));
  const nights = nightsOf(b);
  const who = (x) => (x.guest.email || x.guest.name).toLowerCase();
  const near = list.filter((x) => x.id !== b.id && occupies(x) && x.room && who(x) === who(b) && (departure(x) === b.date || x.date === departure(b))).map((x) => x.room);
  return config.rooms
    .filter((r) => r.active && roomFits(r, b.type) && nights.every((d) => !(days[d] || []).some((x) => x.room === r.id) && !blockOf(config, d, r.id)
      && fitsAll(config, days[d] || [], d, (days[d] || []).filter((x) => !x.room).map((x) => x.type), r.id)))
    .sort((x, y) => near.includes(y.id) - near.includes(x.id) || (y.id === b.room) - (x.id === b.room) || (x.types.length || 9) - (y.types.length || 9) || byName(x, y));
}
/* Zamkne první volný pokoj; vrátí ho, nebo null (nevejde se) */
async function takeRoom(config, list, b, nights = nightsOf(b)) {
  for (const r of roomChoice(config, list, b)) {
    try { await lockNights(r.id, nights, b.id, r.name); return r; } catch (e) { if (!e.user) throw e; }
  }
  return null;
}

/* ---------- Pomocné ---------- */
const oneLine = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const multiLine = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').trim().slice(0, max);
function addHistory(b, text, by) { (b.history = b.history || []).push({ at: new Date().toISOString(), text, by: by || 'systém' }); }
const save = (b) => store.setJSON(bKey(b.id), b);

async function orderNote(b, text, by) {
  if (!b.order || b.test) return;
  try {
    const o = await orders.getOrder(b.order);
    if (!o) return;
    orders.addHistory(o, text, by);
    await orders.saveOrder(o);
  } catch (e) { console.error('STAY_ORDER_NOTE_FAILED', b.id, e.message); }
}

function cleanGuest(g, { needEmail } = {}) {
  const guest = { name: oneLine(g && g.name, 120), email: oneLine(g && g.email, 200).toLowerCase(), phone: oneLine(g && g.phone, 30) };
  if (guest.name.length < 3) throw new StayError('Vyplňte jméno a příjmení.');
  if ((needEmail || guest.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(guest.email)) throw new StayError('Vyplňte platný e-mail.');
  if (guest.phone && !/^\+?[0-9 ()/-]{9,20}$/.test(guest.phone)) throw new StayError('Telefon nemá platný formát.');
  return guest;
}
function cleanNights(n) {
  const v = Number(n || 1);
  if (!Number.isInteger(v) || v < 1 || v > MAX_NIGHTS) throw new StayError('Počet nocí musí být 1–' + MAX_NIGHTS + '.');
  return v;
}

/* Upozornění pro administraci – podmínky voucheru může hotel po potvrzení přejít */
function adminWarnings(b, config, list) {
  const out = [];
  if (b.date < pragueDay()) out.push('termín je v minulosti');
  if (!R.inPeriod(b.date)) out.push('termín je mimo platnost voucherů (1. 7. 2027 – 31. 12. 2028)');
  for (const d of nightsOf(b)) {
    if (R.holiday(d)) out.push(R.format(d) + ' je ' + R.holiday(d) + ' – voucher se podle podmínek uplatnit nedá');
    if (blockOf(config, d)) out.push(R.format(d) + ' máte v nastavení zavřeno');
    if (b.room && blockOf(config, d, b.room)) out.push('pokoj je ' + R.format(d) + ' blokovaný');
  }
  const room = b.room && config.rooms.find((r) => r.id === b.room);
  if (room && !roomFits(room, b.type)) out.push(room.name + ' není určený pro tento typ voucheru');
  if (room && !room.active) out.push(room.name + ' je vypnutý');
  if (!b.room && usesRoom(b) && list) {
    const days = occupancy(list.filter((x) => x.id !== b.id));
    const full = nightsOf(b).filter((d) => !hasRoom(config, days[d] || [], d, b.type));
    if (full.length) out.push('není volný pokoj: ' + full.map(R.format).join(', '));
  }
  return out;
}
function checkWarnings(b, config, list, force) {
  const w = adminWarnings(b, config, list);
  if (w.length && !force) throw new StayError('Pozor: ' + w.join('; ') + '.', { force: true });
}

/* ---------- Ověření voucheru ---------- */
async function checkVoucher(rawCode, { test } = {}) {
  const code = normCode(rawCode);
  if (!code) throw new StayError('Kód voucheru má tvar PDE-XXXX-XXXX. Najdete ho na voucheru i v e-mailu, se kterým voucher přišel.');
  const v = await loadVoucher(code, { test });
  if (!v) throw new StayError('Voucher s tímto kódem jsme nenašli. Zkontrolujte prosím, jestli je kód opsaný přesně. Uplatnit lze jen vouchery zakoupené v e-shopu Palazzo d\'Este.');
  if (v.status === 'used') throw new StayError('Tento voucher už byl uplatněn.', { state: 'used' });
  if (v.status !== 'active') throw new StayError('Tento voucher byl zrušen (storno).', { state: 'cancelled' });
  if (!v.test) {
    // Jen vouchery prodané tímto e-shopem: kód musí být vystavený v databázi a jeho objednávka zaplacená
    const o = v.order ? await orders.getOrder(v.order) : null;
    if (!o || o.status !== 'paid') throw new StayError('Tento voucher teď nejde uplatnit online. Zavolejte nám prosím na +420 777 268 888, rádi to s vámi ověříme.', { state: 'unpaid' });
    const lock = readLock(await store.cmd('GET', vKey(code)));
    const b = lock.id ? await get(lock.id) : null;
    if (b && b.code === code && occupies(b)) throw new StayError('', { state: 'booked', booking: b });
  }
  return v;
}

/* ---------- Vytvoření rezervace ---------- */
const FULL = 'Tento termín se mezitím obsadil. Vyberte prosím jiný den.';
/* Termín vybraný hostem na webu musí být volný v kalendáři */
function checkDay(day, { config, list, type }) {
  const cal = calendar({ config, list, type });
  if (day < cal.from || day > cal.to) throw new StayError('Vybraný termín je mimo období, kdy lze voucher uplatnit.', { state: 'date' });
  const p = cal.off[day];
  if (p) throw new StayError(p === 'plno' ? FULL : 'V tento den voucher uplatnit nelze. Vyberte prosím jiný den.', { state: 'date' });
}

async function create(input, { source = 'web', by = 'host', force = false, test = false, status = 'new' } = {}) {
  const v = await checkVoucher(input.code, { test });
  const web = source === 'web';
  const guest = cleanGuest(input.guest, { needEmail: web });
  if (!R.isDay(input.date)) throw new StayError('Vyberte termín pobytu.');
  const b = {
    id: newId(), code: v.code, type: v.id, voucherName: v.name, voucherValue: v.value, order: v.order || '', test: v.test || undefined,
    date: input.date, nights: web ? 1 : cleanNights(input.nights), room: null, status,
    guest, note: multiLine(input.note, 1000), internal: web ? '' : multiLine(input.internal, 1000),
    source, createdAt: new Date().toISOString(), history: []
  };
  if (!b.test) {
    const other = await lockVoucher(b.code, b.id);
    if (other) throw new StayError('', { state: 'booked', booking: other });
  }
  const mine = b.test ? [] : [vKey(b.code)];
  try {
    await withDay(b.date, b.id, async () => {
      const [config, list] = await Promise.all([getConfig(), listAll()]);
      if (web) checkDay(b.date, { config, list, type: v.id });
      else {
        if (input.room) {
          if (!config.rooms.some((r) => r.id === input.room)) throw new StayError('Pokoj neexistuje.');
          b.room = input.room;
        }
        checkWarnings(b, config, list, force);
        if (b.room) await lockNights(b.room, nightsOf(b), b.id, roomName(config, b.room));
      }
      let auto = null;
      if (config.auto && !b.room && b.type !== 'hodnotovy') {
        auto = await takeRoom(config, list, b);
        if (auto) b.room = auto.id;
        else if (web) throw new StayError(FULL, { state: 'date' });
      }
      if (b.room) nightsOf(b).forEach((d) => mine.push(nKey(b.room, d)));
      if (web && auto) { b.status = 'confirmed'; b.auto = true; }
      if (b.status === 'confirmed') b.confirmedAt = b.createdAt;
      addHistory(b, web ? (b.auto ? 'Termín rezervován na webu' : 'Žádost o termín odeslána z webu') : 'Rezervace zapsána v administraci', by);
      if (auto) addHistory(b, (b.auto ? 'Automaticky potvrzeno, ' : 'Automaticky přiřazen ') + auto.name);
      await store.pipeline([['SET', bKey(b.id), JSON.stringify(b)], ['ZADD', LIST, Date.now(), b.id]]);
    });
  } catch (e) {
    await unlock(mine, b.id).catch(() => {});
    throw e;
  }
  await orderNote(b, `Voucher ${b.code}: ${b.status === 'confirmed' ? 'potvrzený termín' : 'žádost o termín'} ${R.format(b.date)} (rezervace ${b.id})`, by);
  return b;
}
const roomName = (config, id) => (config.rooms.find((r) => r.id === id) || {}).name || '';

/* ---------- Úpravy v administraci ---------- */
async function need(id) {
  const b = await get(id);
  if (!b) throw new StayError('Rezervace nenalezena.');
  return b;
}

/* patch: date, nights, room (null = bez pokoje), guest, note, internal */
async function update(id, patch, { by, force } = {}) {
  const b = await need(id);
  const [config, list] = await Promise.all([getConfig(), listAll()]);
  const next = Object.assign({}, b);
  if (patch.date !== undefined) { if (!R.isDay(patch.date)) throw new StayError('Neplatné datum.'); next.date = patch.date; }
  if (patch.nights !== undefined) next.nights = cleanNights(patch.nights);
  if (patch.room !== undefined) next.room = patch.room || null;
  if (patch.guest !== undefined) next.guest = cleanGuest(patch.guest);
  if (patch.note !== undefined) next.note = multiLine(patch.note, 1000);
  if (patch.internal !== undefined) next.internal = multiLine(patch.internal, 1000);
  if (next.room && !config.rooms.some((r) => r.id === next.room)) throw new StayError('Pokoj neexistuje.');

  const moved = next.date !== b.date || (next.nights || 1) !== (b.nights || 1);
  const roomChanged = next.room !== b.room;
  if (moved || roomChanged) {
    if (!isActive(b)) throw new StayError('Termín a pokoj lze měnit jen u čekající nebo potvrzené rezervace.');
    checkWarnings(next, config, list, force);
    const oldKeys = b.room ? nightsOf(b).map((d) => nKey(b.room, d)) : [];
    const newKeys = next.room ? nightsOf(next).map((d) => nKey(next.room, d)) : [];
    if (next.room) await lockNights(next.room, nightsOf(next).filter((d) => !oldKeys.includes(nKey(next.room, d))), b.id, roomName(config, next.room));
    if (moved) addHistory(next, `Termín změněn z ${R.format(b.date)} (${b.nights || 1} n.) na ${R.format(next.date)} (${next.nights || 1} n.)`, by);
    if (roomChanged) addHistory(next, next.room ? 'Přiřazen ' + roomName(config, next.room) : 'Pokoj odebrán', by);
    await save(next);
    await unlock(oldKeys.filter((k) => !newKeys.includes(k)), b.id);
    if (moved) await orderNote(next, `Voucher ${b.code}: termín změněn na ${R.format(next.date)} (rezervace ${b.id})`, by);
  } else {
    if (JSON.stringify([next.guest, next.note, next.internal]) !== JSON.stringify([b.guest, b.note, b.internal])) addHistory(next, 'Údaje upraveny', by);
    await save(next);
  }
  return next;
}

async function setStatus(id, status, { by, force, reason, note } = {}) {
  const b = await need(id);
  if (!STATUS_LABELS[status]) throw new StayError('Neplatný stav.');
  if (b.status === status) return b;
  const was = b.status;
  const now = new Date().toISOString();

  if (was === 'cancelled') {
    // Obnovení zrušené rezervace: voucher musí být pořád volný; pokoj se přiřadí znovu
    if (status !== 'new' && status !== 'confirmed') throw new StayError('Zrušenou rezervaci nejdřív obnovte.');
    if (!b.test) {
      const v = await orders.getVoucher(b.code);
      if (!v || v.status !== 'active') throw new StayError('Voucher už není aktivní.');
      const [config, list] = await Promise.all([getConfig(), listAll()]);
      checkWarnings(b, config, list, force);
      const other = await lockVoucher(b.code, b.id);
      if (other) throw new StayError('Voucher už má jinou rezervaci' + (other.date ? ' na ' + R.format(other.date) : '') + '.');
    }
    delete b.cancelledAt; delete b.cancelReason; delete b.cancelledBy;
  }

  if (status === 'cancelled') {
    if (was === 'done') throw new StayError('Pobyt už proběhl. Nejdřív ho vraťte mezi potvrzené.');
    const keys = b.room ? nightsOf(b).map((d) => nKey(b.room, d)) : [];
    b.status = status;
    b.room = null;
    b.cancelledAt = now;
    b.cancelledBy = by;
    b.cancelReason = multiLine(reason, 500);
    addHistory(b, 'Rezervace zrušena' + (b.cancelReason ? ': ' + b.cancelReason : ''), by);
    await save(b);
    await unlock(keys.concat(b.test ? [] : [vKey(b.code)]), b.id);
    await orderNote(b, `Voucher ${b.code}: rezervace ${b.id} na ${R.format(b.date)} zrušena`, by);
    return b;
  }

  b.status = status;
  if (status === 'confirmed' && was !== 'done') b.confirmedAt = now;
  if (status === 'done') b.doneAt = now; else delete b.doneAt;
  addHistory(b, status === 'done' ? 'Pobyt proběhl, voucher uplatněn' : was === 'done' ? 'Vráceno mezi potvrzené' : status === 'confirmed' ? 'Termín potvrzen' : 'Vráceno mezi čekající', by);
  await save(b);
  if (!b.test) {
    if (status === 'done') await orders.setVoucherStatus(b.code, 'used', by, `pobyt ${R.format(b.date)}, rezervace ${b.id}${note ? ' – ' + note : ''}`);
    else if (was === 'done') await orders.setVoucherStatus(b.code, 'active', by, `rezervace ${b.id}`);
    else await orderNote(b, `Voucher ${b.code}: termín ${R.format(b.date)} ${status === 'confirmed' ? 'potvrzen' : 'znovu čeká na potvrzení'} (rezervace ${b.id})`, by);
  }
  return b;
}

/* Rozdělí hosty bez pokoje do volných pokojů (nejdřív typy, které mají nejmíň vhodných pokojů) */
async function autoAssign({ from, to, by } = {}) {
  const [config, list] = await Promise.all([getConfig(), listAll()]);
  const today = pragueDay();
  const start = R.isDay(from) && from > today ? from : today;
  const end = R.isDay(to) ? to : R.TO;
  const rooms = config.rooms.filter((r) => r.active).sort((a, b) => (a.types.length || 9) - (b.types.length || 9) || byName(a, b));
  const taken = new Set();
  list.filter((b) => occupies(b) && b.room).forEach((b) => nightsOf(b).forEach((d) => taken.add(b.room + d)));
  const choice = (t) => rooms.filter((r) => roomFits(r, t)).length;
  const todo = list.filter((b) => isActive(b) && !b.room && usesRoom(b) && b.date >= start && b.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date) || choice(a.type) - choice(b.type) || a.createdAt.localeCompare(b.createdAt));
  // Kdo má víc nocí po sobě (víc voucherů), zůstane ve stejném pokoji
  const lastRoom = {};
  const who = (b) => (b.guest.email || b.guest.name).toLowerCase();
  list.filter((b) => occupies(b) && b.room).forEach((b) => { lastRoom[who(b) + departure(b)] = b.room; });
  let done = 0;
  const failed = [];
  for (const b of todo) {
    const days = nightsOf(b);
    const free = rooms.filter((r) => roomFits(r, b.type) && days.every((d) => !taken.has(r.id + d) && !blockOf(config, d, r.id)));
    const same = lastRoom[who(b) + b.date];
    const room = free.find((r) => r.id === same) || free[0];
    if (!room) { failed.push({ id: b.id, name: b.guest.name, date: b.date }); continue; }
    try {
      await lockNights(room.id, days, b.id, room.name);
      b.room = room.id;
      addHistory(b, 'Automaticky přiřazen ' + room.name, by);
      await save(b);
      days.forEach((d) => taken.add(room.id + d));
      lastRoom[who(b) + departure(b)] = room.id;
      done++;
    } catch (e) {
      if (!e.user) throw e;
      failed.push({ id: b.id, name: b.guest.name, date: b.date });
    }
  }
  return { assigned: done, failed };
}

/* Po skončení pobytu: všechny potvrzené s odjezdem do dneška označit za uplatněné */
async function finishPast({ by, today = pragueDay() } = {}) {
  const past = (await listAll()).filter((b) => b.status === 'confirmed' && departure(b) <= today);
  for (const b of past) await setStatus(b.id, 'done', { by });
  return past.length;
}

/* ---------- Host si termín mění nebo ruší sám ---------- */
/* Smí to ještě? (počet dní předem je v nastavení; víc nocí nebo hodnotový voucher řeší hotel) */
function selfService(b, config, today = pragueDay()) {
  if (config.changeDays === null || !isActive(b) || b.type === 'hodnotovy' || (b.nights || 1) !== 1) return false;
  return R.addDays(today, config.changeDays) <= b.date;
}
/* Kalendář pro změnu termínu: bez vlastní rezervace, ta místo neubírá */
const ownCalendar = (b, config, list) => calendar({ config, list: list.filter((x) => x.id !== b.id), type: b.type });

async function guestBooking(rawCode, mailAddr, { test } = {}) {
  let b = null;
  try { await checkVoucher(rawCode, { test }); } catch (e) { if (e.state !== 'booked') throw e; b = e.booking; }
  if (!b && test && TEST_CODES[normCode(rawCode)]) b = (await listAll()).find((x) => x.test && x.code === normCode(rawCode) && isActive(x)) || null;
  if (!b) throw new StayError('K tomuto voucheru teď žádný termín není. Vyberte si ho prosím znovu.', { state: 'free' });
  if (oneLine(mailAddr, 200).toLowerCase() !== b.guest.email) throw new StayError('E-mail se neshoduje s tím, který jste zadali při rezervaci.', { state: 'email' });
  if (!selfService(b, await getConfig())) throw new StayError('Tento termín už online změnit nejde. Zavolejte nám prosím na +420 777 268 888.', { state: 'late' });
  return b;
}
async function guestChange(code, mailAddr, date, opts = {}) {
  const old = await guestBooking(code, mailAddr, opts);
  if (!R.isDay(date)) throw new StayError('Vyberte nový termín.');
  if (date === old.date) throw new StayError('Tento termín už máte rezervovaný. Vyberte prosím jiný den.', { state: 'date' });
  const next = await withDay(date, old.id, async () => {
    const [config, all, b] = await Promise.all([getConfig(), listAll(), need(old.id)]);
    if (!isActive(b) || b.date !== old.date) throw new StayError('Rezervace se mezitím změnila. Načtěte prosím stránku znovu.');
    const list = all.filter((x) => x.id !== b.id);
    checkDay(date, { config, list, type: b.type });
    const n = Object.assign({}, b, { date });
    const oldKeys = b.room ? nightsOf(b).map((d) => nKey(b.room, d)) : [];
    const room = config.auto || b.room ? await takeRoom(config, list, n) : null;
    if (!room && (config.auto || b.room)) throw new StayError(FULL, { state: 'date' });
    n.room = room ? room.id : null;
    if (config.auto && room) { n.status = 'confirmed'; n.auto = true; n.confirmedAt = new Date().toISOString(); } else { n.status = 'new'; delete n.confirmedAt; }
    delete n.remindedAt;
    n.changedAt = new Date().toISOString();
    addHistory(n, `Host změnil termín z ${R.format(b.date)} na ${R.format(date)}` + (room ? ', ' + room.name : ''), 'host');
    await save(n);
    await unlock(oldKeys, b.id);
    return n;
  });
  await orderNote(next, `Voucher ${next.code}: host změnil termín na ${R.format(next.date)} (rezervace ${next.id})`, 'host');
  return next;
}
async function guestCancel(code, mailAddr, opts = {}) {
  const b = await guestBooking(code, mailAddr, opts);
  return setStatus(b.id, 'cancelled', { by: 'host', reason: 'zrušil host na webu' });
}

async function remove(id) {
  const b = await need(id);
  if (b.status !== 'cancelled' && !b.test) throw new StayError('Smazat lze jen zrušenou nebo zkušební rezervaci.');
  const keys = b.room ? nightsOf(b).map((d) => nKey(b.room, d)) : [];
  await store.pipeline([['DEL', bKey(b.id)], ['ZREM', LIST, b.id]]);
  await unlock(keys, b.id);
}

/* Storno objednávky zruší i rezervace jejích voucherů (volá lib/orders.js) */
async function voucherCancelled(code, by) {
  const lock = readLock(await store.cmd('GET', vKey(code)));
  const b = lock.id ? await get(lock.id) : null;
  if (b && b.code === code && isActive(b)) await setStatus(b.id, 'cancelled', { by, reason: 'Objednávka voucheru byla stornována' });
}
async function forVoucher(code) {
  const lock = readLock(await store.cmd('GET', vKey(String(code).toUpperCase().trim())));
  const b = lock.id ? await get(lock.id) : null;
  return b && occupies(b) ? b : null;
}

/* ---------- Pokoje a blokace ---------- */
const roomsAdd = (text) => changeConfig((c) => {
  const lines = String(text || '').split('\n').map((l) => oneLine(l, 200)).filter(Boolean).slice(0, 200);
  if (!lines.length) throw new StayError('Napište název aspoň jednoho pokoje.');
  const have = new Set(c.rooms.map((r) => r.name.toLowerCase()));
  for (const l of lines) {
    const [name, ...note] = l.split(';');
    const n = oneLine(name, 40);
    if (!n || have.has(n.toLowerCase())) throw new StayError(n ? 'Pokoj „' + n + '“ už existuje.' : 'Chybí název pokoje.');
    have.add(n.toLowerCase());
    c.rooms.push({ id: 'r' + newId(5), name: n, note: oneLine(note.join(';'), 120), types: [], active: true });
  }
});
const roomSave = (input) => changeConfig((c) => {
  const r = c.rooms.find((x) => x.id === input.id);
  if (!r) throw new StayError('Pokoj neexistuje.');
  const name = oneLine(input.name, 40);
  if (!name) throw new StayError('Vyplňte název pokoje.');
  if (c.rooms.some((x) => x.id !== r.id && x.name.toLowerCase() === name.toLowerCase())) throw new StayError('Pokoj „' + name + '“ už existuje.');
  const types = ROOM_TYPES.filter((t) => (input.types || []).includes(t));
  if (!types.length) throw new StayError('Zaškrtněte aspoň jeden typ voucheru, nebo pokoj vypněte.');
  Object.assign(r, { name, note: oneLine(input.note, 120), types: cleanTypes(types), active: input.active !== false });
});
const roomDelete = async (id) => {
  const list = await listAll();
  if (list.some((b) => b.room === id && occupies(b))) throw new StayError('V pokoji jsou rezervace. Přesuňte je, nebo pokoj jen vypněte.');
  return changeConfig((c) => { c.rooms = c.rooms.filter((r) => r.id !== id); c.blocks = c.blocks.filter((x) => x.room !== id); });
};
const blockAdd = (input) => changeConfig((c) => {
  const from = input.from; const to = input.to || input.from;
  if (!R.isDay(from) || !R.isDay(to) || to < from) throw new StayError('Zadejte platné datum od–do.');
  if (input.room && !c.rooms.some((r) => r.id === input.room)) throw new StayError('Pokoj neexistuje.');
  c.blocks.push({ id: newId(5), from, to, reason: oneLine(input.reason, 120), room: input.room || '' });
  c.blocks.sort((a, b) => a.from.localeCompare(b.from));
});
const blockDelete = (id) => changeConfig((c) => { c.blocks = c.blocks.filter((x) => x.id !== id); });
const settings = (input) => changeConfig((c) => {
  if (input.openFrom !== undefined) {
    if (input.openFrom && !R.isDay(input.openFrom)) throw new StayError('Zadejte platné datum spuštění.');
    c.openFrom = input.openFrom || '';
  }
  if (input.open !== undefined) {
    c.open = Boolean(input.open);
    if (!c.open && isOpen(c)) c.openFrom = '';   // vypnutí po datu spuštění platí, dokud ho někdo znovu nezapne
  }
  if (input.minDays !== undefined) {
    const n = Number(input.minDays);
    if (!Number.isInteger(n) || n < 0 || n > 90) throw new StayError('Předstih musí být 0–90 dní.');
    c.minDays = n;
  }
  if (input.perDay !== undefined) {
    const n = input.perDay === '' || input.perDay === null ? null : Number(input.perDay);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 500)) throw new StayError('Denní limit musí být celé číslo, nebo prázdný.');
    c.perDay = n;
  }
  if (input.perType !== undefined) {
    for (const t of ROOM_TYPES) {
      const v = (input.perType || {})[t];
      const n = v === '' || v === null || v === undefined ? null : Number(v);
      if (n !== null && (!Number.isInteger(n) || n < 0 || n > 500)) throw new StayError('Denní limit voucheru musí být celé číslo, nebo prázdný.');
      c.perType[t] = n;
    }
  }
  if (input.auto !== undefined) c.auto = Boolean(input.auto);
  if (input.changeDays !== undefined) {
    const n = input.changeDays === '' || input.changeDays === null ? null : Number(input.changeDays);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > 180)) throw new StayError('Změna termínu hostem: zadejte 0–180 dní, nebo pole nechte prázdné.');
    c.changeDays = n;
  }
});

/* ---------- E-maily ---------- */
async function mail(b, kind, { message, by } = {}) {
  if (kind !== 'hotel' && !b.guest.email) return { ok: false, error: 'Host nemá vyplněný e-mail.' };
  if (!email.isConfigured()) return { ok: false, error: 'E-maily nejsou aktivní (chybí RESEND_API_KEY).' };
  const pre = b.test ? '[ZKOUŠKA] ' : '';
  const day = R.format(b.date);
  const site = (process.env.SITE_URL || 'https://www.palazzo-d-este.cz').replace(/\/$/, '');
  const voucherUrl = `${site}/uplatneni-voucheru.html#kod=${encodeURIComponent(b.code)}`;
  const config = await getConfig();
  const manage = selfService(b, config) ? { url: voucherUrl, days: config.changeDays } : null;
  const from = b.mailedDate && b.mailedDate !== b.date ? b.mailedDate : null;   // hostovi jsme už napsali jiný termín
  const T = {
    request: { to: b.guest.email, subject: `Přijali jsme vaši žádost o termín ${day} – Palazzo d'Este`, html: () => email.stayRequestEmail(b, from) },
    confirmed: { to: b.guest.email, subject: `${from ? 'Změna termínu: nově' : 'Potvrzení pobytu'} ${day} – Palazzo d'Este`, html: () => email.stayConfirmedEmail(b, message, manage, from), attachments: () => [stayMail.attachment(b)] },
    cancelled: { to: b.guest.email, subject: `Termín ${day} ${b.confirmedAt || b.cancelledBy === 'host' ? 'je zrušený' : 'nemůžeme potvrdit'} – Palazzo d'Este`, html: () => email.stayCancelledEmail(b, message, voucherUrl) },
    reminder: { to: b.guest.email, subject: `Těšíme se na vás ${day} – Palazzo d'Este`, html: () => email.stayReminderEmail(b, manage) },
    hotel: { to: email.notifyAddress(), subject: `Nová žádost o termín ${day}: ${b.guest.name}`, html: () => email.stayHotelEmail(b, site + '/admin#pobyty') }
  }[kind];
  try {
    await email.sendEmail({ to: T.to, subject: pre + T.subject, html: T.html(), attachments: T.attachments && T.attachments(), replyTo: kind === 'hotel' ? b.guest.email || undefined : email.HOTEL.email });
  } catch (e) {
    console.error('STAY_EMAIL_FAILED', kind, b.id, e.message);
    if (kind !== 'hotel') await store.cmd('SADD', MAIL_FAILED, b.id + '|' + kind).catch(() => {});   // zkusí se znovu z cronu
    return { ok: false, error: e.message.slice(0, 160) };
  }
  if (kind !== 'hotel') {
    await store.cmd('SREM', MAIL_FAILED, b.id + '|' + kind).catch(() => {});
    const fresh = await get(b.id);
    if (fresh) {
      if (kind === 'confirmed' || kind === 'request') fresh.mailedDate = b.date;
      addHistory(fresh, { request: 'Hostovi odesláno přijetí žádosti', confirmed: from ? 'Hostovi odeslána změna termínu' : 'Hostovi odesláno potvrzení termínu', cancelled: 'Hostovi odeslána zpráva o zrušení', reminder: 'Hostovi odeslána připomínka příjezdu' }[kind], by);
      await save(fresh);
    }
  }
  return { ok: true };
}

/* ---------- Přehled „kdo má jaký voucher“ ---------- */
async function voucherOverview() {
  const [vouchers, list] = await Promise.all([orders.listAllVouchers(), orders.listAllOrders()]);
  const byNum = Object.fromEntries(list.map((o) => [o.number, o]));
  return vouchers.map((v) => {
    const o = byNum[v.order] || {};
    const c = o.customer || {};
    return {
      code: v.code, type: v.id, name: v.name, value: v.value, status: v.status, usedAt: v.usedAt, usedNote: v.usedNote, order: v.order, paidAt: o.paidAt,
      recipient: (v.recipientName != null ? v.recipientName : o.recipientName) || '', buyer: c.name || '', email: c.email || '', phone: c.phone || ''
    };
  });
}

module.exports = {
  STATUS_LABELS, TEST_CODES, TYPES, ROOM_COUNT, StayError, normCode, getConfig, isOpen, saveConfig, listAll, get, calendar, checkVoucher, create, update, setStatus,
  selfService, ownCalendar, guestChange, guestCancel, autoAssign, finishPast, remove, voucherCancelled, forVoucher, roomsAdd, roomSave, roomDelete, blockAdd, blockDelete, settings, mail, voucherOverview,
  nightsOf, departure, occupies, isActive, roomName, bKey, vKey, nKey, lockValue, usesRoom, addHistory, save, LIST, CONFIG, MAIL_FAILED
};
