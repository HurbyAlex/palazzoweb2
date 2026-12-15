#!/usr/bin/env node
/* ==========================================================================
   Obnova dat ze zálohy do (nové) databáze Upstash Redis
     KV_REST_API_URL=https://… KV_REST_API_TOKEN=… node scripts/restore-backup.js zaloha-2026-12-11.json
   Záloha: denní e-mail „Záloha e-shopu…“ nebo tlačítko „Stáhnout zálohu“ v administraci (soubor zaloha-*.json).
   Do databáze, ve které už objednávky jsou, zapisuje jen s přepínačem --force
   (stejné objednávky / vouchery přepíše, ostatní nechá být).
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const store = require(path.join(__dirname, '..', 'lib', 'store'));

async function inChunks(commands, size = 100) {
  for (let i = 0; i < commands.length; i += size) await store.pipeline(commands.slice(i, i + size));
}

(async () => {
  const file = process.argv.find((a, i) => i > 1 && !a.startsWith('--'));
  const force = process.argv.includes('--force');
  if (!file) {
    console.log('Použití: KV_REST_API_URL=… KV_REST_API_TOKEN=… node scripts/restore-backup.js zaloha-RRRR-MM-DD.json [--force]');
    process.exit(1);
  }
  if (!store.isConfigured()) throw new Error('Chybí KV_REST_API_URL a KV_REST_API_TOKEN (údaje nové databáze z Upstash).');
  const b = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (b.format !== 'palazzo-backup-1' || !Array.isArray(b.orders)) throw new Error('Tohle není záloha e-shopu (chybí format palazzo-backup-1).');

  const existing = Number(await store.cmd('ZCARD', 'orders')) || 0;
  if (existing && !force) {
    throw new Error(`V cílové databázi už je ${existing} objednávek. Pokud opravdu chcete zálohu nahrát do ní, spusťte skript s --force.`);
  }

  const orders = b.orders;
  const vouchers = b.vouchers || [];
  const unmatched = b.unmatchedPayments || [];
  const svetObru = b.svetObruPayments || [];   // platby parku Svět obrů (v adminu skryté)
  // ID zpracovaných pohybů: ze zálohy, a pro jistotu i ze spárovaných a nespárovaných plateb
  const seen = new Set((b.fioSeen || []).map(String));
  orders.forEach((o) => (o.payments || []).forEach((p) => p.id && seen.add(String(p.id))));
  unmatched.forEach((p) => p.id && seen.add(String(p.id)));
  svetObru.forEach((p) => p.id && seen.add(String(p.id)));

  await inChunks(orders.flatMap((o) => [
    ['SET', 'order:' + o.number, JSON.stringify(o)],
    ['ZADD', 'orders', Date.parse(o.createdAt) || Date.now(), o.number]
  ]));
  await inChunks(vouchers.flatMap((v) => [['SET', 'voucher:' + v.code, JSON.stringify(v)], ['SADD', 'vouchers', v.code]]));
  if (unmatched.length) {
    await store.cmd('DEL', 'payments:unmatched');
    await inChunks(unmatched.map((p) => ['RPUSH', 'payments:unmatched', JSON.stringify(p)]));   // pořadí jako v záloze (nejnovější první)
  }
  if (svetObru.length) {
    await store.cmd('DEL', 'payments:svetobru');
    await inChunks(svetObru.map((p) => ['RPUSH', 'payments:svetobru', JSON.stringify(p)]));
  }
  if (seen.size) await inChunks([...seen].map((id) => ['SADD', 'fio:seen', id]));

  const check = await store.pipeline([['ZCARD', 'orders'], ['SCARD', 'vouchers'], ['LLEN', 'payments:unmatched'], ['SCARD', 'fio:seen']]);
  console.log(`Hotovo. Ze zálohy z ${b.generatedAt}:`);
  console.log(`  objednávky ${orders.length} (v databázi teď ${check[0]})`);
  console.log(`  vouchery   ${vouchers.length} (v databázi teď ${check[1]})`);
  console.log(`  nespárované platby ${unmatched.length}, platby Světa obrů ${svetObru.length}, zpracované pohyby Fio ${seen.size}`);
})().catch((e) => {
  console.error('CHYBA: ' + e.message);
  process.exit(1);
});
