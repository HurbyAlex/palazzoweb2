/* ==========================================================================
   Úložiště – Upstash Redis přes REST API (bez dalších závislostí)
   Proměnné prostředí přidává integrace Upstash ve Vercelu:
     KV_REST_API_URL, KV_REST_API_TOKEN
   (případně UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN)
   ========================================================================== */
'use strict';

function config() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, '');
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  return { url, token };
}

function isConfigured() {
  const c = config();
  return Boolean(c.url && c.token);
}

async function call(path, body) {
  const c = config();
  if (!c.url || !c.token) throw new Error('Databáze není nastavená');
  const res = await fetch(c.url + path, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error('Redis HTTP ' + res.status + ': ' + JSON.stringify(json).slice(0, 200));
  return json;
}

/* Jeden příkaz: cmd('SET', 'klic', 'hodnota') */
async function cmd(...args) {
  const json = await call('', args.map(String));
  if (json && json.error) throw new Error('Redis: ' + json.error);
  return json ? json.result : null;
}

/* Více příkazů najednou: pipeline([['INCR','a'], ['GET','b']]) -> [výsledky] */
async function pipeline(commands) {
  if (!commands.length) return [];
  const json = await call('/pipeline', commands.map((c) => c.map(String)));
  return json.map((r) => {
    if (r && r.error) throw new Error('Redis: ' + r.error);
    return r ? r.result : null;
  });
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

module.exports = { isConfigured, cmd, pipeline, getJSON, setJSON, toObject };
