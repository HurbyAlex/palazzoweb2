/* ==========================================================================
   Záznam dotazů z AI asistenta – na co se návštěvníci ptají
   Ukládá se jen poslední dotaz z každé zprávy (bez IP adresy a bez vazby
   na osobu), zkrácená odpověď, téma a náhodné číslo konverzace z prohlížeče.
   E-maily, telefonní čísla a kódy voucherů se před uložením skryjí.
     assistant:log:{den}    – seznam záznamů (JSON), max. 1000 za den, maže se po 90 dnech
     assistant:topics:{den} – počty dotazů podle témat
   ========================================================================== */
'use strict';

const store = require('./store');
const { pragueDay } = require('./http');

const KEEP_DAYS = 90;
const MAX_PER_DAY = 1000;

const TOPICS = {
  duvera: 'Důvěryhodnost a bezpečnost',
  storno: 'Storno a vrácení peněz',
  platba: 'Platba',
  doruceni: 'Doručení voucheru',
  cena: 'Ceny a slevy',
  termin: 'Termíny a rezervace',
  obsah: 'Co je v ceně, hotel a služby',
  kontakt: 'Kontakt, adresa, cesta',
  jine: 'Ostatní'
};

// Pořadí rozhoduje: první shoda vyhrává (text bez diakritiky, malými písmeny)
const RULES = [
  ['duvera', /podvod|bezpecn|duveryhod|duveru|overit|ares|recenz|skutecn|realn|serioz|existuj|legit/],
  ['storno', /storn|vratit|vraceni|vrati|zrusit|zruseni|reklamac|odstoup|refund/],
  ['platba', /zaplat|platb|platit\b|platim|plati se\b|qr\b|prevod|kartou|karta|faktur|splatn|zaloh|ucet\b|uctu\b/],
  ['doruceni', /doruc|prijde|prisel|neprisel|poslat|posle|vytisk|tisk|pdf|kod voucheru|e-?mail/],
  ['cena', /cen[auyeě]?\b|cenik|stoj|sleva|slevu|kc\b|korun|levn|drah|hodnot/],
  ['termin', /termin|datum|kdy\b|kdy |rezerv|volno|volne|obsazen|uplatn|platnost|svatk|silvestr|vanoc|leto|zima|vikend|noc[ií]?\b|prodlouz|plati\b|platny|platnost/],
  ['obsah', /snidan|vecer|obed|wellness|lazn|masaz|bazen|saun|virivk|pokoj|postel|parkov|pes\b|psa\b|psem|zvir|dit[eě]|deti|klimat|wifi|zupan|sekt|restaura|bezbarier/],
  ['kontakt', /adres|kde je|kde se|cesta|dojet|dostanu|vlak|autobus|telefon|kontakt|otevir/]
];

const strip = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function topicOf(text) {
  const t = strip(text);
  for (const [key, re] of RULES) if (re.test(t)) return key;
  return 'jine';
}

/* Skryje kontaktní údaje a kódy, které návštěvník případně napsal do chatu */
function redact(text) {
  return String(text || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[e-mail]')
    .replace(/\bPDE-\d{4}-[A-Z0-9]{3,}\b/gi, '[kód voucheru]')
    .replace(/(?:\+|00)?\d(?:[\s\u00a0().\/-]?\d){7,}/g, '[číslo]')
    .slice(0, 600);
}

const PAGES = ['/', '/o-zamku', '/pokladna', '/obchodni-podminky', '/ochrana-osobnich-udaju', '/reklamace'];
function normPage(p) {
  const path = String(p || '/').split('?')[0].replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  return PAGES.includes(path) ? path : 'jine';
}

/* entry: { question, reply, outcome, turn, cid, page } */
async function logQuestion(entry) {
  if (!store.isConfigured()) return;
  const day = pragueDay();
  const topic = topicOf(entry.question);
  const rec = {
    at: new Date().toISOString(),
    cid: /^[a-z0-9]{6,20}$/.test(String(entry.cid || '')) ? entry.cid : null,
    turn: Math.max(1, Math.min(99, Number(entry.turn) || 1)),
    page: normPage(entry.page),
    topic,
    q: redact(entry.question),
    a: String(entry.reply || '').slice(0, 700),
    outcome: entry.outcome || 'ok',
    // odkázal na telefon jen u skutečné odpovědi (náhradní hláška při chybě telefon obsahuje vždy)
    phone: (entry.outcome || 'ok') === 'ok' && /777[\s\u00a0]?268[\s\u00a0]?888/.test(String(entry.reply || ''))
  };
  const logKey = 'assistant:log:' + day;
  const topicKey = 'assistant:topics:' + day;
  try {
    await store.pipeline([
      ['LPUSH', logKey, JSON.stringify(rec)],
      ['LTRIM', logKey, 0, MAX_PER_DAY - 1],
      ['EXPIRE', logKey, KEEP_DAYS * 86400],
      ['HINCRBY', topicKey, topic, 1],
      ['EXPIRE', topicKey, 400 * 86400]
    ]);
  } catch (e) { /* záznam není kritický */ }
}

/* Pro administraci: záznamy a počty témat za posledních N dní */
async function getLog(days = 30, limit = 400) {
  if (!store.isConfigured()) return { items: [], topics: [], total: 0, days, keepDays: KEEP_DAYS };
  const list = [];
  for (let i = 0; i < days; i++) list.push(pragueDay(new Date(Date.now() - i * 864e5)));
  const cmds = [];
  list.forEach((d) => { cmds.push(['LRANGE', 'assistant:log:' + d, 0, limit - 1]); cmds.push(['HGETALL', 'assistant:topics:' + d]); });
  const raw = await store.pipeline(cmds);
  const items = [];
  const counts = {};
  const counts7 = {};
  list.forEach((d, i) => {
    (raw[i * 2] || []).forEach((r) => { if (items.length < limit) { try { items.push(JSON.parse(r)); } catch (e) { /* vadný záznam */ } } });
    const h = store.toObject(raw[i * 2 + 1]);
    Object.keys(h).forEach((k) => {
      counts[k] = (counts[k] || 0) + Number(h[k] || 0);
      if (i < 7) counts7[k] = (counts7[k] || 0) + Number(h[k] || 0);
    });
  });
  const topics = Object.keys(TOPICS).map((k) => ({ topic: k, label: TOPICS[k], count: counts[k] || 0, week: counts7[k] || 0 }))
    .sort((a, b) => b.count - a.count);
  const total = topics.reduce((s, t) => s + t.count, 0);
  return { items, topics, total, days, keepDays: KEEP_DAYS, labels: TOPICS };
}

module.exports = { TOPICS, topicOf, redact, logQuestion, getLog };
