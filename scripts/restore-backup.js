#!/usr/bin/env node
/* ==========================================================================
   Obnova dat ze zálohy do (nové) databáze – Supabase nebo Upstash (viz lib/store.js)
     PALAZZO_DB='adresa|klíč|token' node scripts/restore-backup.js zaloha-2026-12-11.json
   Záloha: denní e-mail „Záloha e-shopu…“ nebo tlačítko „Stáhnout zálohu“ v administraci (soubor zaloha-*.json).
   Do databáze, ve které už objednávky jsou, zapisuje jen s přepínačem --force
   (stejné objednávky / vouchery přepíše, ostatní nechá být).
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const store = require(path.join(__dirname, '..', 'lib', 'store'));

const { restoreBackup } = require(path.join(__dirname, '..', 'lib', 'restore'));

(async () => {
  const file = process.argv.find((a, i) => i > 1 && !a.startsWith('--'));
  const force = process.argv.includes('--force');
  if (!file) {
    console.log('Použití: PALAZZO_DB=… (nebo KV_REST_API_URL=… KV_REST_API_TOKEN=…) node scripts/restore-backup.js zaloha-RRRR-MM-DD.json [--force]');
    process.exit(1);
  }
  if (!store.isConfigured()) throw new Error('Chybí PALAZZO_DB (Supabase) nebo KV_REST_API_URL a KV_REST_API_TOKEN (Upstash).');
  const b = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (b.format !== 'palazzo-backup-1' || !Array.isArray(b.orders)) throw new Error('Tohle není záloha e-shopu (chybí format palazzo-backup-1).');

  const existing = Number(await store.cmd('ZCARD', 'orders')) || 0;
  if (existing && !force) {
    throw new Error(`V cílové databázi už je ${existing} objednávek. Pokud opravdu chcete zálohu nahrát do ní, spusťte skript s --force.`);
  }

  const r = await restoreBackup(b, { overwrite: force });
  console.log(`Hotovo. Ze zálohy z ${r.generatedAt}:`);
  console.log(`  objednávky ${r.inBackup.orders} (v databázi teď ${r.inDatabase.orders})`);
  console.log(`  vouchery   ${r.inBackup.vouchers} (v databázi teď ${r.inDatabase.vouchers})`);
  console.log(`  nespárované platby ${r.inBackup.unmatched}, platby Světa obrů ${r.inBackup.svetObru}, zpracované pohyby Fio ${r.inBackup.seen}`);
  if (store.backend() === 'supabase' && !(await store.isReady())) {
    await store.cmd('SET', store.READY_KEY, new Date().toISOString());
    console.log('  Kontrola plateb je od teď zapnutá.');
  }
})().catch((e) => {
  console.error('CHYBA: ' + e.message);
  process.exit(1);
});
