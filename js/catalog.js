/* ==========================================================================
   Katalog voucherů – jediné místo s cenami.
   Používá ho web (košík, pokladna) i serverová funkce api/order.js,
   která ceny při objednávce přepočítává. Při změně ceny upravte i texty
   v kartách v index.html (včetně mobilního řádku .card__quick a ceny
   „od …“ v úvodu .hero__price), otázku „Jaké vouchery nabízíte a kolik stojí?“
   v sekci dotazů, strukturovaná data (application/ld+json v hlavičce
   index.html), soubor llms.txt a spusťte „npm run pages“ (stránky pobytů).
   ========================================================================== */
(function (root) {
  'use strict';

  var CATALOG = {
    currency: 'CZK',
    maxQtyPerItem: 20,
    maxLines: 30,
    vouchers: {
      'zamecky-pobyt': {
        name: 'Zámecký pobyt pro dva – 1 noc',
        short: '1 noc pro dva ve stylovém zámeckém pokoji, bohatá snídaně, výhled na zámecký park',
        price: 2499,
        regular: 7499,
        includes: [
          "1 noc pro dvě osoby ve stylovém zámeckém pokoji",
          "Bohatá snídaně pro dvě osoby",
          "Malebný výhled na zámecký park",
          "Bezplatné parkování přímo v areálu hotelu",
          "Neomezené Wi-Fi připojení",
          "Volný vstup do zámeckého parku a zahrad",
          "Kávový a čajový servis na pokoji",
          "Hotelová kosmetika a komfortní vybavení pokoje",
          "Možnost úschovy zavazadel",
          "Možnost dokoupení wellness a relaxačních procedur"
        ]
      },
      'wellness-pobyt': {
        name: 'Zámecký wellness pobyt pro dva – 1 noc',
        short: '1 noc pro dva, bohatá snídaně, procedura v pivních lázních, župany a osušky',
        price: 2999,
        regular: 9999,
        includes: [
          "1 noc pro dvě osoby v elegantním zámeckém pokoji",
          "Bohatá snídaně pro dvě osoby",
          "Malebný výhled na zámecký park",
          "Relaxační procedura v tradičních pivních lázních",
          "Zapůjčení županů, pantoflí a wellness osušek",
          "Kávový a čajový servis na pokoji",
          "Hotelová kosmetika",
          "Volný vstup do zámeckého parku a zahrad",
          "Bezplatné parkování v areálu hotelu",
          "Neomezené Wi-Fi připojení",
          "Možnost dokoupení masáží a dalších wellness procedur"
        ]
      },
      'romantika': {
        name: 'Romantika na zámku – 1 noc',
        short: '1 noc pro dva, snídaně, romantická večeře, sekt a privátní wellness (60 min)',
        price: 4999,
        regular: 12499,
        includes: [
          "1 noc pro dvě osoby v elegantním zámeckém pokoji",
          "Okouzlující výhled na zámecký park",
          "Bohatá snídaně pro dvě osoby",
          "Romantická večeře pro dva v zámeckém prostředí",
          "Láhev sektu pro zpříjemnění společných chvil",
          "Privátní wellness s vířivkou a saunou pouze pro vás dva (60 min)",
          "Romantická atmosféra při svíčkách",
          "Komfortní župany, pantofle a wellness osušky",
          "Kávový a čajový servis na pokoji",
          "Hotelová kosmetika",
          "Volný vstup do zámeckého parku a zahrad",
          "Bezplatné parkování v areálu hotelu",
          "Neomezené Wi-Fi připojení",
          "Možnost dokoupení masáží a dalších relaxačních procedur"
        ]
      },
      'hodnotovy': {
        name: 'Hodnotový dárkový voucher',
        short: 'Na služby zámeckého hotelu Palazzo d’Este',
        price: null,
        minAmount: 500,
        maxAmount: 50000,
        step: 100,
        includes: [
          "Lze uplatnit na služby zámeckého hotelu Palazzo d\u2019Este do výše hodnoty voucheru"
        ]
      }
    }
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = CATALOG;
  } else {
    root.PDE_CATALOG = CATALOG;
  }
})(this);
