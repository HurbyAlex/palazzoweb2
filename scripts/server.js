#!/usr/bin/env node
/* ==========================================================================
   Samostatný server pro provoz mimo Vercel (VPS, Render, Railway, vlastní počítač…)
     npm install && npm start            (port z proměnné PORT, výchozí 3000)
   – statické stránky + serverové funkce z /api
   – přesměrování, rewrite a hlavičky čte z vercel.json
   – místo Vercel Cronu volá každých 5 minut /api/cron/fio (párování plateb,
     připomínky, denní záloha); potřebuje CRON_SECRET
   Proměnné prostředí jsou stejné jako na Vercelu (README.md) – např. v souboru .env
   načteném správcem procesů, nebo exportované před spuštěním.
   ========================================================================== */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4'
};
// Tyto části repozitáře se ven nikdy neposílají
const PRIVATE = /^\/(lib|scripts|node_modules|api)(\/|$)|^\/\.|^\/(README\.md|package(-lock)?\.json|vercel\.json)$/i;

/* Vzory z vercel.json: přesná cesta, „:param*“ na konci, nebo „(.*)“ */
function matcher(source) {
  let s = source.replace(/\(\.\*\)/g, '\u0001').replace(/\/:\w+\*/g, '\u0002').replace(/:\w+/g, '\u0003');
  s = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  s = s.replace(/\u0001/g, '.*').replace(/\u0002/g, '(?:/.*)?').replace(/\u0003/g, '[^/]+');
  return new RegExp('^' + s + '$');
}
const redirects = (config.redirects || []).map((r) => ({ re: matcher(r.source), to: r.destination, permanent: r.permanent }));
const rewrites = (config.rewrites || []).map((r) => ({ re: matcher(r.source), to: r.destination }));
const headers = (config.headers || []).map((h) => ({ re: matcher(h.source), list: h.headers }));

function serveFile(res, file) {
  fs.stat(file, (err, st) => {
    if (!err && st.isDirectory()) return serveFile(res, path.join(file, 'index.html'));
    if (err) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end('<!doctype html><meta charset="utf-8"><title>Stránka nenalezena</title><p>Stránka nenalezena. <a href="/">Zpět na úvod</a></p>');
    }
    res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Content-Length', st.size);
    fs.createReadStream(file).pipe(res);
  });
}

const handlers = {};
function apiHandler(p) {
  const file = path.join(ROOT, p + '.js');
  if (!file.startsWith(path.join(ROOT, 'api') + path.sep) || !fs.existsSync(file)) return null;
  return handlers[file] || (handlers[file] = require(file));
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.statusCode = 400; return res.end(); }
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (e) { res.statusCode = 400; return res.end(); }
  if (p.includes('\0') || p.split('/').includes('..')) { res.statusCode = 400; return res.end(); }

  for (const h of headers) if (h.re.test(p)) h.list.forEach((x) => res.setHeader(x.key, x.value));

  if (p.startsWith('/api/')) {
    const fn = apiHandler(p);
    if (!fn) { res.statusCode = 404; return res.end(); }
    req.query = Object.fromEntries(url.searchParams);
    return Promise.resolve(fn(req, res)).catch((e) => {
      console.error('API_ERROR', p, e);
      if (!res.headersSent) { res.statusCode = 500; res.end(); }
    });
  }
  for (const r of redirects) {
    if (r.re.test(p)) { res.statusCode = r.permanent ? 308 : 307; res.setHeader('Location', r.to + (r.to.includes('#') ? '' : url.search)); return res.end(); }
  }
  if (PRIVATE.test(p)) { res.statusCode = 404; return res.end(); }
  for (const r of rewrites) if (r.re.test(p)) { p = r.to; break; }
  return serveFile(res, path.join(ROOT, p));
});

server.listen(PORT, () => console.log(`Palazzo web běží na http://localhost:${PORT}`));

/* Náhrada Vercel Cronu */
const cron = (config.crons || []).find((c) => c.path === '/api/cron/fio');
if (cron && process.env.CRON_SECRET && process.env.DISABLE_CRON !== '1') {
  const run = () => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: cron.path, headers: { Authorization: 'Bearer ' + process.env.CRON_SECRET } }, (r) => {
      let body = ''; r.on('data', (d) => (body += d)); r.on('end', () => console.log('CRON', new Date().toISOString(), r.statusCode, body.slice(0, 160)));
    });
    req.on('error', (e) => console.error('CRON_ERROR', e.message));
    req.end();
  };
  setTimeout(run, 10e3);
  setInterval(run, 5 * 60e3);
} else {
  console.log('Cron vypnutý (chybí CRON_SECRET) – platby se nebudou párovat automaticky.');
}
