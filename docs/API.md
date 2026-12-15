# FlowDesk – REST API

Všechny cesty pod `/api` vrací JSON. Chyby: `{ "error": "zpráva", "code"?: "...", "details"?: {...} }` s HTTP 400/401/403/404/409/429/500/503.

**Autentizace:** session cookie `fd_session` (HttpOnly) získaná přes `/api/auth/login` nebo `/api/auth/signup`.
**CSRF:** každý požadavek na `/api` musí mít hlavičku `x-flowdesk: 1`; požadavky s cizím `Origin` jsou odmítnuty.
**Role:** `viewer` < `agent` < `admin` < `owner`. Čtení smí každý člen; zápis vyžaduje roli uvedenou níže.
**Účet:** zdroje jednoho Instagram účtu jsou pod `/api/a/:accountId/...` a server ověřuje, že účet patří vašemu pracovnímu prostoru.

## Veřejné (bez přihlášení)

| Metoda | Cesta | Popis |
|---|---|---|
| GET | `/health` | Stav DB a cronu |
| GET | `/webhooks/instagram` | Ověření webhooku (hub.challenge) |
| POST | `/webhooks/instagram` | Příjem událostí, vyžaduje platný `X-Hub-Signature-256` |
| GET | `/oauth/instagram/callback` | Návrat z Meta OAuth (vyžaduje platný `state` a session) |
| GET | `/api/auth/status` | Zda je otevřená registrace |
| POST | `/api/auth/signup` | `{name, email, password, workspace?}` |
| POST | `/api/auth/login` | `{email, password}` (rate limit) |

## Uživatel – `/api/auth`

| Metoda | Cesta | Popis |
|---|---|---|
| POST | `/logout` | Odhlášení |
| GET / PATCH | `/me` | Profil; PATCH `{name?, locale?, timezone?, theme?, notify_prefs?}` |
| POST | `/me/password` | `{current, next}` – odhlásí ostatní relace |
| GET | `/me/sessions` | Aktivní relace |
| POST | `/me/sessions/revoke-others` | Odhlásit ostatní relace |
| GET | `/me/export` | Export osobních údajů (JSON) |
| POST | `/me/delete` | `{password, confirm: "SMAZAT"}` |

## Pracovní prostor – `/api`

| Metoda | Cesta | Role | Popis |
|---|---|---|---|
| GET | `/meta` | – | Katalog spouštěčů a šablon |
| GET / PATCH | `/workspace` | admin (PATCH) | Název, členové, nastavení (`log_retention_days`, `human_takeover_hours`, `human_agent_tag`) |
| POST | `/workspace/members` | admin | `{email, name, role, password}` |
| PATCH / DELETE | `/workspace/members/:userId` | admin | Změna role / odebrání |
| GET | `/workspace/export` | owner | Export všech dat (bez tokenů) |
| GET | `/notifications` · POST `/notifications/read` | – | Upozornění |
| GET | `/logs?level=&type=&account_id=&automation_id=&before=` | – | Systémové logy (100 na stránku) |
| GET | `/audit` | admin | Audit log |
| GET | `/integrations/status` | – | Stav konfigurace (jen boolean), URL pro Meta, cron |

## Účty – `/api/accounts`

| Metoda | Cesta | Role | Popis |
|---|---|---|---|
| GET | `/` | – | Seznam účtů (nikdy neobsahuje token) |
| POST | `/instagram/connect` | admin | Vrátí `{url}` pro Meta OAuth |
| POST | `/sandbox` | admin | `{name}` – testovací účet |
| GET / PATCH | `/:aid` | admin (PATCH) | Detail / přejmenování |
| POST | `/:aid/refresh-token` | admin | Obnova long-lived tokenu (≥ 24 h od vydání) |
| POST | `/:aid/resubscribe` | admin | Znovu přihlásit odběr webhooků |
| GET | `/:aid/diagnostics` | – | Živé kontroly proti Graph API |
| DELETE | `/:aid[?purge=1]` | admin | Odpojit (smaže token) / smazat se všemi daty |

## Zdroje účtu – `/api/a/:aid`

### Automatizace (zápis: admin)

| Metoda | Cesta | Popis |
|---|---|---|
| GET / POST | `/automations` | Seznam (se spouštěči a statistikou 30 dní) / vytvoření `{name, description?, flow?}` |
| GET / PATCH / DELETE | `/automations/:id` | Detail s `issues` / přejmenování / smazání |
| PUT | `/automations/:id/draft` | Autosave konceptu `{flow}` |
| POST | `/automations/:id/discard-draft` | Zahodit koncept |
| POST | `/automations/:id/publish` | `{flow}` – validace, 400 `invalid_flow` s `details.issues` |
| POST | `/automations/:id/activate` · `/deactivate` · `/duplicate` | |
| GET | `/automations/:id/runs?status=` | Posledních 100 běhů |
| GET | `/automations/:id/stats?from=&to=&tz_offset=` | Časová řada + srovnání |
| GET | `/runs/:runId` · POST `/runs/:runId/retry` · `/runs/:runId/cancel` | Detail s kroky, opakování, zrušení |
| GET / POST | `/triggers[?type=]` | Spouštěče; POST `{automation_id, type, name?, config, priority?, active?}` |
| PATCH / DELETE | `/triggers/:tid` | |
| POST | `/templates/:tid/install` | Instalace šablony jako koncept |

### CRM (kontakty: agent, štítky a pole: admin)

| Metoda | Cesta | Popis |
|---|---|---|
| GET | `/contacts?q=&status=&tag=&no_tag=&sort=last\|created\|oldest\|name&limit=&offset=` | |
| GET | `/contacts/export?format=csv\|json` | Export (ochrana proti CSV injection) |
| GET / PATCH / DELETE | `/contacts/:id` | Detail / `{status?, name?}` / výmaz |
| GET | `/contacts/:id/export` | GDPR export kontaktu |
| POST / DELETE | `/contacts/:id/tags[/:tagId]` | `{tag_id}` |
| PUT | `/contacts/:id/fields/:fieldId` | `{value}` (převod podle typu pole) |
| POST / DELETE | `/contacts/:id/notes[/:noteId]` | `{body}` |
| POST | `/contacts/bulk` | `{ids, action: add_tag\|remove_tag\|set_status\|delete, tag_id?, status?}` |
| GET / POST / PATCH / DELETE | `/tags[/:id]` | `{name, color}` |
| GET / POST / PATCH / DELETE | `/fields[/:id]` | `{name, key, type: text\|number\|date\|boolean\|select, options?}` |

### Inbox (zápis: agent)

| Metoda | Cesta | Popis |
|---|---|---|
| GET | `/conversations?status=&mode=&unread=1&mine=1&tag=&q=&before=` | |
| GET | `/conversations/:id` | Zprávy, štítky, běhy, stav 24h okna |
| POST | `/conversations/:id/messages` | `{text}` – ruční odpověď (převezme konverzaci) |
| POST | `/conversations/:id/takeover` · `release` · `resolve` · `reopen` · `read` | |
| GET | `/comments?trigger_id=` | Zpracované komentáře |
| GET | `/media` | Poslední příspěvky z Instagram API |

### Statistiky a simulátor

| Metoda | Cesta | Popis |
|---|---|---|
| GET | `/stats?from=&to=&tz_offset=&bucket=` | Součty, předchozí období, řada, top automatizace |
| GET | `/activity` | Nedávná aktivita pro dashboard |
| GET | `/simulate?username=` | Stav testovací konverzace |
| POST | `/simulate` | `{type: dm\|story_reply\|story_mention\|comment\|quick_reply, username, text?, media_id?, payload?, automation_id?}` (admin) |
| POST | `/simulate/reset` | Smaže testovací kontakty účtu |

Testovací provoz nikdy nevolá Meta API a nezapočítává se do statistik ani CRM.
