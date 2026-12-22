/* POST /api/admin/recover { step, ... } – naplnění nové databáze (jen po přihlášení)
     scan                 najde poslední zálohu a e-maily odeslané po ní
     backup { id }        načte zálohu z e-mailu (Resend)
     upload { backup }    načte zálohu ze souboru zaloha-*.json
     emails { list }      doplní objednávky, platby a vouchery z e-mailů (nejvýš 15 najednou)
     finish               zapne kontrolu plateb, připomínky a zálohy
     stats                hned zkusí převést starou statistiku z Upstash (jinak to udělá cron od 1. 1. 2027)
   Odpovědi obsahují jen počty a čísla objednávek. */
'use strict';

const { send, readBody, sameOrigin } = require('../../lib/http');
const auth = require('../../lib/auth');
const store = require('../../lib/store');
const recover = require('../../lib/recover');
const migrateStats = require('../../lib/migrate-stats');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { ok: false }); }
  if (!auth.isAuthed(req)) return send(res, 401, { ok: false, error: 'Nepřihlášeno' });
  if (!sameOrigin(req)) return send(res, 403, { ok: false, error: 'Zakázáno' });
  let b;
  try { b = await readBody(req, 4.4 * 1024 * 1024); } catch (e) { return send(res, 400, { ok: false, error: 'Neplatná data' }); }
  try {
    if (store.backend() !== 'supabase') return send(res, 200, { ok: false, error: 'Nová databáze zatím není připojená (chybí proměnná PALAZZO_DB).' });
    if (b.step === 'scan') return send(res, 200, Object.assign({ ok: true, ready: await store.isReady() }, await recover.scan()));
    if (b.step === 'stats') return send(res, 200, Object.assign({ ok: false }, await migrateStats.run({ force: true })));
    if (await store.isReady()) return send(res, 200, { ok: false, error: 'Databáze už je naplněná a běží.' });
    if (b.step === 'backup') return send(res, 200, { ok: true, result: await recover.restoreBackup(await recover.loadBackup(String(b.id || ''))) });
    if (b.step === 'upload') return send(res, 200, { ok: true, result: await recover.restoreBackup(b.backup) });
    if (b.step === 'emails') return send(res, 200, { ok: true, results: await recover.applyEmails(Array.isArray(b.list) ? b.list : []) });
    if (b.step === 'finish') return send(res, 200, await recover.finish());
    return send(res, 400, { ok: false, error: 'Neznámý krok' });
  } catch (e) {
    console.error('RECOVER_FAILED', b && b.step, e.message);
    return send(res, 200, { ok: false, code: e.code === 'key' ? 'key' : undefined, error: e.message.slice(0, 200) });
  }
};
