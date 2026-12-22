/* ==========================================================================
   Objednávky přijaté během výpadku databáze
   Když se objednávku nepodaří uložit (např. vyčerpaný tarif Upstash), web ji
   přesto přijme: zákazník dostane QR platbu a hotel e-mail s tlačítkem
   „Doplnit objednávku do administrace“. Odkaz nese celou objednávku
   (zkomprimovanou a podepsanou – nelze ji podvrhnout ani změnit).
   Po obnovení databáze stačí na tlačítko kliknout: objednávka se uloží se
   stejným číslem (VS) a když už platba dorazila, rovnou se spáruje.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const zlib = require('zlib');
const store = require('./store');
const orders = require('./orders');
const fio = require('./fio');

const secret = () => process.env.VOUCHER_LINK_SECRET || process.env.ADMIN_SESSION_SECRET || '';
const mac = (payload) => crypto.createHmac('sha256', secret()).update('restore-order:' + payload).digest('base64url');

function restoreToken(record) {
  if (!secret()) return null;
  const payload = zlib.deflateRawSync(Buffer.from(JSON.stringify(record), 'utf8'), { level: 9 }).toString('base64url');
  return payload + '.' + mac(payload);
}

function readToken(token) {
  const t = String(token || '').trim();
  const i = t.lastIndexOf('.');
  if (!secret() || i < 1) return null;
  const payload = t.slice(0, i);
  const a = Buffer.from(mac(payload));
  const b = Buffer.from(t.slice(i + 1));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(zlib.inflateRawSync(Buffer.from(payload, 'base64url')).toString('utf8')); } catch (e) { return null; }
}

function restoreUrl(siteUrl, record) {
  const token = siteUrl ? restoreToken(record) : null;
  return token ? `${siteUrl.replace(/\/$/, '')}/admin#obnovit=${token}` : null;
}

async function restoreOrder(token, by) {
  const rec = readToken(token);
  if (!rec || !/^\d{10}$/.test(String(rec.number)) || !Array.isArray(rec.items) || !rec.customer) {
    return { ok: false, error: 'Odkaz pro obnovu je neplatný nebo poškozený (zkopírujte ho z e-mailu celý).' };
  }
  const vs = String(rec.number);
  const have = await orders.getOrder(vs);
  if (have) return { ok: true, already: true, number: vs, order: have };
  orders.addHistory(rec, 'Objednávka doplněna do databáze po jejím výpadku (odkaz z e-mailu hotelu)', by);
  const set = await store.cmd('SET', 'order:' + vs, JSON.stringify(rec), 'NX');
  if (set !== 'OK') return { ok: true, already: true, number: vs, order: await orders.getOrder(vs) };
  await store.cmd('ZADD', 'orders', Date.parse(rec.createdAt) || Date.now(), vs);

  // Platba s tímto VS mohla dorazit dřív, než byla objednávka doplněna → spárovat hned
  const paired = [];
  try {
    const raw = (await store.cmd('LRANGE', 'payments:unmatched', 0, -1)) || [];
    for (const r of raw) {
      let tx;
      try { tx = JSON.parse(r); } catch (e) { continue; }
      if (fio.orderRefs(tx).includes(vs)) {
        const p = await fio.pairUnmatched(tx.id, vs, by);
        if (p.ok) paired.push(tx.id);
      }
    }
  } catch (e) {
    console.error('RESTORE_PAIR_FAILED', vs, e.message);
  }
  return { ok: true, number: vs, paired: paired.length, order: await orders.getOrder(vs) };
}

module.exports = { restoreToken, readToken, restoreUrl, restoreOrder };
