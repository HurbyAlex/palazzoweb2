# Palazzo d'Este – Vánoční vouchery 2026

Jednoduchý jednostránkový web pro prodej vánočních pobytových voucherů zámeckého hotelu Palazzo d'Este.
Čisté HTML + CSS + trocha JavaScriptu, bez build kroku a bez rezervačního systému – stačí nahrát soubory na libovolný hosting (FTP, Netlify, GitHub Pages…).

## Struktura

```
index.html                    hlavní stránka (všechny sekce 01–10 + objednávka + kontakt)
obchodni-podminky.html        podstránka – text doplnit
ochrana-osobnich-udaju.html   podstránka – text doplnit
reklamace.html                podstránka – text doplnit
css/style.css                 vzhled (barvy a písma nahoře v :root)
js/main.js                    menu + objednávkový formulář (nastavení nahoře v souboru)
img/                          fotografie + favicon
```

## Fotografie

Dokud nejsou fotky nahrané, zobrazuje se místo nich elegantní barevná plocha s ikonou zámku.
Stačí do složky `img/` nahrát soubory s těmito názvy (JPG, ideálně šířka 1600–2400 px, do ~400 kB):

| Soubor            | Kde se zobrazí                          | Doporučený formát     |
|-------------------|-----------------------------------------|-----------------------|
| `hero.jpg`        | úvodní obrazovka (pozadí, ztmavené)     | na šířku, 2400 × 1400 |
| `zamek.jpg`       | sekce „Místo, kde čas zpomalí“          | na výšku 5:6          |
| `wellness.jpg`    | sekce Wellness & Spa                    | na výšku 5:6          |
| `gastronomie.jpg` | sekce Zámecká gastronomie               | na výšku 5:6          |
| `pokoj-1.jpg`     | Ubytování – velká fotka                 | na šířku              |
| `pokoj-2.jpg`     | Ubytování – detail                      | na výšku / čtverec    |
| `pokoj-3.jpg`     | Ubytování – detail / výhled             | na výšku / čtverec    |
| `lokalita.jpg`    | sekce Lokalita (Třeboňsko)              | na výšku 5:6          |
| `cta.jpg`         | závěrečná výzva (pozadí, ztmavené)      | na šířku, 2400 × 1400 |

## Objednávky (bez rezervačního systému)

Tlačítka „Koupit dárkový voucher“ odskočí na objednávkový formulář a předvyplní vybraný voucher.
Formulář spočítá cenu a objednávku odešle jedním ze dvou způsobů – nastavuje se nahoře v `js/main.js`:

1. **`ORDER_ENDPOINT` prázdný (výchozí):** zákazníkovi se otevře jeho e-mailový program
   s předvyplněnou objednávkou na `rezervace@palazzo-d-este.cz`. Funguje hned, ale zákazník musí e-mail sám odeslat.
2. **`ORDER_ENDPOINT` vyplněný (doporučeno):** formulář se odešle na pozadí, např. přes
   [Formspree](https://formspree.io) nebo [Web3Forms](https://web3forms.com) (zdarma pro malý objem),
   případně na vlastní PHP skript na hostingu. Objednávka pak přijde rovnou do e-mailu hotelu.

Platba a zaslání voucheru probíhá ručně: hotel pošle platební údaje, po připsání platby zašle PDF voucher s kódem.

## Ceny a texty

Ceny jsou na dvou místech: v kartách v `index.html` a v objektu `VOUCHERS` v `js/main.js` (pro výpočet v objednávce).
Při změně ceny upravte obojí.
