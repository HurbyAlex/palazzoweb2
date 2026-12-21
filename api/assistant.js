/* ==========================================================================
   /api/assistant – AI asistent na webu (Claude od Anthropicu)
   GET  → { enabled } – zda zobrazit tlačítko asistenta
   POST → { reply }   – odpověď na dotaz návštěvníka
   Potřebuje proměnnou prostředí ANTHROPIC_API_KEY (na Vercelu jako Sensitive).
   Bez ní je asistent vypnutý a tlačítko se na webu nezobrazí.
   Volitelně ASSISTANT_MODEL (výchozí claude-opus-5-5).
   Vypnout se dá i v administraci (Redis klíč assistant:off).
   Poslední dotaz z každé zprávy se ukládá bez IP a s ukrytými kontakty
   (lib/assistant-log.js, 90 dní) – v administraci „Dotazy AI“.
   ========================================================================== */
'use strict';

const crypto = require('crypto');
const Anthropic = require('@anthropic-ai/sdk');
const store = require('../lib/store');
const { send, readBody, sameOrigin, clientIp, pragueDay } = require('../lib/http');
const { SYSTEM_PROMPT, PHONE } = require('../lib/assistant-prompt');
const qlog = require('../lib/assistant-log');

const MODEL = process.env.ASSISTANT_MODEL || 'claude-opus-5-5';
const MAX_TURNS = 12;          // kolik posledních zpráv posíláme modelu
const MAX_USER_CHARS = 600;    // délka jednoho dotazu
const MAX_ASSISTANT_CHARS = 2000;
const LIMIT_10MIN = 15;        // dotazů z jedné IP za 10 minut
const LIMIT_DAY_IP = 60;       // dotazů z jedné IP za den
const LIMIT_DAY_ALL = Number(process.env.ASSISTANT_DAILY_LIMIT) || 2000; // pojistka na náklady
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse/i;

const FALLBACK = `Omlouvám se, teď vám nedokážu odpovědět. Zavolejte prosím kolegům na ${PHONE} – rádi vám poradí.`;

let client = null;
function getClient() {
  if (!client) client = new Anthropic({ timeout: 40 * 1000, maxRetries: 1 });
  return client;
}

const hasKey = () => Boolean(process.env.ANTHROPIC_API_KEY);

async function isEnabled() {
  if (!hasKey()) return false;
  if (!store.isConfigured()) return true;
  try { return (await store.cmd('GET', 'assistant:off')) !== '1'; } catch (e) { return true; }
}

/* Zprávy od prohlížeče: jen text, střídání rolí, poslední je dotaz návštěvníka */
function cleanMessages(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const m of list.slice(-MAX_TURNS)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.text !== 'string') continue;
    const text = m.text.replace(/\u0000/g, '').trim().slice(0, m.role === 'user' ? MAX_USER_CHARS : MAX_ASSISTANT_CHARS);
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + text;
    else out.push({ role: m.role, content: text });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (!out.length || out[out.length - 1].role !== 'user') return null;
  return out;
}

async function stat(fields) {
  if (!store.isConfigured()) return;
  const key = 'assistant:stats:' + pragueDay();
  const cmds = Object.entries(fields).map(([f, by]) => ['HINCRBY', key, f, Math.round(by) || 0]);
  cmds.push(['EXPIRE', key, 400 * 86400]);
  try { await store.pipeline(cmds); } catch (e) { /* statistika není kritická */ }
}

/* Ochrana proti zneužití: limit na IP (hash, maže se sám) a celkový denní limit */
async function overLimit(req) {
  if (!store.isConfigured()) return false;
  const ip = crypto.createHash('sha256').update('pde-ai:' + clientIp(req)).digest('hex').slice(0, 24);
  const day = pragueDay();
  const slot = Math.floor(Date.now() / 600000);
  const r = await store.pipeline([
    ['INCR', `assistant:rl:${ip}:${slot}`], ['EXPIRE', `assistant:rl:${ip}:${slot}`, 600],
    ['INCR', `assistant:rl:${ip}:${day}`], ['EXPIRE', `assistant:rl:${ip}:${day}`, 86400],
    ['HINCRBY', 'assistant:stats:' + day, 'requests', 1], ['EXPIRE', 'assistant:stats:' + day, 400 * 86400]
  ]);
  const n = (i) => Number(r[i]) || 0;
  if (n(0) > LIMIT_10MIN || n(2) > LIMIT_DAY_IP) return 'ip';
  if (n(4) > LIMIT_DAY_ALL) return 'all';
  return false;
}

function replyText(msg) {
  return (msg.content || [])
    .filter((b) => b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .trim();
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const enabled = await isEnabled();
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60');
    return res.end(JSON.stringify({ enabled }));
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { ok: false }); }
  if (!sameOrigin(req) || BOT.test(String(req.headers['user-agent'] || ''))) return send(res, 403, { ok: false });
  if (!(await isEnabled())) return send(res, 503, { ok: false, reply: FALLBACK });

  let body;
  try { body = await readBody(req, 32 * 1024); } catch (e) { return send(res, 400, { ok: false }); }
  const messages = cleanMessages(body && body.messages);
  if (!messages) return send(res, 400, { ok: false });

  let limited = false;
  try { limited = await overLimit(req); } catch (e) { limited = false; }
  if (limited) {
    return send(res, 429, {
      ok: false,
      reply: `Teď toho bylo na mě trochu moc. Zkuste to prosím za chvíli, nebo rovnou zavolejte na ${PHONE}.`
    });
  }

  const question = messages[messages.length - 1].content;
  const turn = messages.filter((m) => m.role === 'user').length;
  const log = (reply, outcome) => qlog.logQuestion({ question, reply, outcome, turn, cid: body.cid, page: body.page });

  try {
    const msg = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages
    });
    const u = msg.usage || {};
    const usage = {
      in: u.input_tokens, out: u.output_tokens,
      cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens
    };
    if (msg.stop_reason === 'refusal') {
      await Promise.all([stat({ ...usage, refusals: 1 }), log(FALLBACK, 'refusal')]);
      return send(res, 200, { ok: true, reply: FALLBACK });
    }
    let text = replyText(msg);
    if (msg.stop_reason === 'max_tokens' && text) text += ' …';
    if (!text) {
      await Promise.all([stat({ ...usage, empty: 1 }), log(FALLBACK, 'empty')]);
      return send(res, 200, { ok: true, reply: FALLBACK });
    }
    text = text.slice(0, 3000);
    await Promise.all([stat({ ...usage, answers: 1 }), log(text, 'ok')]);
    return send(res, 200, { ok: true, reply: text });
  } catch (e) {
    let kind = 'errors';
    if (e instanceof Anthropic.RateLimitError) kind = 'err_ratelimit';
    else if (e instanceof Anthropic.AuthenticationError) kind = 'err_auth';
    else if (e instanceof Anthropic.APIError) kind = 'err_api';
    console.error('Asistent – chyba API:', e && e.status, e && e.message);
    await Promise.all([stat({ [kind]: 1 }), log(FALLBACK, 'error')]);
    return send(res, 503, { ok: false, reply: FALLBACK });
  }
};

module.exports.cleanMessages = cleanMessages;
