# Palazzo d'Este – Vánoční vouchery 2026

Jednoduchý jednostránkový web pro prodej vánočních pobytových voucherů zámeckého hotelu Palazzo d'Este.
Čisté HTML + CSS + trocha JavaScriptu, bez build kroku a bez rezervačního systému – stačí nahrát soubory na libovolný hosting (FTP, Netlify, GitHub Pages…).

## Struktura

```
index.html                    hlavní stránka (sekce 01–10, vouchery s tlačítky „Vložit do košíku“, výsuvný košík)
pokladna.html                 pokladna: shrnutí košíku, údaje zákazníka, platba, potvrzení s QR platbou
obchodni-podminky.html        podstránka – text doplnit
ochrana-osobnich-udaju.html   podstránka – text doplnit
reklamace.html                podstránka – text doplnit
api/order.js                  serverová funkce Vercelu: přijetí objednávky, přepočet cen, e-maily
js/catalog.js                 katalog voucherů a ceny (jediný zdroj cen pro web i server)
js/cart.js                    košík (ukládá se v prohlížeči), tlačítka „Do košíku“, výsuvný panel
js/checkout.js                logika pokladny a potvrzení
js/main.js                    menu a hlavička
css/style.css                 vzhled (barvy a písma nahoře v :root)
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

## Prodej: košík → pokladna → platba

1. Zákazník vloží vouchery do košíku (u hodnotového voucheru zvolí částku 500–50 000 Kč).
2. V pokladně vyplní údaje (volitelně i firemní: název, IČO, DIČ, adresa) a jména obdarovaných / věnování.
3. Po kliknutí na **Objednat a zaplatit** funkce `api/order.js` přepočítá ceny podle `js/catalog.js`
   (ceny z prohlížeče se ignorují), vytvoří číslo objednávky = variabilní symbol a:
   - pošle e-mail s objednávkou hotelu a potvrzení s platebními údaji zákazníkovi,
   - zapíše objednávku do logů Vercelu (záloha: Project → Logs, hledat `ORDER`).
4. Zákazník hned uvidí platební údaje a **QR platbu**. Po připsání platby hotel pošle vouchery e-mailem.

### Nastavení na Vercelu (Project → Settings → Environment Variables)

| Proměnná             | Příklad                                              | K čemu |
|----------------------|------------------------------------------------------|--------|
| `BANK_ACCOUNT`       | `123456789/0800`                                     | číslo účtu pro platby a QR kód (IBAN se dopočítá) |
| `BANK_IBAN`          | `CZ65…`                                              | volitelné, jen pokud chcete IBAN zadat ručně |
| `RESEND_API_KEY`     | `re_…`                                               | odesílání e-mailů přes [Resend](https://resend.com) |
| `ORDER_FROM_EMAIL`   | `Palazzo d'Este <objednavky@palazzo-d-este.cz>`      | odesílatel (doménu je potřeba v Resendu ověřit) |
| `ORDER_NOTIFY_EMAIL` | `rezervace@palazzo-d-este.cz`                        | kam chodí nové objednávky |

Po změně proměnných je potřeba projekt znovu nasadit (Deployments → Redeploy).
Bez `RESEND_API_KEY` se e-maily neodesílají a objednávky jsou jen v logech – **před ostrým provozem nutné nastavit**.

### Platba kartou (připraveno k doplnění)

Pokladna má zatím platbu převodem / QR. Online platbu kartou lze doplnit napojením platební brány
(např. Comgate, GoPay nebo Stripe) – v `pokladna.html` přibude volba platby a `api/order.js` vytvoří platbu u brány.

## Ceny a texty

Ceny jsou v `js/catalog.js` (počítá z nich košík i server) a jako texty v kartách v `index.html`.
Při změně ceny upravte obojí.
