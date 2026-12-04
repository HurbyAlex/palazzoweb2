/* ==========================================================================
   Katalog voucherů – jediné místo s cenami.
   Používá ho web (košík, pokladna) i serverová funkce api/order.js,
   která ceny při objednávce přepočítává. Při změně ceny upravte i texty
   v kartách v index.html.
   ========================================================================== */
(function (root) {
  'use strict';

  var CATALOG = {
    currency: 'CZK',
    maxQtyPerItem: 20,
    maxLines: 30,
    vouchers: {
      'zamecky-pobyt': {
        name: 'Zámecký pobyt pro dva',
        short: 'Ubytování ve stylovém zámeckém pokoji, bohatá snídaně, výhled na zámecký park',
        price: 2499,
        regular: 7499
      },
      'wellness-pobyt': {
        name: 'Zámecký wellness pobyt pro dva',
        short: 'Ubytování a bohatá snídaně pro dva, procedura v pivních lázních, župany a osušky',
        price: 2999,
        regular: 9999
      },
      'romantika': {
        name: 'Romantika na zámku',
        short: 'Ubytování, snídaně, romantická večeře, sekt a privátní wellness pro dva (60 min)',
        price: 4999,
        regular: 12499
      },
      'hodnotovy': {
        name: 'Hodnotový dárkový voucher',
        short: 'Na služby zámeckého hotelu Palazzo d’Este',
        price: null,
        minAmount: 500,
        maxAmount: 50000,
        step: 100
      }
    }
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = CATALOG;
  } else {
    root.PDE_CATALOG = CATALOG;
  }
})(this);
