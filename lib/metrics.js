/* ==========================================================================
   Anonymní měření návštěvnosti (bez cookies a bez osobních údajů)
   Denní součty v hash m:{RRRR-MM-DD}:
     visit, pv, add, checkout, cform, cfail, order, revenue
     (cform = začal vyplňovat pokladnu, cfail = odeslání s nevyplněným povinným polem)
     visit:src:{zdroj}, order:src:{zdroj}, rev:src:{zdroj}
     visit:camp:{kampaň}, order:camp:{kampaň}, pv:page:{stránka}
   ========================================================================== */
'use strict';

const store = require('./store');
const { pragueDay } = require('./http');

const EVENTS = ['visit', 'pv', 'add', 'checkout', 'cform', 'cfail', 'cyes', 'cno'];
const PAGES = ['/', '/o-zamku', '/pokladna', '/obchodni-podminky', '/ochrana-osobnich-udaju', '/reklamace', '/uplatneni-voucheru',
  '/zamecky-pobyt-pro-dva', '/wellness-pobyt-pro-dva', '/romanticky-pobyt-pro-dva'];
const SOURCE_LABELS = {
  facebook: 'Facebook', instagram: 'Instagram', audience: 'Meta Audience Network (reklamy v aplikacích)',
  messenger: 'Messenger', google: 'Google', seznam: 'Seznam', ai: 'AI asistenti (ChatGPT, Gemini…)', tiktok: 'TikTok',
  youtube: 'YouTube', email: 'E-mail / newsletter', direct: 'Přímý přístup', web: 'Jiný web', other: 'Ostatní'
};

const clean = (s, max) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9_.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max);

function normSource(s) {
  const v = clean(s, 30);
  if (!v) return 'direct';
  if (/^(fb|facebook|meta|facebook\.com|m\.facebook\.com|l\.facebook\.com)$/.test(v)) return 'facebook';
  if (/^(ig|insta|instagram|instagram\.com|l\.instagram\.com)$/.test(v)) return 'instagram';
  // Meta dynamický parametr {{site_source_name}}: an = Audience Network, msg = Messenger
  if (/^(an|audience|audience.network|audience_network)$/.test(v)) return 'audience';
  if (/^(msg|messenger|messenger\.com)$/.test(v)) return 'messenger';
  // AI asistenti (ChatGPT přidává utm_source=chatgpt.com); Gemini dřív než Google
  if (/chatgpt|openai|perplexity|claude|gemini|copilot/.test(v)) return 'ai';
  if (/google/.test(v)) return 'google';
  if (/seznam/.test(v)) return 'seznam';
  if (/tiktok/.test(v)) return 'tiktok';
  if (/youtube|youtu\.be/.test(v)) return 'youtube';
  if (/^(email|e-mail|newsletter|mail|ecomail|mailchimp)$/.test(v)) return 'email';
  if (v === 'direct') return 'direct';
  if (v === 'web') return 'web';
  return Object.prototype.hasOwnProperty.call(SOURCE_LABELS, v) ? v : 'other';
}

function normPage(p) {
  const path = String(p || '/').split('?')[0].replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  return PAGES.includes(path) ? path : 'jine';
}

async function track(event, props = {}) {
  if (!store.isConfigured()) return;
  const day = pragueDay();
  const key = 'm:' + day;
  const src = normSource(props.src);
  const camp = clean(props.camp, 40);
  const cmds = [];
  const inc = (field, by = 1) => cmds.push(['HINCRBY', key, field, Math.round(by)]);

  // Šetříme příkazy databáze (tarif Upstash počítá každý příkaz): celkové součty
  // (visit, pv, order, revenue) se nepočítají zvlášť – getMetrics je sečte z rozpadu podle zdroje/stránky.
  if (event === 'visit') {
    inc('visit:src:' + src);
    if (camp) inc('visit:camp:' + camp);
  } else if (event === 'pv') {
    inc('pv:page:' + normPage(props.page));
  } else if (event === 'add' || event === 'checkout' || event === 'cform' || event === 'cfail') {
    inc(event);
  } else if (event === 'cyes' || event === 'cno') {
    inc(event); // volba v okně cookies (anonymně, jen počet)
  } else if (event === 'order') {
    const revenue = Math.max(0, Math.min(10000000, Number(props.revenue) || 0));
    inc('order:src:' + src);
    inc('rev:src:' + src, revenue);
    if (camp) { inc('order:camp:' + camp); inc('rev:camp:' + camp, revenue); }
  } else {
    return;
  }
  // Platnost klíče stačí nastavit u návštěvy a objednávky (každý den jich je dost)
  if (event === 'visit' || event === 'order') cmds.push(['EXPIRE', key, 400 * 86400]);
  await store.pipeline(cmds);
}

async function getMetrics(days = 30) {
  const list = [];
  for (let i = days - 1; i >= 0; i--) list.push(pragueDay(new Date(Date.now() - i * 864e5)));
  const raw = await store.pipeline(list.map((d) => ['HGETALL', 'm:' + d]));
  const daily = [];
  const sum = { visit: 0, pv: 0, add: 0, checkout: 0, cform: 0, cfail: 0, order: 0, revenue: 0, cyes: 0, cno: 0 };
  const sources = {};
  const campaigns = {};
  const pages = {};
  raw.forEach((r, idx) => {
    const h = store.toObject(r);
    const row = { day: list[idx] };
    // Součty: starší dny mají i pole visit/pv/order/revenue, novější jen rozpad – bereme větší z obou
    const total = { visit: 0, pv: 0, order: 0, revenue: 0 };
    Object.keys(h).forEach((f) => {
      const v = Number(h[f] || 0);
      if (/^visit:src:/.test(f)) total.visit += v;
      else if (/^pv:page:/.test(f)) total.pv += v;
      else if (/^order:src:/.test(f)) total.order += v;
      else if (/^rev:src:/.test(f)) total.revenue += v;
    });
    Object.keys(sum).forEach((k) => {
      row[k] = k in total ? Math.max(Number(h[k] || 0), total[k]) : Number(h[k] || 0);
      sum[k] += row[k];
    });
    daily.push(row);
    Object.keys(h).forEach((f) => {
      const val = Number(h[f] || 0);
      let m;
      if ((m = /^(visit|order|rev):src:(.+)$/.exec(f))) {
        const s = sources[m[2]] = sources[m[2]] || { source: m[2], label: SOURCE_LABELS[m[2]] || m[2], visit: 0, order: 0, rev: 0 };
        s[m[1]] += val;
      } else if ((m = /^(visit|order|rev):camp:(.+)$/.exec(f))) {
        const c = campaigns[m[2]] = campaigns[m[2]] || { campaign: m[2], visit: 0, order: 0, rev: 0 };
        c[m[1]] += val;
      } else if ((m = /^pv:page:(.+)$/.exec(f))) {
        pages[m[1]] = (pages[m[1]] || 0) + val;
      }
    });
  });
  return {
    days,
    sum,
    daily,
    sources: Object.values(sources).sort((a, b) => b.visit - a.visit),
    campaigns: Object.values(campaigns).sort((a, b) => b.visit - a.visit).slice(0, 30),
    pages: Object.entries(pages).map(([page, pv]) => ({ page, pv })).sort((a, b) => b.pv - a.pv)
  };
}

module.exports = { EVENTS, SOURCE_LABELS, normSource, track, getMetrics };
