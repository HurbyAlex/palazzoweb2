# Palazzo d'Este – Vánoční vouchery 2026

Jednoduchý jednostránkový web pro prodej vánočních pobytových voucherů zámeckého hotelu Palazzo d'Este.
Čisté HTML + CSS + trocha JavaScriptu, bez build kroku a bez rezervačního systému – stačí nahrát soubory na libovolný hosting (FTP, Netlify, GitHub Pages…).

## Struktura

```
index.html                    hlavní stránka (sekce 01–10, vouchery s tlačítky „Vložit do košíku“, výsuvný košík)
pokladna.html                 pokladna: shrnutí košíku, údaje zákazníka, platba, potvrzení s QR platbou
uplatneni-voucheru.html       uplatnění voucheru: kód → termín → kontakt (js/stay.js, css/stay.css, api/stay.js)
o-zamku.html                  stránka O zámku: historie od roku 1710, historické fotografie, praktické informace
obchodni-podminky.html        podstránka – text doplnit
ochrana-osobnich-udaju.html   podstránka – text doplnit
reklamace.html                podstránka – text doplnit
api/order.js                  serverová funkce Vercelu: přijetí objednávky, přepočet cen, e-maily s QR platbou
api/qr.js                     serverová funkce Vercelu: obrázek QR platby (PNG) pro e-mail i potvrzení
lib/payment.js                QR platba (SPAYD), číslo účtu, příjemce
package.json                  závislost `qrcode` pro generování QR (Vercel ji nainstaluje sám)
js/catalog.js                 katalog voucherů a ceny (jediný zdroj cen pro web i server)
js/cart.js                    košík (ukládá se v prohlížeči), tlačítka „Do košíku“, výsuvný panel
js/checkout.js                logika pokladny a potvrzení
js/main.js                    menu a hlavička
css/style.css                 vzhled (barvy a písma nahoře v :root)
img/                          fotografie + favicon
```

## Fotografie a grafika

Fotky v `img/` (zmenšené a zkomprimované pro web):

| Soubor                  | Kde se zobrazí | Zdroj |
|-------------------------|----------------|-------|
| `zamek1.jpg`            | úvodní obrazovka, náhled při sdílení | dodané fotky |
| `zamek2.jpg`            | pozadí závěrečné výzvy | dodané fotky |
| `park1.jpg`, `pokoj-chodba.jpg` | sekce „Místo, kde čas zpomalí“ | dodané fotky |
| `pokoj1.jpg`            | karta „Zámecký pobyt pro dva“ | dodané fotky |
| `restaurace2.jpg`, `restaurace1.jpg` | sekce Gastronomie | dodané fotky |
| `chodba.jpg`, `pokoj2.jpg`, `koupelna1.jpg` | galerie Ubytování | dodané fotky |
| `park2.jpg`             | sekce Lokalita | dodané fotky |
| `zamek-letecky.jpg`     | sekce Lokalita (menší fotka) | palazzo-d-este.cz |
| `pivni-lazne.jpg`, `wellness-privatni.jpg`, `wellness-masaz.jpg` | karty voucherů a sekce Wellness | palazzo-d-este.cz |
| `erb-svetly.png`, `erb-zlaty.png` | erb z loga (hlavička, voucher, patička) | palazzo-d-este.cz |

Fotogalerie v kartách voucherů používá fotky ze složky `img/karty/` (800 × 600 px, poměr 4:3).
Fotky se samy prolínají každých 5 s (nastavitelné atributem `data-interval` u `[data-carousel]`),
přepínat jdou šipkami, tečkami i tažením prstem. Při najetí myší se galerie zastaví.
Další fotku přidáte vložením dalšího `<img class="carousel__slide">` do karty v `index.html`.

Ukázka voucheru (sekce „Takto bude váš dárek vypadat“ a náhled v pokladně) je kreslená v HTML/CSS
(`js/voucher-preview.js`) – v pokladně se mění podle jména obdarovaného a věnování.

U každé karty je „Platnost voucheru do 31. 12. 2028“. Storno platby do 31. 12. 2027 je uvedeno
v košíku, v pokladně, na potvrzení, v potvrzovacím e-mailu, ve výhodách a v častých dotazech.

Obsah balíčků: v kartě je vidět prvních 5 položek, zbytek se rozbalí tlačítkem „Zobrazit vše v ceně“.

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
4. Platí se **jen QR kódem** (bez platební brány) na účet příjemce **Palazzo d'Este Group s.r.o.** (IČO 23966386).
   Zákazník QR kód uvidí hned na potvrzovací stránce a dostane ho i e-mailem (obrázek v textu + příloha PNG).
   Po připsání platby hotel pošle vouchery e-mailem.

### Nastavení na Vercelu (Project → Settings → Environment Variables)

| Proměnná             | Příklad                                              | K čemu |
|----------------------|------------------------------------------------------|--------|
| `BANK_ACCOUNT`       | `123456789/0800`                                     | číslo účtu pro platby a QR kód (IBAN se dopočítá) |
| `BANK_IBAN`          | `CZ65…`                                              | volitelné, jen pokud chcete IBAN zadat ručně |
| `BANK_RECIPIENT`     | `Palazzo d'Este Group s.r.o.`                        | příjemce v QR platbě (toto je i výchozí hodnota) |
| `SITE_URL`           | `https://www.palazzo-d-este.cz`                      | volitelné – adresa webu pro odkaz na QR obrázek v e-mailu |
| `RESEND_API_KEY`     | `re_…`                                               | odesílání e-mailů přes [Resend](https://resend.com) |
| `ORDER_FROM_EMAIL`   | `Palazzo d'Este <objednavky@palazzo-d-este.cz>`      | odesílatel (doménu je potřeba v Resendu ověřit) |
| `ORDER_NOTIFY_EMAIL` | `rezervace@palazzo-d-este.cz`                        | kam chodí nové objednávky |

Po změně proměnných je potřeba projekt znovu nasadit (Deployments → Redeploy).
Bez `RESEND_API_KEY` se e-maily neodesílají a objednávky jsou jen v logech – **před ostrým provozem nutné nastavit**.

## Automatické párování plateb (Fio)

- Objednávky se ukládají do **Supabase** (projekt „svět obrů“, oddělené schéma `palazzo`, bez limitu dotazů; proměnná `PALAZZO_DB`). Bez ní web použije původní Upstash Redis (`KV_REST_API_URL`, `KV_REST_API_TOKEN`).
- **Vercel Cron** každých 5 minut volá `/api/cron/fio` (nastavení ve `vercel.json`). Funkce stáhne pohyby
  na účtu za posledních 14 dní přes Fio API (`FIO_API_TOKEN`, token jen pro čtení) a spáruje příchozí platby
  podle variabilního symbolu (= číslo objednávky).
- Po zaplacení se vystaví vouchery s kódem `PDE-XXXX-XXXX`, zákazníkovi se pošlou e-mailem (vyžaduje Resend)
  a hotel dostane upozornění. Nižší platba → stav „Zaplaceno částečně“ + upozornění hotelu.
  Platba bez VS nebo k neexistující objednávce → seznam „Nespárované platby“ v administraci.
- Cron je chráněný proměnnou `CRON_SECRET` (Vercel ji posílá automaticky).

## Dárkový voucher (PDF)

Po zaplacení dostane zákazník e-mail s vouchery a každý voucher jako PDF v příloze (A4 na šířku, k tisku).
PDF kreslí `lib/voucher-pdf.js` (knihovna pdfkit) v designu webu: písma Playfair Display a EB Garamond
(`assets/fonts`, licence SIL OFL), stuha s mašlí, erb, zlatá pečeť a větvičky (`assets/voucher`).
Na voucheru je obsah balíčku (`includes` v `js/catalog.js`), jméno obdarovaného, věnování, kód, platnost a QR s kódem pro recepci.
V e-mailu je u každého voucheru i podepsaný odkaz ke stažení (`/api/voucher?c=…&s=…`, podpis z `ADMIN_SESSION_SECRET`).
V administraci (Vouchery) lze zobrazit ukázkové PDF a poslat si ukázkový e-mail.

## Meta Pixel a Conversions API

- Dataset (pixel) **1481843716712432** – „Palazzo d'Este – web“ v Events Manageru (ad account palazzo2).
- **Souhlas s cookies** (`js/consent.js`): při první návštěvě okno uprostřed obrazovky, které vyžaduje volbu
  („Přijmout vše“ / „Jen nezbytné“, obě stejně dostupné). Na stránkách s právními texty jen lišta dole.
  Bez souhlasu s marketingovými cookies se pixel nenačte a Metě se nic neposílá (ani ze serveru).
  Volby se anonymně počítají (`cyes` / `cno` v `/api/t`); admin ukazuje míru souhlasu a kolik objednávek Meta vidí.
  Souhlas lze změnit odkazem „Nastavení cookies“ v patičce.
- **Pixel** (`js/meta.js`): PageView, ViewContent (sekce voucherů), AddToCart, InitiateCheckout (pokladna),
  AddPaymentInfo (odeslaná objednávka, `event_id` = `order-<VS>`).
- **CAPI**: stejné události ze serveru se stejným `event_id` (deduplikace). Prohlížecí události přes `/api/meta`,
  AddPaymentInfo posílá přímo `/api/order` s hashovaným e-mailem, telefonem a jménem, `fbp`/`fbc`, IP a user agentem
  (ty se při souhlasu uloží k objednávce).
- **Purchase až po zaplacení**: jakmile se platba spáruje (Fio nebo ručně v adminu), `lib/orders.js` pošle ze serveru
  `Purchase` (`event_id` = `purchase-<VS>`) z údajů uložených u objednávky. Jen u objednávek se souhlasem, jen jednou
  (`metaPurchaseAt`). Starší objednávky, kterým odešel Purchase už při objednání, se neposílají znovu.
- **Souhlas po nákupu**: kdo v liště zvolil „Jen nezbytné“, uvidí na stránce s poděkováním jednou prosbu „Pomůžete nám?“.
  Po „Povolit“ se uloží souhlas, načte pixel a `/api/order-consent` (ověřeno podpisem z odpovědi `/api/order`)
  doplní k objednávce údaje pro Metu a pošle AddPaymentInfo; Purchase pak odejde po zaplacení.
- Proměnné: `META_CAPI_TOKEN` (povinné pro CAPI, Sensitive), volitelně `META_PIXEL_ID`, `META_GRAPH_VERSION` (výchozí v23.0),
  `META_TEST_EVENT_CODE`. V administraci (Návštěvnost a sítě) je tlačítko „Poslat testovací událost“.

## AI asistent na webu

- Tlačítko „Zeptejte se“ (vpravo dole, na mobilu vlevo dole) otevře chat. Odpovídá model Claude od Anthropicu
  přes `api/assistant.js`; pokyny a fakta jsou v `lib/assistant-prompt.js`, ceny a obsah balíčků se berou
  z `js/catalog.js`. Při změně podmínek, platnosti nebo kontaktů upravte i `lib/assistant-prompt.js`.
- Asistent smí odpovídat jen o cenách, obsahu voucherů, platnosti, termínech, platbě, doručení a stornu.
  Co ve faktech není, nevymýšlí a odkazuje na telefon +420 777 268 888 / rezervace@palazzo-d-este.cz.
- Zapíná se proměnnou `ANTHROPIC_API_KEY` (po přidání nové nasazení). V administraci (Návštěvnost a sítě →
  AI asistent) jde okamžitě vypnout/zapnout a jsou tam denní počty dotazů.
- Záznam dotazů (`lib/assistant-log.js`): ukládá se každý dotaz a začátek odpovědi, téma (podle slov v dotazu),
  stránka a náhodné číslo konverzace – bez IP adresy; e-maily, telefony a kódy voucherů se před uložením skryjí.
  Klíče `assistant:log:{den}` (max. 1000 za den, smažou se po 90 dnech) a `assistant:topics:{den}`.
  V administraci záložka **Dotazy AI** – témata, filtr „odkázal na telefon“ (náměty na doplnění webu), export CSV.
- Ochrana: jen dotazy z tohoto webu, 15 dotazů / 10 min a 60 / den z jedné IP, celkový denní strop
  `ASSISTANT_DAILY_LIMIT`. Při výpadku nebo odmítnutí dostane návštěvník odkaz na telefon.

## Zákazníci a souhlas s novinkami

- Záložka **Zákazníci** v administraci slučuje objednávky podle e-mailu: kontakty, počet objednávek, co kupují,
  kolik zaplatili, zdroj a souhlas s novinkami. Filtry, export CSV a kopírování e-mailů se souhlasem.
- V pokladně je nepovinné, nezaškrtnuté políčko „Chci e-mailem dostávat nabídky a novinky“ (od 21. 12. 2026).
  Ukládá se do objednávky jako `marketing: { consent, at, text }`. Obchodní sdělení posílejte jen lidem se souhlasem.
- Odvolání souhlasu (zákazník napíše, že nechce): v Zákaznících tlačítko „odvolat“ – e-mail se uloží do Redis
  množiny `marketing:optout` a už se nebude exportovat ani kopírovat jako souhlas.

## Odpočet slevy

`js/countdown.js` – banner „Vánoční sleva až 70 % končí za HH:MM:SS“ nad nabídkou balíčků a hodnotového voucheru
a menší řádek v pokladně. Běží ve smyčce po 24 hodinách: o půlnoci (pražského času) doběhne na nulu a začne znovu;
všichni vidí stejný čas. Nastavení je nahoře v souboru (`CONFIG`): `cycleDays` = délka kola ve dnech,
`end` = pevné datum konce místo smyčky (pak odpočet po skončení zmizí), `enabled: false` = vypnout.
Umístění = prvky s atributem `data-countdown` (`data-countdown-variant="banner"` / `"compact"`).

## Připomínky platby a zálohy

- **Automatické připomínky** (`lib/reminders.js`, spouští je cron `/api/cron/fio`): nezaplacené objednávce přijde
  1. připomínka s QR 24 h po objednávce, 2. připomínka 48 h po té předchozí (ruční připomínka z adminu se počítá).
  Když ani potom nezaplatí, dostane hotel po dalších 48 h e-mail „zavolejte zákazníkovi“ (s telefonem).
  Posílá se jen 8–20 h a jen když poslední kontrola Fio proběhla v pořádku (aby připomínka nepřišla tomu, kdo už zaplatil).
  Vypnutí: `AUTO_REMINDERS=off`. V detailu objednávky je vidět počet připomínek a kdy přijde další.
- **Nespárovaná platba** (špatný VS, dvojí platba…) se hotelu hlásí e-mailem hned.
- **Denní záloha** (`lib/backup.js`): každý den po 21:00 přijde na `BACKUP_EMAIL` (výchozí `ORDER_NOTIFY_EMAIL`,
  víc adres oddělte čárkou) e-mail s CSV objednávek (zákazníci vč. e-mailů a telefonů), plateb a voucherů
  a kompletním JSON pro obnovu. V administraci u objednávek jsou tlačítka „Zálohovat teď“ (e-mailem)
  a „Stáhnout zálohu“ (ZIP). Obnova a přesun webu: kapitola „Přesun webu jinam a obnova ze zálohy“.
  Navíc každá objednávka i platba chodí hotelu e-mailem hned a všechny platby jsou i ve výpisu Fio.

## Překlepy v e-mailu

- `js/email-check.js` se v pokladně a u výběru termínu zeptá „Nemysleli jste seznam.cz?“. Druhé odeslání stejné adresy
  projde a bez načteného skriptu funguje objednávka jako dřív.
- V administraci v detailu objednávky je „opravit e-mail“; vouchery jdou rovnou poslat na novou adresu.

## SEO a stránky pobytů

- `zamecky-pobyt-pro-dva.html`, `wellness-pobyt-pro-dva.html` a `romanticky-pobyt-pro-dva.html` generuje `npm run pages`
  (`scripts/build-pages.js`) z katalogu, karet v index.html a šablony o-zamku.html. Po změně cen nebo obsahu balíčků ho
  spusťte znovu, ručně je neupravujte.
- Při změně textů držte stejné znění i ve strukturovaných datech (`application/ld+json`) a v `llms.txt`, nové stránky přidejte
  do `sitemap.xml`, `lib/metrics.js` a `lib/indexnow.js`.
- `lib/indexnow.js` ohlásí změny Seznamu a Bingu, po větší úpravě zvyšte `VERSION`. Výsledek je v databázi pod `indexnow:result`.

## Uplatnění voucherů a rozdělení na pokoje

Host na stránce `/uplatneni-voucheru` zadá kód, vybere den a nechá kontakt. Systém mu hned
přidělí volný pokoj a termín potvrdí e-mailem. Hotel nemusí nic dělat (záložka **Pobyty** v administraci).

- **Které vouchery:** jen kódy vystavené tímto e-shopem k zaplacené objednávce. Jeden voucher = jedna rezervace.
- **Které dny:** 1. 7. 2027 – 31. 12. 2028 včetně svátků a Vánoc (`js/stay-rules.js`), kromě dnů
  a pokojů blokovaných v administraci a jen dokud je volný pokoj určený pro daný typ voucheru.
- **Zapnutí:** rezervace jsou spuštěné od 29. 12. 2026, vybrat jde pobyt od 1. 7. 2027. Vypnout je jde v Pobyty → Nastavení;
  zákazníci pak vidí jen telefon a e-mail a k 1. 7. 2027 se rezervace zase zapnou samy (datum jde změnit nebo smazat).
  Přihlášená administrace vidí celou stránku a může ji projít se zkušebními kódy `PDE-TEST-0001` až `0004`.
- **Automatický provoz** (`config.auto`, výchozí zapnuto; Pobyty → Nastavení): pokoj + potvrzení při rezervaci (`lib/stays.js`),
  zámek dne `stay:d:{den}` hlídá volné pokoje i limity při souběhu. Limity: pokojů na vouchery za den a zvlášť podle druhu
  voucheru (večeře, wellness). Systém nezná hosty z jiných zdrojů, proto limity nebo blokace pokojů. Hodnotový voucher se
  potvrzuje ručně. Vypnutím se vrátí žádosti, které potvrzuje hotel.
- **Host sám:** po zadání kódu voucheru s termínem ho může změnit nebo zrušit (ověření e-mailem z rezervace), výchozí
  nejpozději 7 dní předem (při změně upravte i FAQ v index.html a lib/assistant-prompt.js).
- **Robot** (`lib/stay-robot.js`, cron každých 5 min): pokoje hostům bez pokoje, po poledni v den odjezdu voucher uplatněný,
  opakování neodeslaných e-mailů, připomínka hostovi 2 dny předem, ranní přehled hotelu po 7. hodině (jen když je co hlásit).
- **Administrace → Pobyty:** kalendář pokojů (přetažení hosta do pokoje, automatické rozdělení), seznam rezervací,
  „Kdo má jaký voucher“ a nastavení (41 pokojů, pro které vouchery jsou, zavřené dny, předstih, denní limit).
- **Mobil:** host přejíždí mezi měsíci prstem a dole má lištu s vybraným dnem; administrace místo tabulky pokojů
  ukazuje přehled po dnech (`data-st-agenda`) a seznamy jako karty (`.table--cards` v css/admin.css).
- **E-mail kupujícím** „termín si vyberete online“ (`lib/stay-notice.js`): spouští se ručně v Pobyty → Nastavení, rozesílá cron
  8–20 h, každá adresa jednou, s denním limitem kvůli tarifu Resendu. Při vyčerpaném limitu pokračuje další den.
- **Nedoručené vouchery:** když e-mail s voucherem neodejde, cron ho po půl hodině zkouší znovu. Starší pošle tlačítko
  v Pobyty → Nastavení (`queueUndelivered` v lib/orders.js).
- **Zkouška na ostrém webu:** kódy `PDE-TEST-0001` až `0004` fungují přihlášenému správci, nebo komukoli po dobu platnosti
  klíče `stay:test:open` v databázi. Zkušební rezervace mají příznak `test`.
- **E-maily k rezervacím** (`mail` v lib/stays.js, šablony v lib/email.js): potvrzení a změna termínu s událostí do kalendáře
  (`lib/stay-mail.js`), zrušení, připomínka 1–2 dny předem, přijatá žádost (hodnotový voucher), hotelu nová žádost a ranní
  přehled. O změnu jde, když se datum liší od posledního oznámeného (`mailedDate`). Náhledy jsou v Pobyty → Nastavení.
- „Pobyt proběhl“ označí voucher jako uplatněný; storno objednávky zruší i rezervaci jejího voucheru.

Data a zámky proti dvojímu obsazení popisuje začátek `lib/stays.js`. Rezervace i pokoje jsou součástí denní zálohy.

## Přesun webu jinam a obnova ze zálohy

Když by cokoliv vypadlo (Vercel, databáze, účet), web jde spustit jinde ze tří věcí:

1. **Kód** – tento repozitář na GitHubu (`HurbyAlex/palazzoweb2`, větev `main`), případně ZIP kódu.
2. **Data** – poslední záloha: denní e-mail „Záloha e-shopu…“ (příloha `zaloha-*.json`)
   nebo tlačítko **Stáhnout zálohu** v administraci (ZIP s CSV pro Excel a `zaloha-*.json`).
3. **Klíče a hesla** – proměnné prostředí z tabulky níže (hodnoty nejsou v kódu ani v záloze).

### Postup

1. **Nová databáze**: do proměnné `PALAZZO_DB` patří hodnota „adresa|veřejný klíč|tajný klíč“ (v Supabase tabulka
   `palazzo.access`, sloupec `klic`). Po nasazení prázdné databáze nabídne administrace tlačítko **Načíst objednávky, platby a vouchery**: vezme poslední denní zálohu a novější e-maily z Resendu (nebo soubor zálohy). Do té doby se nekontrolují platby a nic se neposílá.
2. **Nahrání dat** (na počítači s Node.js 18+, ve složce s kódem):
   ```bash
   npm install
   PALAZZO_DB='…' node scripts/restore-backup.js zaloha-RRRR-MM-DD.json
   ```
   Nahraje objednávky, zákazníky, vouchery (i se stavem uplatnění), rezervace pobytů a pokoje, nespárované platby a seznam
   už zpracovaných plateb z Fio (aby se nic nespárovalo podruhé). Do neprázdné databáze zapisuje jen s `--force`.
3. **Spuštění webu** – jedna z možností:
   - **Vercel** (nový účet/projekt): Import z GitHubu → nastavit proměnné → Deploy. Cron i funkce fungují samy.
   - **Jakýkoli server s Node.js** (VPS, Render, Railway…): `npm install && npm start`.
     `scripts/server.js` obslouží stránky i `/api`, čte přesměrování z `vercel.json` a každých 5 minut
     sám spouští párování plateb, připomínky a zálohu (potřebuje `CRON_SECRET`). Port z `PORT` (výchozí 3000),
     HTTPS řeší hosting nebo reverzní proxy.
4. **Doména**: v DNS u registrátora přesměrovat `www.palazzo-d-este.cz` na nový hosting.
5. **Kontrola**: přihlásit se do `/admin`, tlačítka „Zkontrolovat platby teď“ a „Poslat zkušební e-mail“.

### Všechny proměnné prostředí

| Proměnná | Povinná | Odkud ji vzít |
|---|---|---|
| `PALAZZO_DB` | ano | Supabase (databáze): „adresa\|veřejný klíč\|tajný klíč“ v jedné hodnotě, Sensitive |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | ne | Upstash (původní databáze); použije se jen bez `PALAZZO_DB` |
| `ADMIN_PASSWORD` | ano | heslo do administrace – zvolte nové |
| `ADMIN_SESSION_SECRET` | ano | náhodný řetězec (32+ znaků). **Podepisuje i odkazy na PDF voucherů** – s novou hodnotou přestanou fungovat odkazy v už odeslaných e-mailech (PDF v příloze a kódy voucherů platí dál). Vlastní klíč pro odkazy lze dát do `VOUCHER_LINK_SECRET`. |
| `CRON_SECRET` | ano | náhodný řetězec; chrání automatickou kontrolu plateb |
| `BANK_ACCOUNT` | ano | `2203320804/2010` (volitelně `BANK_IBAN`, `BANK_RECIPIENT`) |
| `FIO_API_TOKEN` | ano | Fio internetbanking → Nastavení → API → nový token jen pro čtení |
| `RESEND_API_KEY` | ano | resend.com → API Keys (doména palazzo-d-este.cz musí být v Resendu ověřená) |
| `ORDER_FROM_EMAIL`, `ORDER_NOTIFY_EMAIL` | ano | `Palazzo d'Este <info@palazzo-d-este.cz>`, `info@palazzo-d-este.cz` |
| `SITE_URL` | doporučená | `https://www.palazzo-d-este.cz` |
| `META_CAPI_TOKEN` | ne | Meta Events Manager → dataset → Nastavení → Conversions API → vygenerovat token |
| `META_PIXEL_ID`, `META_GRAPH_VERSION`, `META_TEST_EVENT_CODE`, `META_ACCESS_TOKEN` | ne | jen při změně pixelu / testování |
| `BACKUP_EMAIL` | ne | kam chodí denní záloha (víc adres oddělte čárkou) |
| `AUTO_REMINDERS` | ne | `off` vypne automatické připomínky platby |
| `ANTHROPIC_API_KEY` | ne | AI asistent na webu – Claude Console (platform.claude.com) → API Keys; ve Vercelu jako Sensitive. Bez něj se asistent nezobrazí. |
| `ASSISTANT_MODEL`, `ASSISTANT_DAILY_LIMIT` | ne | model asistenta (výchozí `claude-opus-5-5`, levnější `claude-haiku-5-5`) a strop dotazů za den (výchozí 2000) |
| `PORT`, `DISABLE_CRON` | ne | jen pro `npm start` mimo Vercel |

Tajné hodnoty uchovávejte ve správci hesel – ve Vercelu se citlivé proměnné zpětně zobrazit nedají.

## Administrace `/admin`

Odesílatel a příjemce upozornění: `info@palazzo-d-este.cz` (`ORDER_FROM_EMAIL`, `ORDER_NOTIFY_EMAIL`); v administraci je tlačítko „Poslat zkušební e-mail“.

Heslo je v proměnné `ADMIN_PASSWORD`, přihlášení podepisuje `ADMIN_SESSION_SECRET` (obojí ve Vercelu, změna = Redeploy).
Po 8 chybných pokusech se přihlášení z dané IP na 15 minut zablokuje.

- **Přehled** – zaplaceno / čeká na platbu, prodané vouchery, graf objednávek a návštěv, prodej podle voucherů.
- **Objednávky** – hledání, filtr podle stavu, detail s historií, ruční označení zaplacení, připomínka platby (znovu QR, u částečné platby na zbytek), znovuodeslání voucherů,
  storno, poznámky, export CSV (pro Excel).
- **Platby** – poslední kontrola Fio, tlačítko „Zkontrolovat platby teď“, nespárované platby.
- **Vouchery** – ověření kódu na recepci a označení „uplatněno“.
- **Pobyty** – termíny na vouchery, rozdělení hostů na pokoje, kdo má jaký voucher.
- **Návštěvnost a sítě** – návštěvy, košík, pokladna, objednávky a tržby podle zdroje (Facebook, Instagram, Google…)
  a kampaní; generátor odkazů s UTM parametry pro příspěvky. Měření je anonymní, bez cookies (`/api/t`, `js/track.js`).
  Statistiky samotných účtů na sítích (sledující, dosah) lze doplnit přes Meta Graph API (`META_ACCESS_TOKEN`).

## Ceny a texty

Ceny jsou v `js/catalog.js` (počítá z nich košík i server) a jako texty v kartách v `index.html`.
Při změně ceny upravte obojí.
