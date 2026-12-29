/* ==========================================================================
   PDF dárkového voucheru (A4 na šířku, jedna stránka = jeden voucher)
   Design webu: tmavě zelený rám, krémový papír, zelená saténová stuha s mašlí,
   zlatá pečeť, erb a jedlové větvičky. Písma Playfair Display + EB Garamond
   (SIL Open Font License, assets/fonts/OFL.txt).
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const CATALOG = require('../js/catalog.js');

const ASSETS = path.join(__dirname, '..', 'assets');
const read = (p) => fs.readFileSync(path.join(ASSETS, p));
let cache = null;
function assets() {
  if (!cache) {
    cache = {
      display: read('fonts/PlayfairDisplay_400Regular.ttf'),
      displayItalic: read('fonts/PlayfairDisplay_400Regular_Italic.ttf'),
      serif: read('fonts/EBGaramond_400Regular.ttf'),
      serifItalic: read('fonts/EBGaramond_400Regular_Italic.ttf'),
      serifBold: read('fonts/EBGaramond_600SemiBold.ttf'),
      erb: read('voucher/erb-zlaty.png'),
      bow: read('voucher/masle.png'),
      branch: read('voucher/vetev.png')
    };
  }
  return cache;
}

const C = {
  green: '#0c2219',
  greenText: '#173d2e',
  brown: '#4d3912',
  gold: '#a8823c',
  goldText: '#8a6a2c',
  ink: '#33260c',
  muted: '#7a6a4c'
};

const W = 842;
const H = 595;
const CARD = { x: 30, y: 30, w: W - 60, h: H - 60, r: 18 };
const RIB = { x: 118, w: 40 };
const CONTENT_X = 206;
const CONTENT_R = CARD.x + CARD.w - 44;

// Emoji (💗, 🎄…) písma voucheru neumí – v PDF by z nich byl prázdný čtvereček, proto se vynechají
const pdfText = (s) => String(s || '').replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '').replace(/[ \t]{2,}/g, ' ').trim();
const fmtCZK = (n) => new Intl.NumberFormat('cs-CZ').format(n).replace(/\s/g, ' ') + ' Kč';

function displayName(v) {
  if (v.id === 'hodnotovy') return 'Hodnotový voucher';
  const def = CATALOG.vouchers[v.id];
  return ((def && def.name) || v.name || '').replace(/\s+–\s+1 noc$/, '');
}

function drawBackground(doc, a) {
  doc.rect(0, 0, W, H).fill(C.green);
  // jemná zlatá záře v pozadí
  doc.save();
  doc.circle(W - 80, 60, 320).fill(doc.radialGradient(W - 80, 60, 0, W - 80, 60, 320).stop(0, '#c9a45c', 0.22).stop(1, '#c9a45c', 0));
  doc.restore();
  // jedlové větvičky v rozích (pod kartou)
  doc.save();
  doc.rotate(28, { origin: [70, 40] });
  doc.image(a.branch, -150, -70, { width: 330 });
  doc.restore();
  doc.save();
  doc.rotate(208, { origin: [W - 70, H - 40] });
  doc.image(a.branch, W - 290, H - 110, { width: 330 });
  doc.restore();
}

function drawCard(doc) {
  const { x, y, w, h, r } = CARD;
  // stín
  doc.save();
  doc.roundedRect(x + 4, y + 8, w, h, r).fillOpacity(0.35).fill('#000');
  doc.restore();
  // papír
  doc.save();
  doc.roundedRect(x, y, w, h, r).fill(
    doc.linearGradient(x, y, x + w, y + h).stop(0, '#fdf8ea').stop(0.55, '#f6ebd0').stop(1, '#ecdcb4')
  );
  doc.restore();
  // světlý odlesk vlevo nahoře
  doc.save();
  doc.roundedRect(x, y, w, h, r).clip();
  doc.circle(x + 260, y + 40, 300).fill(doc.radialGradient(x + 260, y + 40, 0, x + 260, y + 40, 300).stop(0, '#ffffff', 0.55).stop(1, '#ffffff', 0));
  doc.restore();
  // zlaté rámečky
  doc.save();
  doc.roundedRect(x + 11, y + 11, w - 22, h - 22, r - 8).lineWidth(1).strokeColor(C.gold).strokeOpacity(0.75).stroke();
  doc.roundedRect(x + 16, y + 16, w - 32, h - 32, r - 11).lineWidth(0.4).strokeColor(C.gold).strokeOpacity(0.5).stroke();
  doc.restore();
}

function drawRibbon(doc, a) {
  const { x, y, w, h, r } = CARD;
  doc.save();
  doc.roundedRect(x, y, w, h, r).clip();
  // stín stuhy
  doc.rect(RIB.x + 4, y, RIB.w, h).fillOpacity(0.18).fill('#000');
  doc.fillOpacity(1);
  doc.rect(RIB.x, y, RIB.w, h).fill(
    doc.linearGradient(RIB.x, 0, RIB.x + RIB.w, 0)
      .stop(0, '#0a2218').stop(0.28, '#1a4a39').stop(0.5, '#3a7a60').stop(0.72, '#17402f').stop(1, '#081a13')
  );
  // jemné saténové linky
  doc.rect(RIB.x + 9, y, 0.6, h).fillOpacity(0.18).fill('#ffffff');
  doc.rect(RIB.x + RIB.w - 10, y, 0.6, h).fillOpacity(0.12).fill('#ffffff');
  doc.restore();
  // mašle
  const bw = 176;
  doc.image(a.bow, RIB.x + RIB.w / 2 - bw / 2, y - 4, { width: bw });
}

function drawSeal(doc, v) {
  const cx = CONTENT_R - 34;
  const cy = 104;
  const r = 46;
  doc.save();
  doc.circle(cx + 2, cy + 4, r).fillOpacity(0.25).fill('#6e531f');
  doc.restore();
  doc.save();
  doc.circle(cx, cy, r).fill(
    doc.radialGradient(cx - 14, cy - 16, 4, cx, cy, r).stop(0, '#fff3cf').stop(0.35, '#e7c987').stop(0.75, '#c49a4c').stop(1, '#9a7330')
  );
  doc.circle(cx, cy, r - 6).lineWidth(0.7).dash(2.2, { space: 2 }).strokeColor('#5c4417').strokeOpacity(0.6).stroke();
  doc.undash();
  doc.restore();
  doc.save();
  doc.rotate(10, { origin: [cx, cy] });
  const isValue = v.id === 'hodnotovy';
  doc.fillColor('#173d2e');
  doc.font('Serif').fontSize(7.5).text(isValue ? 'HODNOTA' : 'VÁNOCE', cx - r, cy - 20, { width: r * 2, align: 'center', characterSpacing: 2 });
  if (isValue) {
    doc.font('Display').fontSize(v.value >= 10000 ? 13 : 15).text(fmtCZK(v.value), cx - r, cy - 6, { width: r * 2, align: 'center' });
  } else {
    doc.font('Display').fontSize(22).text('2026', cx - r, cy - 9, { width: r * 2, align: 'center' });
  }
  doc.restore();
}

function drawHeader(doc, a) {
  doc.image(a.erb, CONTENT_X, 62, { height: 46 });
  doc.fillColor('#6e531f').font('Display').fontSize(17)
    .text("PALAZZO D'ESTE", CONTENT_X + 48, 68, { characterSpacing: 3.2, lineBreak: false });
  doc.fillColor(C.goldText).font('Serif').fontSize(8.2)
    .text('ZÁMECKÝ HOTEL & WELLNESS  ·  CHLUM U TŘEBONĚ', CONTENT_X + 49, 92, { characterSpacing: 2, lineBreak: false });
}

function bullet(doc, x, y) {
  doc.save();
  doc.rotate(45, { origin: [x, y] });
  doc.rect(x - 1.7, y - 1.7, 3.4, 3.4).fill(C.gold);
  doc.restore();
}

function drawIncludes(doc, items, top, maxBottom) {
  const colW = (CONTENT_R - CONTENT_X - 28) / 2;
  const fontSize = items.length > 12 ? 9.6 : 10.4;
  const gap = items.length > 12 ? 3 : 4;
  doc.font('Serif').fontSize(fontSize);
  const heights = items.map((t) => doc.heightOfString(t, { width: colW - 14 }));
  const total = heights.reduce((s, h) => s + h + gap, 0);
  // rozdělení do dvou sloupců podle výšky
  let acc = 0;
  let split = items.length;
  for (let i = 0; i < items.length; i++) {
    acc += heights[i] + gap;
    if (acc >= total / 2) { split = i + 1; break; }
  }
  if (items.length < 4) split = items.length;
  const cols = [items.slice(0, split), items.slice(split)];
  const colHeights = [heights.slice(0, split), heights.slice(split)];
  let bottom = top;
  cols.forEach((col, ci) => {
    let y = top;
    const x = CONTENT_X + ci * (colW + 28);
    col.forEach((t, i) => {
      if (y + colHeights[ci][i] > maxBottom) return;
      bullet(doc, x + 3, y + fontSize * 0.62);
      doc.fillColor(C.ink).font('Serif').fontSize(fontSize).text(t, x + 14, y, { width: colW - 14 });
      y += colHeights[ci][i] + gap;
    });
    bottom = Math.max(bottom, y);
  });
  return bottom;
}

async function drawFooter(doc, v) {
  const y = 452;
  doc.save();
  doc.moveTo(CONTENT_X, y).lineTo(CONTENT_R, y).lineWidth(0.6).strokeColor(C.gold).strokeOpacity(0.7).stroke();
  doc.restore();

  const label = (t, x, yy) => doc.fillColor(C.goldText).font('Serif').fontSize(7.6).text(t, x, yy, { characterSpacing: 1.8, lineBreak: false });
  label('KÓD VOUCHERU', CONTENT_X, y + 12);
  doc.fillColor(C.ink).font('SerifBold').fontSize(19).text(v.code, CONTENT_X, y + 23, { characterSpacing: 1.6, lineBreak: false });

  const x2 = CONTENT_X + 188;
  label('PLATNOST', x2, y + 12);
  doc.fillColor(C.ink).font('SerifBold').fontSize(12.5).text('1. 7. 2027 – 31. 12. 2028', x2, y + 25, { lineBreak: false });

  const x3 = CONTENT_X + 334;
  label('REZERVACE TERMÍNU', x3, y + 12);
  doc.fillColor(C.ink).font('SerifBold').fontSize(9.4).text('palazzo-d-este.cz/uplatneni-voucheru', x3, y + 23, { lineBreak: false });
  doc.link(x3, y + 21, 164, 14, 'https://www.palazzo-d-este.cz/uplatneni-voucheru');
  doc.font('Serif').fontSize(9.5).text('+420 777 268 888', x3, y + 36, { lineBreak: false });
  doc.text('rezervace@palazzo-d-este.cz', x3, y + 47, { lineBreak: false });

  // QR kód s kódem voucheru (pro recepci)
  const qr = QRCode.create(v.code, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const size = 58;
  const cell = size / n;
  const qx = CONTENT_R - size + 4;
  const qy = y + 8;
  doc.save();
  doc.roundedRect(qx - 4, qy - 4, size + 8, size + 8, 5).fill('#fffdf6');
  doc.fillColor('#2c2521');
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.modules.get(r, c)) doc.rect(qx + c * cell, qy + r * cell, cell + 0.05, cell + 0.05);
    }
  }
  doc.fill();
  doc.restore();

  doc.fillColor(C.muted).font('Serif').fontSize(7.4).text(
    'Voucher je přenosný a lze ho uplatnit jednou. Nelze uplatnit během státních svátků a Vánoc. Termín pobytu dle dostupnosti hotelu – při rezervaci uveďte kód voucheru. ' +
    "Prodávající: Palazzo d'Este Group s.r.o., IČO 23966386, Chlum u Třeboně č. p. 1, 378 04.",
    CONTENT_X, 524, { width: CONTENT_R - CONTENT_X - 74, lineGap: 1 }
  );
}

function drawPage(doc, a, v, order) {
  drawBackground(doc, a);
  drawCard(doc);
  drawRibbon(doc, a);
  drawHeader(doc, a);
  drawSeal(doc, v);

  const def = CATALOG.vouchers[v.id] || {};
  const isValue = v.id === 'hodnotovy';

  doc.fillColor(C.brown).font('Display').fontSize(36)
    .text('DÁRKOVÝ VOUCHER', CONTENT_X, 128, { characterSpacing: 2.6, lineBreak: false });
  doc.fillColor(C.greenText).font('DisplayItalic').fontSize(24)
    .text(displayName(v), CONTENT_X, 172, { width: CONTENT_R - CONTENT_X - 100, lineBreak: false, ellipsis: true });
  doc.fillColor(C.goldText).font('Serif').fontSize(8.6)
    .text(isValue ? 'NA SLUŽBY ZÁMECKÉHO HOTELU V HODNOTĚ' : 'POBYT PRO 2 OSOBY  ·  1 NOC  ·  V CENĚ BALÍČKU:', CONTENT_X, 206, { characterSpacing: 2, lineBreak: false });

  let listBottom;
  if (isValue) {
    doc.fillColor(C.brown).font('Display').fontSize(46).text(fmtCZK(v.value), CONTENT_X, 226, { lineBreak: false });
    doc.fillColor(C.ink).font('Serif').fontSize(11.5).text(
      'Lze uplatnit na služby zámeckého hotelu Palazzo d’Este – ubytování, wellness i gastronomii – do výše hodnoty voucheru.',
      CONTENT_X, 292, { width: CONTENT_R - CONTENT_X - 40 }
    );
    listBottom = doc.y;
  } else {
    listBottom = drawIncludes(doc, def.includes || [], 224, 360);
  }

  // Pro koho
  const forY = Math.max(listBottom + 10, 368);
  // Jméno a věnování: vlastní u voucheru (upravené v administraci), jinak společné z objednávky
  const recipient = pdfText(v.recipientName != null ? v.recipientName : order && order.recipientName);
  const dedication = pdfText(v.dedication != null ? v.dedication : order && order.dedication);
  doc.fillColor(C.goldText).font('Serif').fontSize(8).text('PRO', CONTENT_X, forY + 9, { characterSpacing: 2, lineBreak: false });
  doc.fillColor(C.ink).font('DisplayItalic').fontSize(19)
    .text(recipient || ' ', CONTENT_X + 34, forY, { width: CONTENT_R - CONTENT_X - 34, lineBreak: false, ellipsis: true });
  doc.save();
  doc.moveTo(CONTENT_X + 32, forY + 24).lineTo(CONTENT_R, forY + 24).lineWidth(0.6).strokeColor(C.gold).strokeOpacity(0.8).stroke();
  doc.restore();
  if (dedication) {
    doc.fillColor('#5c4417').font('SerifItalic').fontSize(11.5)
      .text(dedication, CONTENT_X, forY + 32, { width: CONTENT_R - CONTENT_X, height: 440 - (forY + 32), ellipsis: true });
  }
  return drawFooter(doc, v);
}

/**
 * @param {Array<{code,id,name,value}>} vouchers
 * @param {{recipientName?, dedication?, number?}} order
 * @returns {Promise<Buffer>}
 */
function renderVoucherPdf(vouchers, order) {
  const a = assets();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [W, H],
      margin: 0,
      autoFirstPage: false,
      info: { Title: "Dárkový voucher – Palazzo d'Este", Author: "Palazzo d'Este Group s.r.o.", Subject: 'Dárkový voucher' }
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('Display', a.display);
    doc.registerFont('DisplayItalic', a.displayItalic);
    doc.registerFont('Serif', a.serif);
    doc.registerFont('SerifItalic', a.serifItalic);
    doc.registerFont('SerifBold', a.serifBold);
    // obrázky vložit do PDF jen jednou a sdílet je mezi stránkami
    const img = Object.assign({}, a, { erb: doc.openImage(a.erb), bow: doc.openImage(a.bow), branch: doc.openImage(a.branch) });
    (async () => {
      for (const v of vouchers) {
        doc.addPage({ size: [W, H], margin: 0 });
        await drawPage(doc, img, v, order);
      }
      doc.end();
    })().catch(reject);
  });
}

function sampleVoucher(id, amount) {
  const def = CATALOG.vouchers[id] || CATALOG.vouchers['zamecky-pobyt'];
  return {
    code: 'PDE-UKZK-2026',
    id: CATALOG.vouchers[id] ? id : 'zamecky-pobyt',
    name: def.name,
    value: id === 'hodnotovy' ? (amount || 2000) : def.price
  };
}

module.exports = { renderVoucherPdf, sampleVoucher };
