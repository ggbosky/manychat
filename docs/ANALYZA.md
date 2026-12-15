# FlowDesk – technická analýza (Fáze 1)

Stav k 15. 12. 2026. Údaje o limitech a API byly ověřeny v aktuální dokumentaci Meta a Cloudflare
(odkazy na konci). Platformy mění podmínky často – před ostrým provozem je znovu zkontrolujte.

## 1. Co skutečně nabízí Meta (Instagram API with Instagram Login)

FlowDesk používá **Instagram API with Instagram Login** (host `graph.instagram.com`). Nevyžaduje
propojenou Facebook stránku – stačí profesionální Instagram účet (Business nebo Creator).

| Funkce | Podpora API | Poznámka / omezení |
|---|---|---|
| Příjem DM (webhook `messages`) | ✅ Ano | Aplikace musí být v režimu **Live**, účet musí mít povolený přístup ke zprávám. |
| Odeslání textové zprávy | ✅ Ano | `POST /{IG_ID}/messages`. Pouze do **24 h** od poslední zprávy uživatele. |
| Rychlé odpovědi (quick replies) | ✅ Ano | Max. 13 tlačítek, text tlačítka max. 20 znaků. |
| Odkaz / šablona s tlačítkem | ✅ Ano | Generic template s tlačítkem `web_url`. |
| Obrázek / video / audio podle URL | ✅ Ano | Soubor musí být veřejně dostupný přes HTTPS. |
| Klíčová slova | ✅ (logika FlowDesku) | Vyhodnocuje se na serveru nad textem přijaté DM. |
| Komentář pod příspěvkem (webhook `comments`) | ✅ Ano | Vyžaduje **Advanced Access** (App Review). |
| Veřejná odpověď na komentář | ✅ Ano | `POST /{comment_id}/replies`, oprávnění `instagram_business_manage_comments`. |
| Soukromá odpověď na komentář (private reply) | ✅ Ano, s omezením | **Jen 1 zpráva** na komentář, do **7 dnů** od komentáře. Další zprávy až po odpovědi uživatele. |
| Odpověď na Story (story reply) | ✅ Ano | Přijde jako DM s `reply_to.story`. GIF a nálepky webhook nepodporuje. |
| Zmínka ve Story (story mention) | ✅ Ano | Příloha `story_mention`. Od soukromých účtů jen pokud vás sledují. |
| Reakce na Story (emoji „like“) | ⚠️ Omezeně | Reakce přicházejí jako `message_reactions` na zprávy; samostatná událost „reakce na story“ není zaručená. FlowDesk ji proto **nenabízí** jako trigger. |
| Postback (tlačítko) | ✅ Ano | Webhook `messaging_postbacks`. |
| Potvrzení o přečtení | ⚠️ Volitelně | Webhook `messaging_seen` – zobrazí se jen pokud skutečně přijde. Doručenky Instagram neposílá → FlowDesk zobrazuje jen „Odesláno“ / „Chyba“ / „Přečteno“ (jen při skutečné události). |
| Profil kontaktu (jméno, username, foto) | ✅ Ano | `GET /{IGSID}?fields=name,username,profile_pic` – jen u uživatelů, kteří účtu napsali. URL fotky expiruje. |
| Odeslání zprávy jako první (cold DM) | ❌ Ne | API to nepovoluje. Komunikaci vždy zahajuje uživatel (DM, komentář, story). |
| Zprávy po 24 h okně | ❌ / ⚠️ | Pouze tag `HUMAN_AGENT` (do 7 dnů, **jen ruční odpověď člověka**, vyžaduje schválené oprávnění). Automatizace mimo okno nesmí posílat. |
| Hromadné rozesílky (broadcast) | ❌ Ne | Mimo 24h okno nejsou povolené – FlowDesk je neimplementuje. |
| Live komentáře | ⚠️ | Webhook `live_comments` existuje, private reply jen během vysílání. Zatím neimplementováno. |

### Autorizace
- OAuth: `https://www.instagram.com/oauth/authorize` → kód → `POST https://api.instagram.com/oauth/access_token`
  (krátkodobý token, 1 h) → `GET graph.instagram.com/access_token?grant_type=ig_exchange_token` (dlouhodobý, 60 dní).
- Obnova: `GET graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` – token musí být starší 24 h
  a nesmí být expirovaný. **FlowDesk obnovuje tokeny automaticky** (cron), 10 dní před expirací.
- Oprávnění: `instagram_business_basic`, `instagram_business_manage_messages`, `instagram_business_manage_comments`.
- Pro webhooky na konkrétní účet: `POST graph.instagram.com/{ver}/me/subscribed_apps?subscribed_fields=messages,comments,messaging_postbacks,messaging_seen,message_reactions`.
- Ostré použití pro cizí účty vyžaduje **App Review** a **Business Verification**. Pro vlastní účty (role
  v aplikaci) funguje Standard Access – to je cesta pro začátek.

### Podpis webhooků
`X-Hub-Signature-256: sha256=<HMAC-SHA256(raw body, app secret)>`. Dokumentace není jednoznačná, zda u
Instagram Login podepisuje Meta App Secret, nebo Instagram App Secret – FlowDesk ověřuje proti oběma
nastaveným tajemstvím, porovnání v konstantním čase. Bez platného podpisu se nic nezpracuje.

## 2. Cloudflare – bezplatné limity (Workers Free)

| Služba | Limit zdarma | Dopad na FlowDesk |
|---|---|---|
| Workers – požadavky | 100 000 / den | Webhooky + API + statické soubory. Statické assety se do limitu **nepočítají**. Malý/střední provoz OK. |
| Workers – CPU | 10 ms / požadavek | Čekání na síť/DB se nepočítá. Kritické: hashování hesel (PBKDF2) – viz rizika. |
| Workers – subrequesty | 50 / požadavek | Engine má limit kroků na běh, aby se vešel. |
| Cron Triggers | 5 / účet | FlowDesk používá **1** (každou minutu). |
| D1 – úložiště | 5 GB / účet, 500 MB / databáze | Desítky tisíc kontaktů a stovky tisíc zpráv. Retence čistí staré logy. |
| D1 – čtení řádků | 5 mil. / den | Statistiky jsou předpočítané (hodinové agregace) – dashboard nečte celé tabulky. |
| D1 – zápisy řádků | 100 000 / den | Jedna příchozí DM s odpovědí ≈ 15–25 zápisů → cca **4 000–6 000 zpracovaných zpráv/den**. |
| Queues | 10 000 operací / den | **Nepoužíváme** – fronta je v D1 + cron, aby nebyla další závislost. |

Po překročení denního limitu D1 vrací chyby do půlnoci UTC → webhooky se nezpracují (Meta je opakuje
jen omezeně). Pro vyšší provoz je nutný **Workers Paid (5 USD/měsíc)** – na to FlowDesk upozorní v logu.

## 3. Architektura

```
Instagram ──webhook──▶ Cloudflare Worker (Hono)
                         ├─ /webhooks/instagram  → ověření podpisu → uložení do webhook_events (dedupe)
                         │                          → 200 OK ihned → zpracování přes ctx.waitUntil
                         ├─ /api/*                 → REST API pro dashboard (session cookie)
                         ├─ statické soubory       → React SPA (Workers Static Assets)
                         └─ scheduled (cron 1×/min) → nezpracované události, čekající běhy (Wait),
                                                      retry, obnova tokenů, retence, kontrola zdraví
                       Cloudflare D1 (SQLite)
```

- **Jeden Worker** = jedna URL, žádný CORS, nulové náklady. Frontend je součástí nasazení.
- **Kanálová vrstva** (`worker/channels`): rozhraní `ChannelAdapter`. Implementace: `instagram` (ostrá)
  a `sandbox` (testovací – nic neodesílá, jasně označený). Messenger/WhatsApp/Telegram mají místo
  v architektuře, ale v1 je **neimplementuje** (žádné falešné integrace).
- **Engine** (`worker/engine`) je nezávislý na kanálu: normalizovaná událost → kontakt/konverzace →
  výběr triggeru podle priority → běh flow (uzly + hrany) → akce přes adapter.
- **Spolehlivost:** idempotence (unikátní klíč události, `mid` zprávy), lease zámky na konverzaci
  (sériové zpracování zpráv jednoho kontaktu), limity kroků (50/běh), hloubka vnoření automatizací (3),
  limit běhů na kontakt (10/min), ignorování echo zpráv (ochrana proti smyčce), retry s exponenciálním
  odstupem (max. 4 pokusy), obnova po výpadku přes cron.

## 4. Datový model (zkráceně)
`users`, `sessions`, `workspaces`, `workspace_members` (role), `channel_accounts` (šifrované tokeny),
`contacts`, `contact_tags`, `contact_field_values`, `contact_notes`, `conversations`, `messages`,
`tags`, `custom_fields`, `automations` (flow JSON + koncept), `triggers` (keyword/comment/story/dm),
`automation_runs`, `run_steps`, `webhook_events`, `comment_events`, `stats_hourly`, `system_logs`,
`notifications`, `audit_log`, `rate_limits`, `settings`. Viz `migrations/`.

## 5. Rizika
1. **CPU 10 ms (Free):** PBKDF2 se 100 000 iteracemi může limit překročit (chyba 1102). Počet iterací je
   konfigurovatelný (`PBKDF2_ITERATIONS`) a uložený u každého hashe → lze změnit bez rozbití účtů.
2. **App Review Meta:** komentáře (Advanced Access) a cizí účty vyžadují schválení Meta – mimo naši kontrolu.
3. **Spolehlivost webhooků Meta:** komunita hlásí občas nedoručené DM webhooky. FlowDesk to nemůže
   opravit, ale loguje každou přijatou událost a stav webhooku je v Diagnostice.
4. **Denní limity D1** – viz výše; řešení = Workers Paid.
5. **Wait bloky** delší než 24 h narazí na okno zpráv – editor na to upozorňuje, engine odeslání odmítne.
6. **Žádná SLA zdarma** – Cloudflare Free negarantuje 100% dostupnost.

## Zdroje
- Meta – Send Messages (Instagram Login): https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/messaging-api
- Meta – Private Replies: https://developers.facebook.com/docs/instagram-platform/private-replies/
- Meta – Business Login for Instagram: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/business-login
- Meta – Refresh Access Token: https://developers.facebook.com/documentation/instagram-platform/reference/refresh_access_token
- Meta – Webhooks setup: https://developers.facebook.com/documentation/instagram-platform/webhooks/setup
- Meta – Story mention: https://developers.facebook.com/documentation/business-messaging/instagram-messaging/features/story-mention
- Cloudflare – Workers limits: https://developers.cloudflare.com/workers/platform/limits
- Cloudflare – D1 limits/pricing: https://developers.cloudflare.com/d1/platform/limits , https://developers.cloudflare.com/d1/platform/pricing/
- Cloudflare – Queues free plan: https://developers.cloudflare.com/changelog/post/2026-02-04-queues-free-plan/
