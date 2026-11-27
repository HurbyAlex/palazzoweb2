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

## Fotografie a grafika

Fotky v `img/` jsou převzaté z webu palazzo-d-este.cz (zmenšené a zkomprimované pro web):

| Soubor                  | Kde se zobrazí |
|-------------------------|----------------|
| `zamek-fasada.jpg`      | pozadí úvodní obrazovky a závěrečné výzvy |
| `zamek-letecky.jpg`     | sekce Lokalita |
| `apartma.jpg`, `restaurace.jpg` | sekce „Místo, kde čas zpomalí“ |
| `pokoj.jpg`, `pivni-lazne.jpg`, `wellness-privatni.jpg` | karty voucherů |
| `wellness-masaz.jpg`    | sekce Wellness |
| `vecere.jpg`            | sekce Gastronomie |
| `pokoj-okno.jpg`, `pokoj-sekt.jpg`, `koupelna.jpg` | galerie Ubytování |
| `erb-svetly.png`, `erb-zlaty.png` | erb z loga (hlavička, voucher, patička) |

Vánoční dekorace jsou vektorové: `vetev.svg` (jedlová větev), `ozdoba.svg` (zlatá baňka),
`masle.svg` (saténová mašle). Dárkový voucher na úvodní obrazovce je kreslený v CSS.
Písma: Playfair Display (nadpisy) a EB Garamond (text) z Google Fonts.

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
