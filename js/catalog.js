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
        short: 'Ubytování a snídaně pro dva, výhled na zámecký park',
        price: 1999,
        regular: 3999
      },
      'wellness-pobyt': {
        name: 'Zámecký wellness pobyt',
        short: 'Ubytování a snídaně pro dva, wellness a pivní lázně',
        price: 3499,
        regular: 6999
      },
      'romantika': {
        name: 'Romantika na zámku',
        short: 'Ubytování, snídaně, romantická večeře, sekt, privátní vířivka a sauna',
        price: 4999,
        regular: 9999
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
