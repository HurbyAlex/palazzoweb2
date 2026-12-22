/* ==========================================================================
   Úložiště e-shopu – příkazy ve stylu Redis nad jednou ze dvou databází:
   1) Supabase (Postgres) – přednostně, když je nastavená proměnná
        PALAZZO_DB   „adresa|veřejný klíč|tajný klíč“ v jedné hodnotě
      Hodnota je v Supabase v tabulce palazzo.access (sloupec klic). Data jsou
      ve schématu palazzo a web se k nim dostane jen funkcí public.palazzo_kv
      s tajným klíčem (migrace palazzo_eshop_store v projektu Supabase). Bez limitu dotazů.
   2) Upstash Redis přes REST API – původní databáze
        KV_REST_API_URL, KV_REST_API_TOKEN
        (případně UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN)
   ========================================================================== */
'use strict';

const TIMEOUT = 8000;   // když databáze neodpovídá, nesmí čekat objednávka ani administrace

function supabase() {
  const [url, key, token] = String(process.env.PALAZZO_DB || '').trim().replace(/^["']|["']$/g, '').split('|').map((x) => x.trim());
  return url && key && token ? { url: url.replace(/\/$/, ''), key, token } : null;
}

function upstash() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return url && token ? { url, token } : null;
}

const backend = () => (supabase() ? 'supabase' : upstash() ? 'upstash' : null);
const isConfigured = () => Boolean(backend());

async function post(url, headers, body, label) {
  const res = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT)
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(label + ' HTTP ' + res.status + ': ' + JSON.stringify(json).slice(0, 200));
  return json;
}

/* Příkazy najednou -> [{ result } | { error }] */
async function exec(commands) {
  const cmds = commands.map((c) => c.map(String));
  const sb = supabase();
  if (sb) {
    const headers = { apikey: sb.key };
    if (sb.key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + sb.key;   // starší typ klíče
    const json = await post(sb.url + '/rest/v1/rpc/palazzo_kv', headers, { token: sb.token, cmds }, 'Supabase');
    if (!Array.isArray(json)) throw new Error('Supabase: neočekávaná odpověď');
    return json;
  }
  return execUpstash(cmds);
}

async function execUpstash(cmds) {
  const up = upstash();
  if (!up) throw new Error('Databáze není nastavená');
  return post(up.url + '/pipeline', { Authorization: 'Bearer ' + up.token }, cmds, 'Redis');
}

/* Více příkazů najednou: pipeline([['INCR','a'], ['GET','b']]) -> [výsledky] */
async function pipeline(commands) {
  return commands.length ? results(await exec(commands)) : [];
}
const results = (list) => list.map((r) => {
  if (r && r.error) throw new Error('Redis: ' + r.error);
  return r ? r.result : null;
});

/* Původní databáze (Upstash) vedle Supabase – jen pro převod staré statistiky (lib/migrate-stats.js) */
const hasOld = () => Boolean(supabase() && upstash());
async function oldPipeline(commands) {
  return results(await execUpstash(commands.map((c) => c.map(String))));
}

/* Jeden příkaz: cmd('SET', 'klic', 'hodnota') */
async function cmd(...args) {
  return (await pipeline([args]))[0];
}

/* Nová databáze je do načtení původních dat „nepřipravená“: objednávky ukládá,
   ale platby se nekontrolují a nic se neposílá (jinak by zákazníci dostali
   vouchery podruhé a hotel upozornění na stovky starých plateb). Viz lib/recover.js. */
const READY_KEY = 'db:ready';
async function isReady() {
  if (backend() !== 'supabase') return true;
  return Boolean(await cmd('GET', READY_KEY));
}

async function getJSON(key) {
  const v = await cmd('GET', key);
  return v ? JSON.parse(v) : null;
}

async function setJSON(key, value) {
  return cmd('SET', key, JSON.stringify(value));
}

/* HGETALL vrací ploché pole [pole, hodnota, ...] -> objekt */
function toObject(arr) {
  const out = {};
  if (!Array.isArray(arr)) return arr || {};
  for (let i = 0; i < arr.length; i += 2) out[arr[i]] = arr[i + 1];
  return out;
}

/* Srozumitelný popis chyby databáze pro administraci (bez tokenu – ten v chybě nikdy není) */
function describeError(e) {
  const msg = String((e && e.message) || e || '');
  const out = (kind, text) => ({ kind, text, backend: backend(), detail: msg.slice(0, 300) });
  if (/limit exceeded|requests? limit|max (daily|monthly)|budget|quota/i.test(msg) && !/bandwidth/i.test(msg)) {
    return out('limit', 'V Upstash (databáze) došel měsíční/denní limit příkazů podle tarifu.');
  }
  if (/bandwidth/i.test(msg)) return out('limit', 'V Upstash (databáze) došel limit přenesených dat podle tarifu.');
  if (/WRONGPASS|unauthori[sz]ed|HTTP 401|HTTP 403|invalid (api )?token|NOAUTH/i.test(msg)) {
    return out('auth', 'Databáze odmítla přístupový klíč.');
  }
  if (/není nastavená/i.test(msg)) return out('config', 'Databáze není ve Vercelu nastavená (chybí proměnná PALAZZO_DB).');
  if (/OOM|max.*(data|storage) size|memory/i.test(msg)) return out('size', 'Databáze je plná (limit velikosti dat podle tarifu).');
  if (/timeout|aborted|fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network|HTTP 5\d\d/i.test(msg)) {
    return out('network', 'Databáze neodpovídá (výpadek nebo smazaná databáze).');
  }
  return out('other', 'Databáze vrátila chybu.');
}

module.exports = { hasOld, oldPipeline, backend, isConfigured, isReady, READY_KEY, cmd, pipeline, getJSON, setJSON, toObject, describeError };
