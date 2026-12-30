/* ==========================================================================
   IndexNow: oznámí vyhledávačům (Seznam, Bing a přes něj i ChatGPT Search), že se
   změnily stránky webu. Volá cron /api/cron/fio, každá verze se ohlásí jednou.
   Po větší změně obsahu upravte VERSION, případně seznam stránek.
   Klíč je veřejný ze své podstaty: ověřuje se souborem /{KEY}.txt v kořeni webu.
   ========================================================================== */
'use strict';

const store = require('./store');

const HOST = 'www.palazzo-d-este.cz';
const KEY = '5c1e7d0b9f3a4286b7e4d92f60a8c315';
const VERSION = '2026-12-30';
const PAGES = ['', 'zamecky-pobyt-pro-dva.html', 'wellness-pobyt-pro-dva.html', 'romanticky-pobyt-pro-dva.html', 'uplatneni-voucheru.html', 'o-zamku.html'];

async function run() {
  if (process.env.VERCEL_ENV !== 'production' && !process.env.INDEXNOW_API) return null;
  if ((await store.cmd('GET', 'indexnow:done')) === VERSION) return null;
  if ((await store.cmd('SET', 'indexnow:try', '1', 'NX', 'EX', 21600)) !== 'OK') return null;   // po chybě další pokus za 6 hodin
  const r = await fetch(process.env.INDEXNOW_API || 'https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList: PAGES.map((p) => `https://${HOST}/${p}`) }),
    signal: AbortSignal.timeout(6000)
  });
  await store.cmd('SET', 'indexnow:result', `${new Date().toISOString()} ${VERSION} HTTP ${r.status}`);
  if (r.status !== 200 && r.status !== 202) return { error: 'HTTP ' + r.status };
  await store.cmd('SET', 'indexnow:done', VERSION);
  return { sent: PAGES.length };
}

module.exports = { run, KEY, PAGES };
