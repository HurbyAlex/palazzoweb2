/* POST /api/t – anonymní měření návštěvnosti (bez cookies, bez IP adres) */
'use strict';

const { readBody, sameOrigin } = require('../lib/http');
const metrics = require('../lib/metrics');

const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pingdom|monitor/i;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }
  if (!sameOrigin(req) || BOT.test(String(req.headers['user-agent'] || ''))) { res.statusCode = 204; return res.end(); }
  try {
    const b = await readBody(req, 2048);
    const e = String(b.e || '');
    if (metrics.EVENTS.includes(e)) {
      await metrics.track(e, { src: b.src, camp: b.camp, page: b.p });
    }
  } catch (err) {
    console.error('TRACK_FAILED', err.message);
  }
  res.statusCode = 204;
  res.end();
};
