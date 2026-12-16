import { Hono, type Context } from "hono";
import { z } from "zod";
import { requireAccount, requireRole } from "../auth/middleware";
import { clientIp, loadSession } from "../auth/session";
import { fbDescribeToken, fbGetIgSubscriptions, fbGrantedInstagramIds, fbSubscribeIg, authorizeUrl, exchangeCode, exchangeLongLived, fbAuthorizeUrl, fbExchangeCode, fbGetIgProfile, fbGetSubscriptions, fbListPages, fbLongLived, fbMode, fbSubscribePage, getMe, getSubscriptions, graphVersion, subscribeApp } from "../channels/instagram/api";
import type { AppEnv } from "../env";
import { refreshAccountToken } from "../jobs/cron";
import { decryptSecret, encryptSecret, newId, randomToken } from "../lib/crypto";
import { ApiError, badRequest } from "../lib/errors";
import { audit, writeLog } from "../lib/log";
import type { AccountRow } from "../lib/types";
import { now, safeJson } from "../lib/util";
import { body, zName } from "../lib/validate";

export const accountRoutes = new Hono<AppEnv>();

/** Public shape of an account – never includes the token. */
export function publicAccount(a: AccountRow) {
  const { access_token_enc, permissions, settings, ...rest } = a;
  return { ...rest, has_token: !!access_token_enc, permissions: safeJson<string[]>(permissions, []), settings: safeJson(settings, {}) };
}

const redirectUri = (env: AppEnv["Bindings"], reqUrl: string) => `${(env.APP_URL || new URL(reqUrl).origin).replace(/\/$/, "")}/oauth/instagram/callback`;

accountRoutes.get("/", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM channel_accounts WHERE workspace_id = ? ORDER BY created_at`).bind(c.get("workspaceId")).all<AccountRow>();
  return c.json({ accounts: r.results.map(publicAccount) });
});

/** Starts Meta OAuth (Business Login for Instagram). Returns the URL the browser should open. */
accountRoutes.post("/instagram/connect", requireRole("admin"), async (c) => {
  const env = c.env;
  const need = fbMode(env) ? ["META_APP_ID", "META_CONFIG_ID", "META_APP_SECRET", "ENCRYPTION_KEY"] : ["IG_APP_ID", "IG_APP_SECRET", "ENCRYPTION_KEY"];
  const missing = need.filter((k) => !env[k as keyof typeof env]);
  if (missing.length) throw badRequest(`Instagram nelze připojit – na serveru chybí: ${missing.join(", ")}. Viz sekce Integrace.`);
  const state = randomToken(24);
  await env.DB.prepare(`INSERT INTO oauth_states (state, workspace_id, user_id, expires_at) VALUES (?,?,?,?)`)
    .bind(state, c.get("workspaceId"), c.get("user").id, now() + 15 * 60_000)
    .run();
  const ru = redirectUri(env, c.req.url);
  return c.json({ url: fbMode(env) ? fbAuthorizeUrl(env, ru, state) : authorizeUrl(env, ru, state) });
});

/** Creates a sandbox (test/demo) account – simulated channel that never talks to Meta. */
accountRoutes.post("/sandbox", requireRole("admin"), async (c) => {
  const input = await body(c, z.object({ name: zName }));
  const t = now();
  const id = newId("acc");
  await c.env.DB.prepare(
    `INSERT INTO channel_accounts (id, workspace_id, channel, external_id, username, name, status, created_at, updated_at) VALUES (?,?, 'sandbox', ?, ?, ?, 'active', ?, ?)`,
  )
    .bind(id, c.get("workspaceId"), `sandbox_${id}`, "testovaci_ucet", input.name, t, t)
    .run();
  await audit(c.env.DB, { workspaceId: c.get("workspaceId"), userId: c.get("user").id, action: "account.sandbox_created", target: id, ip: clientIp(c) });
  return c.json({ id });
});

accountRoutes.use("/:aid/*", requireAccount);
accountRoutes.use("/:aid", requireAccount);

accountRoutes.get("/:aid", (c) => c.json({ account: publicAccount(c.get("account")) }));

accountRoutes.patch("/:aid", requireRole("admin"), async (c) => {
  const input = await body(c, z.object({ name: zName.optional() }));
  await c.env.DB.prepare(`UPDATE channel_accounts SET name = COALESCE(?, name), updated_at = ? WHERE id = ?`).bind(input.name ?? null, now(), c.get("account").id).run();
  return c.json({ ok: true });
});

accountRoutes.post("/:aid/refresh-token", requireRole("admin"), async (c) => {
  const acc = c.get("account");
  if (acc.channel !== "instagram" || !acc.access_token_enc) throw badRequest("Účet nemá token k obnovení.");
  if (fbMode(c.env)) throw badRequest("Token se obnovuje opětovným připojením účtu (Připojit Instagram).");
  if (acc.token_refreshed_at && now() - acc.token_refreshed_at < 24 * 3600_000)
    throw badRequest("Meta dovoluje obnovit token nejdříve 24 hodin po jeho vydání.");
  const res = await refreshAccountToken(c.env, acc);
  if (!res.ok) throw badRequest(`Obnova selhala: ${res.error}`);
  return c.json({ ok: true });
});

accountRoutes.post("/:aid/resubscribe", requireRole("admin"), async (c) => {
  const acc = c.get("account");
  if (acc.channel !== "instagram" || !acc.access_token_enc || !c.env.ENCRYPTION_KEY) throw badRequest("Účet nemá platný token.");
  try {
    const tok = await decryptSecret(acc.access_token_enc, c.env.ENCRYPTION_KEY);
    if (fbMode(c.env)) {
      const pageId = safeJson<{ fb_page_id?: string }>(acc.settings, {}).fb_page_id;
      if (pageId) await fbSubscribePage(c.env, pageId, tok);
      else await fbSubscribeIg(c.env, acc.external_id, tok);
    } else await subscribeApp(c.env, tok);
    await c.env.DB.prepare(`UPDATE channel_accounts SET webhook_subscribed = 1, updated_at = ? WHERE id = ?`).bind(now(), acc.id).run();
    return c.json({ ok: true });
  } catch (e) {
    throw badRequest(`Přihlášení k webhookům selhalo: ${(e as Error).message}`);
  }
});

/** Live connection check against the Graph API – nothing is assumed. */
accountRoutes.get("/:aid/diagnostics", async (c) => {
  const acc = c.get("account");
  const checks: { id: string; label: string; ok: boolean; detail?: string }[] = [];
  if (acc.channel === "sandbox") {
    checks.push({ id: "sandbox", label: "Testovací účet", ok: true, detail: "Simulovaný kanál – zprávy se neodesílají na Instagram." });
    return c.json({ checks });
  }
  const env = c.env;
  if (!acc.access_token_enc || !env.ENCRYPTION_KEY) {
    checks.push({ id: "token", label: "Přístupový token", ok: false, detail: "Token chybí – připojte účet znovu." });
    return c.json({ checks });
  }
  let token: string;
  try {
    token = await decryptSecret(acc.access_token_enc, env.ENCRYPTION_KEY);
    checks.push({ id: "decrypt", label: "Dešifrování tokenu", ok: true });
  } catch (e) {
    checks.push({ id: "decrypt", label: "Dešifrování tokenu", ok: false, detail: `${(e as Error).message} (změnil se ENCRYPTION_KEY?)` });
    return c.json({ checks });
  }
  try {
    if (fbMode(env)) {
      const me = await fbGetIgProfile(env, acc.external_id, token);
      checks.push({ id: "api", label: `Graph API ${graphVersion(env)} – profil`, ok: String(me.id) === acc.external_id, detail: `@${me.username}` });
    } else {
      const me = await getMe(env, token);
      checks.push({ id: "api", label: `Graph API ${graphVersion(env)} – profil`, ok: String(me.user_id) === acc.external_id, detail: `@${me.username} (${me.account_type ?? "?"})` });
    }
  } catch (e) {
    checks.push({ id: "api", label: "Graph API – profil", ok: false, detail: (e as Error).message });
  }
  try {
    const pageId = safeJson<{ fb_page_id?: string }>(acc.settings, {}).fb_page_id;
    const subs = fbMode(env) ? (pageId ? await fbGetSubscriptions(env, pageId, token) : await fbGetIgSubscriptions(env, acc.external_id, token)) : await getSubscriptions(env, token);
    const fields = subs.data?.flatMap((d) => d.subscribed_fields ?? []) ?? [];
    checks.push({ id: "webhooks", label: "Odběr webhooků pro účet", ok: fields.includes("messages"), detail: fields.length ? fields.join(", ") : "Účet není přihlášen k odběru – klikněte na „Obnovit odběr webhooků“." });
  } catch (e) {
    checks.push({ id: "webhooks", label: "Odběr webhooků pro účet", ok: false, detail: (e as Error).message });
  }
  const exp = acc.token_expires_at;
  if (fbMode(env) && safeJson<{ fb_page_id?: string }>(acc.settings, {}).fb_page_id) checks.push({ id: "expiry", label: "Platnost tokenu", ok: true, detail: "token stránky nevyprší" });
  else checks.push({ id: "expiry", label: "Platnost tokenu", ok: !!exp && exp > now(), detail: exp ? `do ${new Date(exp).toISOString().slice(0, 10)}` : "neznámá" });
  checks.push({
    id: "last_webhook",
    label: "Poslední přijatý webhook",
    ok: !!acc.last_webhook_at,
    detail: acc.last_webhook_at ? new Date(acc.last_webhook_at).toISOString() : "Zatím žádný – pošlete účtu testovací DM.",
  });
  return c.json({ checks });
});

/** Disconnect keeps data (token removed); `purge` deletes the account with all its data. */
accountRoutes.delete("/:aid", requireRole("admin"), async (c) => {
  const acc = c.get("account");
  const purge = c.req.query("purge") === "1";
  if (purge) await c.env.DB.prepare(`DELETE FROM channel_accounts WHERE id = ?`).bind(acc.id).run();
  else
    await c.env.DB.prepare(`UPDATE channel_accounts SET status = 'disconnected', access_token_enc = NULL, webhook_subscribed = 0, updated_at = ? WHERE id = ?`)
      .bind(now(), acc.id)
      .run();
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: purge ? "account.deleted" : "account.disconnected", target: acc.id, ip: clientIp(c) });
  return c.json({ ok: true });
});

// ───────── OAuth callback (browser redirect, mounted at /oauth) ─────────
export const oauthRoutes = new Hono<AppEnv>();

oauthRoutes.get("/instagram/callback", async (c) => {
  const env = c.env;
  const back = (q: string) => c.redirect(`/accounts?${q}`);
  const err = c.req.query("error_description") || c.req.query("error");
  if (err) return back(`error=${encodeURIComponent(`Meta autorizaci zamítla: ${err}`)}`);
  const code = c.req.query("code");
  const state = c.req.query("state");
  if (!code || !state) return back("error=" + encodeURIComponent("Chybí autorizační kód."));

  const st = await env.DB.prepare(`DELETE FROM oauth_states WHERE state = ? RETURNING workspace_id, user_id, expires_at`).bind(state).first<{ workspace_id: string; user_id: string; expires_at: number }>();
  if (!st || st.expires_at < now()) return back("error=" + encodeURIComponent("Platnost přihlášení vypršela, zkuste to znovu."));
  // The browser must still be logged in as the user who started the flow.
  const session = await loadSession(c);
  if (!session || session.user.id !== st.user_id) return back("error=" + encodeURIComponent("Relace nesouhlasí – přihlaste se a zkuste to znovu."));

  try {
    if (fbMode(env)) return await connectViaFacebook(c, env, code, st);
    const short = await exchangeCode(env, code, redirectUri(env, c.req.url));
    const long = await exchangeLongLived(env, short.shortToken);
    const me = await getMe(env, long.access_token);
    const igId = String(me.user_id ?? short.userId);
    const t = now();
    const enc = await encryptSecret(long.access_token, env.ENCRYPTION_KEY!);

    const existing = await env.DB.prepare(`SELECT id, workspace_id FROM channel_accounts WHERE channel = 'instagram' AND external_id = ?`).bind(igId).first<{ id: string; workspace_id: string }>();
    if (existing && existing.workspace_id !== st.workspace_id) throw new ApiError(409, "Tento Instagram účet je už připojen v jiném pracovním prostoru.");
    const id = existing?.id ?? newId("acc");
    await env.DB.prepare(
      `INSERT INTO channel_accounts (id, workspace_id, channel, external_id, username, name, avatar_url, status, access_token_enc, token_expires_at, token_refreshed_at, permissions, created_at, updated_at)
       VALUES (?1, ?2, 'instagram', ?3, ?4, ?5, ?6, 'active', ?7, ?8, ?9, ?10, ?9, ?9)
       ON CONFLICT (channel, external_id) DO UPDATE SET username = excluded.username, name = excluded.name, avatar_url = excluded.avatar_url,
         status = 'active', status_detail = NULL, access_token_enc = excluded.access_token_enc, token_expires_at = excluded.token_expires_at,
         token_refreshed_at = excluded.token_refreshed_at, permissions = excluded.permissions, updated_at = excluded.updated_at`,
    )
      .bind(id, st.workspace_id, igId, me.username ?? null, me.name ?? null, me.profile_picture_url ?? null, enc, t + long.expires_in * 1000, t, JSON.stringify(short.permissions))
      .run();

    let subscribed = false;
    try {
      await subscribeApp(env, long.access_token);
      subscribed = true;
    } catch (e) {
      await writeLog(env.DB, { workspaceId: st.workspace_id, accountId: id, level: "error", type: "oauth", result: "failed", message: `Přihlášení k webhookům selhalo: ${(e as Error).message}` });
    }
    await env.DB.prepare(`UPDATE channel_accounts SET webhook_subscribed = ? WHERE id = ?`).bind(subscribed ? 1 : 0, id).run();
    await writeLog(env.DB, { workspaceId: st.workspace_id, accountId: id, level: "info", type: "oauth", result: "ok", message: `Instagram účet @${me.username} připojen.` });
    await audit(env.DB, { workspaceId: st.workspace_id, userId: st.user_id, action: "account.connected", target: id, ip: clientIp(c) });
    return back(`connected=${id}${subscribed ? "" : "&warning=webhooks"}`);
  } catch (e) {
    const msg = (e as Error).message;
    await writeLog(env.DB, { workspaceId: st.workspace_id, level: "error", type: "oauth", result: "failed", message: `Připojení Instagramu selhalo: ${msg}` });
    return back("error=" + encodeURIComponent(`Připojení selhalo: ${msg}`));
  }
});


/** Facebook Login for Business: connects every Instagram professional account linked to a Page the user granted. */
async function connectViaFacebook(
  c: Context<AppEnv>,
  env: AppEnv["Bindings"],
  code: string,
  st: { workspace_id: string; user_id: string },
) {
  const back = (q: string) => c.redirect(`/accounts?${q}`);
  const short = await fbExchangeCode(env, code, redirectUri(env, c.req.url));
  const long = await fbLongLived(env, short.access_token);
  const allPages = await fbListPages(env, long.access_token);
  const pages: { id?: string; token: string; ig: { id: string; username?: string; name?: string; profile_picture_url?: string } }[] = [];
  for (const p of allPages)
    if (p.access_token && p.instagram_business_account) pages.push({ id: p.id, token: p.access_token, ig: p.instagram_business_account });
  if (!pages.length) {
    // No Page permissions in the login configuration: use the Instagram accounts granted directly (granular scopes).
    let ids: string[] = [];
    let detail = "";
    try {
      ids = await fbGrantedInstagramIds(env, long.access_token);
    } catch (e) {
      detail = (e as Error).message;
    }
    for (const igId of ids) {
      try {
        const ig = await fbGetIgProfile(env, igId, long.access_token);
        pages.push({ token: long.access_token, ig: { id: String(ig.id ?? igId), username: ig.username, name: ig.name, profile_picture_url: ig.profile_picture_url } });
      } catch (e) {
        detail = (e as Error).message;
      }
    }
    if (!pages.length)
      throw new ApiError(
        400,
        `Nenalezen žádný přiřazený Instagram profesionální účet (stránek: ${allPages.length}, přiřazených Instagram účtů: ${ids.length}${detail ? `, chyba: ${detail}` : ""}; ${await fbDescribeToken(env, long.access_token)}). V přihlašovacím okně vyberte Instagram účet.`,
      );
  }
  const t = now();
  let lastId = "";
  let allSubscribed = true;
  for (const p of pages) {
    const ig = p.ig;
    const existing = await env.DB.prepare(`SELECT id, workspace_id FROM channel_accounts WHERE channel = 'instagram' AND external_id = ?`).bind(ig.id).first<{ id: string; workspace_id: string }>();
    if (existing && existing.workspace_id !== st.workspace_id) throw new ApiError(409, "Tento Instagram účet je už připojen v jiném pracovním prostoru.");
    const id = existing?.id ?? newId("acc");
    const enc = await encryptSecret(p.token, env.ENCRYPTION_KEY!);
    await env.DB.prepare(
      `INSERT INTO channel_accounts (id, workspace_id, channel, external_id, username, name, avatar_url, status, access_token_enc, token_expires_at, token_refreshed_at, permissions, settings, created_at, updated_at)
       VALUES (?1, ?2, 'instagram', ?3, ?4, ?5, ?6, 'active', ?7, ?10, ?8, '[]', ?9, ?8, ?8)
       ON CONFLICT (channel, external_id) DO UPDATE SET username = excluded.username, name = excluded.name, avatar_url = excluded.avatar_url,
         status = 'active', status_detail = NULL, access_token_enc = excluded.access_token_enc, token_expires_at = excluded.token_expires_at,
         token_refreshed_at = excluded.token_refreshed_at, settings = json_patch(channel_accounts.settings, excluded.settings), updated_at = excluded.updated_at`,
    )
      .bind(id, st.workspace_id, ig.id, ig.username ?? null, ig.name ?? null, ig.profile_picture_url ?? null, enc, t, JSON.stringify(p.id ? { fb_page_id: p.id } : {}), p.id || !long.expires_in ? null : t + long.expires_in * 1000)
      .run();
    let subscribed = false;
    try {
      if (p.id) await fbSubscribePage(env, p.id, p.token);
      else await fbSubscribeIg(env, ig.id, p.token);
      subscribed = true;
    } catch (e) {
      await writeLog(env.DB, { workspaceId: st.workspace_id, accountId: id, level: "error", type: "oauth", result: "failed", message: `Přihlášení k webhookům selhalo: ${(e as Error).message}` });
    }
    allSubscribed &&= subscribed;
    await env.DB.prepare(`UPDATE channel_accounts SET webhook_subscribed = ? WHERE id = ?`).bind(subscribed ? 1 : 0, id).run();
    await writeLog(env.DB, { workspaceId: st.workspace_id, accountId: id, level: "info", type: "oauth", result: "ok", message: `Instagram účet @${ig.username} připojen (přes Facebook stránku).` });
    await audit(env.DB, { workspaceId: st.workspace_id, userId: st.user_id, action: "account.connected", target: id, ip: clientIp(c) });
    lastId = id;
  }
  return back(`connected=${lastId}${allSubscribed ? "" : "&warning=webhooks"}`);
}
