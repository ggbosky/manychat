# FlowDesk

Vlastní platforma pro automatizaci Instagram konverzací (podobná ManyChatu). Přijímá zprávy, komentáře a reakce na Stories přes **oficiální Instagram API**, vyhodnocuje automatizace z vizuálního editoru a odpovídá 24/7 – provozovaná na bezplatném tarifu Cloudflare.

> **Online demo:** <https://ggbosky.github.io/manychat/> – statická ukázka na GitHub Pages. Celý server (engine, API, cron) v ní běží přímo v prohlížeči nad SQLite/WebAssembly, data zůstávají jen ve vašem prohlížeči a Instagram v ní připojit nelze (jen testovací účet + simulátor). Ostrý provoz = nasazení na Cloudflare podle návodu níže. Demo se přestaví příkazem `npm run publish:demo` (výstup do složky `demo/`).
>
> Technická analýza (podporované funkce API, limity, rizika, architektura): [`docs/ANALYZA.md`](docs/ANALYZA.md) · Přehled API: [`docs/API.md`](docs/API.md)

---

## 1. Popis aplikace

| Oblast | Co umí |
|---|---|
| **Automatizace** | Vizuální editor (React Flow): zprávy s rychlými odpověďmi, odkazy, média, otázky s validací (e-mail/telefon/číslo), štítky, pole, stav kontaktu, poznámky, IF/ELSE, náhodné rozdělení (A/B), čekání, předání člověku, spuštění jiné automatizace. Koncept se ukládá automaticky, živě běží až publikovaná verze; aktivace jen po úspěšné validaci. |
| **Spouštěče** | Klíčová slova (přesná shoda / obsahuje / začíná / celé slovo, bez ohledu na velikost písmen a diakritiku, varianty, priorita), jakákoli DM (nebo jen první zpráva), komentáře (vybrané příspěvky nebo všechny, veřejná + soukromá odpověď), odpověď na Story, zmínka ve Story. U každého je vyznačena podpora v API. |
| **Engine** | Ověření podpisu webhooku, deduplikace, trvalá fronta v D1 s opakováním, sériové zpracování konverzace (zámek), idempotentní odesílání, retry s backoffem, ochrana proti smyčkám (limit kroků, hloubky, běhů za minutu, detekce cyklů), respektování 24h okna a pravidel soukromé odpovědi. |
| **CRM** | Kontakty (IGSID, username, profil, první/poslední interakce, štítky, vlastní pole, poznámky, stav, historie), filtry, řazení, hromadné akce, export CSV/JSON, GDPR export a výmaz. |
| **Inbox** | Konverzace, ruční odpovědi, převzetí (pozastaví automatizace), vrácení botovi, vyřešení, stav doručení (odesláno/přečteno/chyba – jen co API skutečně hlásí). |
| **Přehledy** | Dashboard a analytika z reálných dat (24 h / 7 / 30 dní / vlastní), srovnání období, výkon automatizací, systémové logy, audit, upozornění. |
| **Účty** | Více Instagram účtů s oddělenými daty, OAuth, automatická obnova tokenů, diagnostika, odpojení/smazání. Testovací (sandbox) účet a **simulátor** oddělený od produkce. |
| **Zabezpečení** | PBKDF2 hesla, HttpOnly session cookie, CSRF ochrana, role (vlastník/admin/agent/čtenář), oddělení tenantů, šifrování tokenů AES-256-GCM, rate limiting, CSP, audit log, retence dat. |

**Co verze 1 nedělá (záměrně):** hromadné rozesílky (Instagram API je nedovoluje), Messenger/WhatsApp/Telegram (architektura je připravená – adaptéry v `worker/channels/`), AI odpovědi, e-mailová upozornění, anglické rozhraní (připravená i18n vrstva).

## 2. Použité technologie

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4, Lucide, TanStack Query, React Router, React Flow (@xyflow/react), Recharts
- **Backend:** Cloudflare Workers + Hono, Zod
- **Databáze:** Cloudflare D1 (SQLite) s migracemi
- **Hosting:** jeden Worker obsluhuje API, webhooky, cron i statický frontend (Workers Static Assets)
- **Testy:** Vitest + `@cloudflare/vitest-plugin` (běží ve skutečném runtime Workers s D1)
- **Instagram:** Instagram API with Instagram Login (`graph.instagram.com`), webhooky, OAuth

Placené služby nejsou potřeba. Viz [náklady](#náklady).

## 3. Instalace

Požadavky: Node.js 20+ (doporučeno 22), účet Cloudflare (zdarma), Meta developer účet (zdarma).

```bash
git clone <url-repozitáře> flowdesk
```

```bash
cd flowdesk && npm install
```

## 4. Lokální spuštění

```bash
cp .dev.vars.example .dev.vars
```

Do `.dev.vars` doplňte alespoň `ENCRYPTION_KEY` (vygenerujte příkazem níže) a `WEBHOOK_VERIFY_TOKEN`. Bez Meta údajů aplikace běží – Instagram jen nepůjde připojit a můžete použít testovací účet + simulátor.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

Aplikace běží na <http://localhost:8787>. První registrovaný uživatel se stane vlastníkem. Pro vývoj frontendu s hot reloadem spusťte vedle toho `npm run dev:web` (port 5173, API se proxuje na 8787).

Kontroly a testy:

```bash
npm run typecheck
```

```bash
npm test
```

## 5. Nastavení databáze (Cloudflare D1)

```bash
npx wrangler login
```

```bash
npx wrangler d1 create flowdesk
```

Příkaz vypíše `database_id`. Vložte ho do `wrangler.jsonc` místo `00000000-0000-0000-0000-000000000000`, pak aplikujte migrace:

```bash
npm run db:migrate:remote
```

Nové migrace přidávejte jako další soubory do `migrations/` (`0002_….sql`); nikdy neupravujte již nasazené.

**Zálohy:** D1 Time Travel umožňuje obnovu do libovolného okamžiku za posledních 7 dní (Free) / 30 dní (Paid):

```bash
npx wrangler d1 time-travel restore flowdesk --timestamp=2026-01-31T12:00:00Z
```

Ruční export do souboru (doporučeno pravidelně):

```bash
npx wrangler d1 export flowdesk --remote --output=zaloha.sql
```

## 6. Nastavení Meta aplikace

Tyto údaje potřebuji od vás – nikdo jiný je nezíská. Postup (názvy v Meta dashboardu se občas mění):

1. Instagram účet přepněte na **profesionální** (Business nebo Creator): *Instagram → Nastavení → Typ účtu a nástroje*.
2. V Instagramu povolte přístup ke zprávám: *Nastavení → Zprávy a odpovědi na příběhy → Ovládání zpráv → Připojené nástroje → Povolit přístup ke zprávám*.
3. Na <https://developers.facebook.com/apps> vytvořte aplikaci (typ **Business**, případně use case *„Manage messaging & content on Instagram“*).
4. Otevřete **Instagram → API setup with Instagram login**:
   - **Instagram app ID** → secret `IG_APP_ID`
   - **Instagram app secret** → secret `IG_APP_SECRET`
5. **App settings → Basic → App secret** → secret `META_APP_SECRET` (slouží k ověření podpisu webhooků; aplikace zkouší oba secrety).
6. V **App settings → Basic** vyplňte URL zásad ochrany údajů, podmínek a pokynů k odstranění dat – zkopírujte je z FlowDesk stránky **Integrace** (`/privacy`, `/terms`, `/data-deletion`). Texty v `web/src/pages/Legal.tsx` jsou **šablona** – doplňte provozovatele (konstanta `OPERATOR`) a nechte je zkontrolovat.
7. **Set up Instagram business login → Business login settings → OAuth redirect URIs:** `https://<vaše-doména>/oauth/instagram/callback`
8. **Configure webhooks:** Callback URL `https://<vaše-doména>/webhooks/instagram`, Verify token = hodnota `WEBHOOK_VERIFY_TOKEN`. Po ověření zapněte pole `messages`, `messaging_postbacks`, `messaging_seen`, `comments`.
9. Přidejte svůj Instagram účet jako testera (*App roles → Roles → Instagram Testers*) a pozvánku přijměte v Instagramu (*Nastavení → Aplikace a weby*).
10. Ve FlowDesk: **Připojené účty → Připojit Instagram**.

**Režim vývoje vs. produkce:** dokud aplikace není v režimu *Live* s **Advanced Access** (App Review) k oprávněním `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_manage_comments`, funguje jen pro účty s rolí v aplikaci a webhooky nemusí chodit od veřejnosti. App Review vyžaduje screencast, funkční odkazy na zásady a obvykle ověření firmy (Business Verification). Tag `HUMAN_AGENT` (ruční odpověď do 7 dní) vyžaduje samostatné schválení – v Nastavení ho zapněte až po schválení.

## 7. Konfigurace webhooků

- **Ověření (GET):** Meta volá `/webhooks/instagram?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…`; aplikace vrátí challenge, pokud token sedí.
- **Události (POST):** každý požadavek se ověřuje podpisem `X-Hub-Signature-256` (HMAC-SHA256). Neplatný podpis → 401. Platné události se uloží do fronty a Meta dostane 200 do pár milisekund; zpracování probíhá na pozadí a selhání opakuje cron (až 5×).
- Po připojení účtu se aplikace přihlásí k odběru přes `POST /me/subscribed_apps`. Pokud se to nepovede, použijte **Připojené účty → Obnovit odběr webhooků** a **Diagnostika**.
- Test: pošlete DM na připojený účet z jiného účtu. V **Integrace** uvidíte čas posledního webhooku, v **Systémových logách** výsledek.

## 8. Nasazení na Cloudflare

Ruční nasazení (po kroku 5):

```bash
npx wrangler secret put ENCRYPTION_KEY
```

Stejně nastavte `IG_APP_ID`, `IG_APP_SECRET`, `META_APP_SECRET`, `WEBHOOK_VERIFY_TOKEN` a `APP_URL` (např. `https://flowdesk.<subdomena>.workers.dev`). Pak:

```bash
npm run deploy
```

**Automatické nasazení z GitHubu:** workflow `.github/workflows/deploy.yml` spustí typecheck a testy a při pushi do `main` nasadí. V repozitáři nastavte *Settings → Secrets and variables → Actions*:

- `CLOUDFLARE_API_TOKEN` – vytvořte na <https://dash.cloudflare.com/profile/api-tokens> šablonou *Edit Cloudflare Workers* a přidejte oprávnění *D1: Edit*
- `CLOUDFLARE_ACCOUNT_ID` – najdete v pravém panelu přehledu účtu Cloudflare

Aplikační secrety (`IG_APP_SECRET` apod.) se do GitHubu **nedávají** – nastavují se jednou přes `wrangler secret put` a zůstávají ve Workeru.

**Důležité:** `ENCRYPTION_KEY` po nasazení neměňte – uložené tokeny by nešly dešifrovat (účty by bylo nutné připojit znovu).

## 9. Proměnné prostředí a secrets

| Název | Typ | Popis |
|---|---|---|
| `ENCRYPTION_KEY` | secret | 32 bajtů base64, šifruje Instagram tokeny v DB |
| `IG_APP_ID` | secret | Instagram app ID (veřejné, ale drženo mimo kód) |
| `IG_APP_SECRET` | secret | Instagram app secret – výměna OAuth kódu, ověření webhooků |
| `META_APP_SECRET` | secret | Meta app secret – ověření webhooků |
| `WEBHOOK_VERIFY_TOKEN` | secret | Náhodný řetězec pro ověření webhooku |
| `APP_URL` | secret/var | Veřejná URL aplikace (redirect URI, odkazy) |
| `GRAPH_API_VERSION` | var | Verze Graph API, výchozí `v25.0` |
| `PBKDF2_ITERATIONS` | var | Iterace hashování hesel (výchozí 100000) |
| `ALLOW_SIGNUP` | var | `"true"` povolí veřejnou registraci; první uživatel se může registrovat vždy |
| `IG_SUBSCRIBED_FIELDS` | var | Volitelně přepíše odebíraná pole webhooků |

Proměnné (`var`) jsou ve `wrangler.jsonc`, secrets **nikdy** nepatří do repozitáře (`.dev.vars` je v `.gitignore`). Tokeny se nikdy neposílají do frontendu.

## 10. Řešení problémů

| Problém | Řešení |
|---|---|
| „Instagram nelze připojit – na serveru chybí…“ | Nastavte uvedené secrets (`wrangler secret put`) a obnovte stránku Integrace. |
| OAuth vrátí chybu redirect URI | Redirect URI v Meta musí přesně odpovídat `APP_URL` + `/oauth/instagram/callback`. |
| Webhook se neověří | Verify token v Meta = `WEBHOOK_VERIFY_TOKEN`; URL musí být veřejná HTTPS (ne localhost). Lokálně použijte tunel (např. `cloudflared tunnel --url http://localhost:8787`). |
| Nechodí žádné zprávy | Diagnostika účtu; povolený přístup ke zprávám v Instagramu (krok 6.2); účet je tester / aplikace je Live s Advanced Access; pole `messages` je v Meta zapnuté. |
| 401 u webhooků v logu Workeru | Podpis nesedí – zkontrolujte `IG_APP_SECRET` a `META_APP_SECRET`. |
| „mimo 24hodinové okno“ | Instagram dovolí odpovídat jen do 24 h od poslední zprávy uživatele. Nejde obejít. |
| Komentáře nespouští automatizaci | Oprávnění `instagram_business_manage_comments` + pole `comments` ve webhooku; vlastní komentáře účtu se záměrně ignorují. |
| Token vypršel | Tokeny se obnovují automaticky 10 dní před expirací. Pokud účet nebyl delší dobu používán, klikněte na „Připojit znovu“. |
| Přihlášení/registrace selže s chybou Cloudflare 1102 (CPU limit) | Free tarif má limit 10 ms CPU na požadavek; hashování hesla jej může překročit. Snižte `PBKDF2_ITERATIONS` (např. 50000 – stávající hesla dál fungují) nebo použijte Workers Paid. |
| „Denní limit databáze vyčerpán“ | Vyčerpán limit D1 Free (100 000 zapsaných řádků/den); obnoví se o půlnoci UTC. Při vyšším provozu Workers Paid. |
| Cron „neodpovídá“ | V Cloudflare dashboardu zkontrolujte Triggers → Cron; po prvním nasazení může trvat pár minut. |

## Náklady

| Služba | Tarif | Cena | Limit (ověřeno 12/2026) |
|---|---|---|---|
| Cloudflare Workers | Free | 0 Kč | 100 000 požadavků/den, 10 ms CPU/požadavek, 5 cron triggerů |
| Cloudflare D1 | Free | 0 Kč | 5 GB celkem, 5 M čtených a 100 000 zapsaných řádků/den |
| Meta / Instagram API | – | 0 Kč | Rate limity Meta, App Review |
| GitHub + Actions | Free | 0 Kč | – |

Free tarif odpovídá zhruba **4 000–6 000 zpracovaným zprávám denně** (výpočet v `docs/ANALYZA.md`). Při vyšším provozu: **Workers Paid 5 USD/měsíc** (obsahuje i vyšší limity D1). Žádná bezplatná služba negarantuje 100% dostupnost (bez SLA); nezpracované události se opakují a Meta webhooky při chybě doručuje znovu.

## Struktura projektu

```
worker/            Cloudflare Worker (Hono)
  routes/          REST API (auth, workspace, accounts, automations, crm, inbox, stats, simulate, webhooks)
  engine/          dispatch (výběr spouštěče), runner (provádění scénáře), processor (fronta), store
  channels/        adaptéry kanálů: instagram/, sandbox (simulace)
  jobs/cron.ts     opakování, čekání, obnova tokenů, retence
  auth/, lib/      session, role, crypto, logy, statistiky, rate limit
shared/            kód sdílený s frontendem (flow schéma + validace, spouštěče, šablony)
web/               React aplikace
migrations/        SQL migrace D1
test/              testy (Workers runtime + D1)
docs/              analýza a dokumentace API
```

## Bezpečnost a GDPR – co je technicky zajištěno

Hesla PBKDF2-SHA256 · session token v DB jen jako SHA-256 hash · cookie HttpOnly/Secure/SameSite · CSRF (vlastní hlavička + kontrola Origin) · role a oddělení dat podle pracovního prostoru a účtu · tokeny šifrované AES-256-GCM · ověření podpisu webhooků · validace vstupů (Zod) · parametrizované SQL dotazy · CSP a bezpečnostní hlavičky · rate limiting přihlášení a odesílání · audit log · obsah zpráv se neukládá do technických logů · nastavitelná retence · export a výmaz dat uživatele, kontaktu i celého prostoru. Právní texty jsou šablona, nikoli právně ověřený dokument.
