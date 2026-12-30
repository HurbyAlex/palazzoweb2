/* ==========================================================================
   Stránky jednotlivých pobytů: zamecky-pobyt-pro-dva.html, wellness-pobyt-pro-dva.html,
   romanticky-pobyt-pro-dva.html. Spuštění: npm run pages

   Ceny bere z js/catalog.js, obsah balíčku a fotky z karet v index.html, hlavičku, patičku
   a košík z o-zamku.html. Po změně kteréhokoli z nich spusťte skript znovu a výsledek uložte
   do repozitáře. Texty níže smí obsahovat jen to, co hotel opravdu nabízí.
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const CATALOG = require('../js/catalog');

const ROOT = path.join(__dirname, '..');
const SITE = 'https://www.palazzo-d-este.cz';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const index = read('index.html');
const shell = read('o-zamku.html');

const PAGES = {
  'zamecky-pobyt': {
    file: 'zamecky-pobyt-pro-dva.html',
    title: 'Pobyt na zámku pro dva se snídaní – dárkový voucher | Palazzo d\'Este',
    desc: (c) => `Noc na zámku pro dva u Třeboně: stylový pokoj, bohatá snídaně, výhled na zámecký park a parkování zdarma. Dárkový voucher za ${c.price}, platí do 31. 12. 2028.`,
    crumb: 'Zámecký pobyt pro dva',
    h1: 'Zámecký pobyt <em>pro dva</em>',
    sub: 'Noc na zámku u Třeboně se snídaní',
    lead: 'Dopřejte si výjimečné chvíle v prostředí, kde se historická elegance snoubí s moderním komfortem.',
    about: [
      'Voucher je na jednu noc pro dvě osoby ve stylovém zámeckém pokoji s výhledem na zámecký park. Ráno na vás čeká bohatá snídaně, v ceně je také parkování v areálu, Wi-Fi a volný vstup do zámeckého parku a zahrad.',
      'Hotel sídlí v barokním zámku z roku 1710 v Chlumu u Třeboně. Okolí láká na výlety, cyklistiku i odpočinek u vody, takže se pobyt dá snadno spojit s objevováním Třeboňska.'
    ],
    faq: [
      ['Je v ceně i wellness?', 'Ne, wellness a relaxační procedury se dají k tomuto pobytu dokoupit. Jestli chcete mít proceduru rovnou v ceně, vyberte Zámecký wellness pobyt pro dva s pivními lázněmi, případně Romantiku na zámku s privátním wellness.'],
      ['Kde se dá zaparkovat?', 'Přímo v areálu hotelu, parkování je zdarma. Adresa je Chlum u Třeboně 1, 378 04 Chlum u Třeboně.']
    ]
  },
  'wellness-pobyt': {
    file: 'wellness-pobyt-pro-dva.html',
    title: 'Wellness pobyt pro dva s pivními lázněmi u Třeboně | Palazzo d\'Este',
    desc: (c) => `Wellness pobyt pro dva na zámku u Třeboně: noc v zámeckém pokoji, snídaně, procedura v pivních lázních, župany a osušky. Dárkový voucher za ${c.price}.`,
    crumb: 'Wellness pobyt pro dva',
    h1: 'Zámecký wellness pobyt <em>pro dva</em>',
    sub: 'S procedurou v pivních lázních',
    lead: 'Nechte se hýčkat v prostředí zámecké noblesy a dopřejte si dokonalou harmonii těla i duše.',
    about: [
      'Voucher je na jednu noc pro dvě osoby v elegantním zámeckém pokoji. V ceně je relaxační procedura v tradičních pivních lázních, bohatá snídaně a zapůjčení županů, pantoflí a wellness osušek.',
      'Masáže a další wellness procedury si můžete přikoupit. Zámecký park a zahrady máte po dobu pobytu volně přístupné a parkování v areálu je zdarma.'
    ],
    faq: [
      ['Jsou pivní lázně opravdu v ceně?', 'Ano. Relaxační procedura v tradičních pivních lázních je součástí ceny voucheru, nic se za ni nedoplácí.'],
      ['Musím si vzít župan a ručníky?', 'Ne. Župany, pantofle i wellness osušky vám po dobu pobytu zapůjčíme, je to v ceně.'],
      ['Dá se přikoupit masáž?', 'Ano, masáže a další wellness procedury lze dokoupit. S výběrem poradí hotel na telefonu +420 777 268 888.']
    ]
  },
  'romantika': {
    file: 'romanticky-pobyt-pro-dva.html',
    title: 'Romantický pobyt na zámku pro dva s večeří a wellness | Palazzo d\'Este',
    desc: (c) => `Romantický pobyt pro dva na zámku u Třeboně: noc, snídaně, romantická večeře, láhev sektu a 60 minut privátního wellness jen pro vás. Dárkový voucher za ${c.price}.`,
    crumb: 'Romantika na zámku',
    h1: 'Romantika <em>na zámku</em>',
    sub: 'Romantický pobyt pro dva s večeří, sektem a privátním wellness',
    lead: 'Prožijte nezapomenutelné chvíle ve dvou. Nechte se unést romantickou atmosférou zámeckých komnat, výjimečnou gastronomií a ničím nerušeným odpočinkem v soukromí.',
    about: [
      'Voucher je na jednu noc pro dvě osoby v elegantním zámeckém pokoji. V ceně je romantická večeře pro dva v zámeckém prostředí, láhev sektu a 60 minut privátního wellness s vířivkou a saunou, které máte jen pro sebe.',
      'Ráno následuje bohatá snídaně. Je to dokonalý dárek k výročí, narozeninám, zásnubám nebo jednoduše z lásky.'
    ],
    faq: [
      ['Budeme mít wellness opravdu jen pro sebe?', 'Ano. Privátní wellness s vířivkou a saunou je na 60 minut vyhrazené pouze pro vás dva a je součástí ceny.'],
      ['Je večeře v ceně?', 'Ano. Romantická večeře pro dva v zámeckém prostředí i láhev sektu jsou součástí ceny, stejně jako snídaně druhý den.'],
      ['K jaké příležitosti se voucher hodí?', 'K výročí, narozeninám, zásnubám nebo jen tak z lásky. Při objednávce vyplníte jméno obdarovaného a věnování, které se na voucher vytiskne.']
    ]
  }
};

const COMPARE = [
  ['Noc pro dva v zámeckém pokoji', 1, 1, 1],
  ['Bohatá snídaně', 1, 1, 1],
  ['Výhled na zámecký park', 1, 1, 1],
  ['Parkování a Wi-Fi zdarma', 1, 1, 1],
  ['Župany, pantofle a osušky', 0, 1, 1],
  ['Procedura v pivních lázních', 0, 1, 0],
  ['Privátní wellness (60 min)', 0, 0, 1],
  ['Romantická večeře pro dva', 0, 0, 1],
  ['Láhev sektu', 0, 0, 1]
];

/* ---------- pomocníci ---------- */
const kc = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Kč';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/* pevné mezery: po jednopísmenných předložkách a spojkách, v datech, cenách a telefonu */
const typo = (s) => s
  .replace(/(^|[\s(>])([aikosuvzAIKOSUVZ]) (?=\S)/g, '$1$2&nbsp;')
  .replace(/(\d)\. (?=\d)/g, '$1.&nbsp;')
  .replace(/(\d) (?=(\d{3}\b|Kč|minut|min\b|noc))/g, '$1&nbsp;');
const text = (s) => typo(esc(s));
const card = (id) => {
  const at = index.indexOf(`data-add="${id}"`);
  const from = index.lastIndexOf('<article', at);
  return index.slice(from, index.indexOf('</article>', at));
};
const cut = (s, a, b) => { const i = s.indexOf(a); if (i < 0) throw new Error('Nenalezeno: ' + a); const j = s.indexOf(b, i); return s.slice(i, j + b.length); };
const icon = (n) => `<svg class="icon"><use href="#i-${n}"/></svg>`;
const buy = (id, cls) => `<button type="button" class="btn ${cls} btn--add" data-add="${id}">${icon('bag')}<span class="btn__label">Vložit do košíku</span><span class="btn__done">Přidáno ✓</span></button>`;

function commonFaq(v) {
  return [
    ['Kolik pobyt stojí?', `Voucher stojí ${kc(v.price)} za dvě osoby a jednu noc (běžná cena ${kc(v.regular)}). Platí se bankovním převodem nebo QR kódem.`],
    ['Kdy se dá pobyt využít a jak si vyberu termín?', 'Pobyty jsou od 1. 7. 2027 do 31. 12. 2028, každý den včetně svátků a Vánoc, dokud je volno. Termín si vyberete online na stránce Uplatnění voucheru: zadáte kód, zvolíte volný den a potvrzení vám přijde e-mailem. Termín si můžete sami změnit nejpozději 7 dní před příjezdem.'],
    ['Můžu voucher někomu darovat?', 'Ano, voucher je přenosný. Přijde vám e-mailem jako PDF připravené k tisku a termín si může rezervovat rovnou obdarovaný.'],
    ['Dá se voucher vrátit?', 'Ano. Platbu za nevyužitý voucher lze stornovat do 31. 12. 2027.']
  ];
}

function jsonLd(id, p, v, faq) {
  const url = `${SITE}/${p.file}`;
  const org = `${SITE}/#organizace`;
  const photos = [...card(id).matchAll(/(?:data-)?src="(img\/karty\/[^"]+)\.webp"/g)].map((m) => `${SITE}/${m[1]}.jpg`);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization', '@id': org, name: 'Palazzo d\'Este Group s.r.o.', url: `${SITE}/`, logo: `${SITE}/img/erb-zlaty.png`,
        telephone: '+420 777 268 888', email: 'rezervace@palazzo-d-este.cz'
      },
      {
        '@type': 'WebPage', '@id': `${url}#stranka`, url, name: p.title, description: p.desc({ price: kc(v.price) }), inLanguage: 'cs',
        isPartOf: { '@id': `${SITE}/#web` }, about: { '@id': `${SITE}/#hotel` }, mainEntity: { '@id': `${SITE}/#voucher-${id}` }, primaryImageOfPage: photos[0]
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Dárkové vouchery', item: `${SITE}/` },
          { '@type': 'ListItem', position: 2, name: p.crumb, item: url }
        ]
      },
      {
        '@type': 'Product', '@id': `${SITE}/#voucher-${id}`, name: `Dárkový voucher – ${v.name}`, url,
        description: `${v.short}. Platí pro pobyty 1. 7. 2027 – 31. 12. 2028.`, image: photos, sku: id, category: 'Dárkové poukazy na pobyt',
        brand: { '@type': 'Brand', name: 'Palazzo d\'Este' },
        additionalProperty: [
          { '@type': 'PropertyValue', name: 'Počet osob', value: '2' },
          { '@type': 'PropertyValue', name: 'Délka pobytu', value: '1 noc' },
          { '@type': 'PropertyValue', name: 'Platnost voucheru', value: '1. 7. 2027 – 31. 12. 2028' },
          { '@type': 'PropertyValue', name: 'V ceně', value: v.includes.filter((x) => !/^Možnost/.test(x)).join(', ') }
        ],
        offers: {
          '@type': 'Offer', url, price: String(v.price), priceCurrency: 'CZK', availability: 'https://schema.org/InStock',
          itemCondition: 'https://schema.org/NewCondition', seller: { '@id': org },
          priceSpecification: { '@type': 'UnitPriceSpecification', priceType: 'https://schema.org/StrikethroughPrice', price: String(v.regular), priceCurrency: 'CZK' },
          hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'CZ', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: 14, returnFees: 'https://schema.org/FreeReturn' },
          shippingDetails: {
            '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: '0', currency: 'CZK' }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'CZ' },
            deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 3, unitCode: 'DAY' }, transitTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 0, unitCode: 'DAY' } }
          }
        }
      },
      { '@type': 'FAQPage', '@id': `${url}#dotazy`, mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }
    ]
  };
}

function head(id, p, v, faq) {
  const url = `${SITE}/${p.file}`;
  const photo = card(id).match(/src="(img\/karty\/[^"]+)\.webp"/)[1];
  const desc = p.desc({ price: kc(v.price) });
  return `<!doctype html>
<!-- Vygenerováno skriptem scripts/build-pages.js (npm run pages). Neupravujte ručně. -->
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(p.title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${url}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta property="og:type" content="product">
  <meta property="og:url" content="${url}">
  <meta property="og:site_name" content="Palazzo d'Este">
  <meta property="og:locale" content="cs_CZ">
  <meta property="og:title" content="${esc(p.crumb)} – dárkový voucher ${kc(v.price)}">
  <meta property="og:description" content="${esc(v.short)}">
  <meta property="og:image" content="${SITE}/${photo}.jpg">
  <meta property="product:price:amount" content="${v.price}">
  <meta property="product:price:currency" content="CZK">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="#0c2219">
  <link rel="icon" href="img/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="fonts/playfair-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" href="fonts/ebgaramond-latin.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="preload" as="image" href="${photo}.webp" type="image/webp" fetchpriority="high">
  <link rel="stylesheet" href="css/style.css">
  <link rel="stylesheet" href="css/pobyt.css">
  <script>document.documentElement.classList.add('js');</script>
  <script type="application/ld+json">
${JSON.stringify(jsonLd(id, p, v, faq), null, 1).replace(/</g, '\\u003c')}
  </script>
</head>
`;
}

function main(id, p, v, faq) {
  const html = card(id);
  const track = cut(html, '<div class="carousel__track">', '</div>').replace(' loading="lazy"', ' fetchpriority="high"');
  const list = cut(html, `id="incl-${id}">`, '</ul>').replace(/^[^>]*>/, '').replace('</ul>', '');
  const off = Math.round((1 - v.price / v.regular) * 100);
  const ids = Object.keys(PAGES);
  const row = ([name, ...has]) => `<tr><th scope="row">${text(name)}</th>${has.map((x, i) => `<td${ids[i] === id ? ' class="is-here"' : ''}>${x ? '<span class="yes" aria-label="v ceně">✓</span>' : '<span class="no" aria-label="není v ceně">–</span>'}</td>`).join('')}</tr>`;
  return `<main id="obsah">

    <section class="pobyt-hero">
      <div class="container pobyt-hero__inner">
        <div class="pobyt-hero__text">
          <nav class="crumbs" aria-label="Drobečková navigace"><a href="index.html#vouchery">Dárkové vouchery</a> <span aria-hidden="true">›</span> <span aria-current="page">${text(p.crumb)}</span></nav>
          <h1>${typo(p.h1)}</h1>
          <p class="pobyt-hero__sub">${text(p.sub)}</p>
          <p class="pobyt-hero__lead">${text(p.lead)}</p>
          <p class="pobyt-price"><strong>${text(kc(v.price))}</strong> <span>za dvě osoby a&nbsp;1&nbsp;noc, běžná cena <s>${text(kc(v.regular))}</s></span></p>
          <div class="pobyt-hero__cta">${buy(id, 'btn--gold')}<a href="uplatneni-voucheru.html" class="btn btn--ghost-gold">Už voucher mám</a></div>
          <ul class="pobyt-trust">
            <li>${icon('calendar')} Pobyty od 1.&nbsp;7.&nbsp;2027 do 31.&nbsp;12.&nbsp;2028</li>
            <li>${icon('mail')} Voucher e-mailem po připsání platby</li>
            <li>${icon('shield')} Storno platby možné do 31.&nbsp;12.&nbsp;2027</li>
          </ul>
        </div>
        <div class="pobyt-hero__media carousel" data-carousel>
          ${track}
          <button type="button" class="carousel__btn carousel__btn--prev" aria-label="Předchozí fotka">${icon('arrow')}</button>
          <button type="button" class="carousel__btn carousel__btn--next" aria-label="Další fotka">${icon('arrow')}</button>
          <div class="carousel__dots" role="group" aria-label="Výběr fotky"></div>
          <span class="card__badge">−${off}&nbsp;%</span>
        </div>
      </div>
    </section>

    <section class="section section--cream">
      <div class="container pobyt-about">
        <div>
          <p class="eyebrow">O pobytu</p>
          <h2>Co vás na zámku <em>čeká</em></h2>
          ${p.about.map((x) => `<p>${text(x)}</p>`).join('\n          ')}
          <dl class="pobyt-facts">
            <div><dt>Pro koho</dt><dd>2 osoby, 1&nbsp;noc</dd></div>
            <div><dt>Příjezd</dt><dd>od 14:00</dd></div>
            <div><dt>Odjezd</dt><dd>do 10:00</dd></div>
            <div><dt>Kde</dt><dd>Chlum u&nbsp;Třeboně&nbsp;1, jižní Čechy</dd></div>
          </dl>
        </div>
        <div class="pobyt-incl">
          <h2>V&nbsp;ceně pobytu</h2>
          <ul class="icon-list">${list}</ul>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="container">
        <header class="section-head">
          <svg class="section-head__bow" aria-hidden="true"><use href="#i-bow"/></svg>
          <h2>Od voucheru <em>k&nbsp;pobytu</em></h2>
        </header>
        <ol class="steps">
          <li class="step"><span class="step__num">1</span><h3>Koupíte voucher</h3><p>Vložíte ho do košíku a&nbsp;zaplatíte převodem nebo QR kódem. Termín teď vybírat nemusíte.</p></li>
          <li class="step"><span class="step__num">2</span><h3>Přijde e-mailem</h3><p>Po připsání platby vám pošleme voucher s&nbsp;unikátním kódem, i&nbsp;jako PDF k&nbsp;tisku.</p></li>
          <li class="step"><span class="step__num">3</span><h3>Vyberete si den</h3><p>Na stránce <a href="uplatneni-voucheru.html">Uplatnění voucheru</a> zadáte kód a&nbsp;zvolíte volný termín.</p></li>
          <li class="step"><span class="step__num">4</span><h3>Přijedete na zámek</h3><p>Potvrzení termínu máte v&nbsp;e-mailu. Pokoj je připravený od 14:00.</p></li>
        </ol>
      </div>
    </section>

    <section class="section section--cream" id="srovnani">
      <div class="container">
        <header class="section-head">
          <svg class="section-head__bow" aria-hidden="true"><use href="#i-bow"/></svg>
          <h2>Který pobyt <em>vybrat</em></h2>
          <p>Všechny jsou pro dva na jednu noc. Liší se tím, co máte rovnou v&nbsp;ceně.</p>
        </header>
        <div class="compare" tabindex="0" role="region" aria-label="Srovnání pobytů">
          <table>
            <thead><tr><th scope="col">V&nbsp;ceně</th>${ids.map((x) => `<th scope="col"${x === id ? ' class="is-here"' : ''}>${x === id ? text(PAGES[x].crumb) : `<a href="${PAGES[x].file}">${text(PAGES[x].crumb)}</a>`}</th>`).join('')}</tr></thead>
            <tbody>
              ${COMPARE.map(row).join('\n              ')}
              <tr class="compare__price"><th scope="row">Cena voucheru</th>${ids.map((x) => `<td${x === id ? ' class="is-here"' : ''}><strong>${text(kc(CATALOG.vouchers[x].price))}</strong></td>`).join('')}</tr>
            </tbody>
          </table>
        </div>
        <div class="pobyt-buy">${buy(id, 'btn--green')}</div>
      </div>
    </section>

    <section class="section" id="dotazy">
      <div class="container">
        <header class="section-head">
          <svg class="section-head__bow" aria-hidden="true"><use href="#i-bow"/></svg>
          <h2>Časté <em>dotazy</em></h2>
        </header>
        <div class="faq">
          ${faq.map(([q, a]) => `<details><summary>${text(q)}</summary><p>${text(a).replace('Uplatnění voucheru:', '<a href="uplatneni-voucheru.html">Uplatnění voucheru</a>:')}</p></details>`).join('\n          ')}
        </div>
      </div>
    </section>

  </main>`;
}

/* ---------- sestavení ---------- */
const bodyStart = shell.indexOf('<body');
const mainStart = shell.indexOf('<main');
const mainEnd = shell.indexOf('</main>') + 7;
let before = shell.slice(bodyStart, mainStart).replace(' aria-current="page"', '');
let after = shell.slice(mainEnd);
if (!after.includes('js/carousel.js')) after = after.replace('<script src="js/main.js" defer></script>', '<script src="js/carousel.js" defer></script>\n  <script src="js/main.js" defer></script>');
/* ikony z úvodní stránky, které v šabloně chybí */
const known = new Set([...before.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
const missing = [...index.matchAll(/<symbol id="([^"]+)".*?<\/symbol>/gs)].filter((m) => !known.has(m[1])).map((m) => m[0]);
if (missing.length) before = before.replace('</defs>', missing.join('\n      ') + '\n    </defs>');

for (const [id, p] of Object.entries(PAGES)) {
  const v = CATALOG.vouchers[id];
  const faq = [...p.faq, ...commonFaq(v)];
  fs.writeFileSync(path.join(ROOT, p.file), head(id, p, v, faq) + before + main(id, p, v, faq) + after);
  console.log('✓', p.file);
}
