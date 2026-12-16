import { Hono } from "hono";
import { z } from "zod";
import { requireRole } from "../auth/middleware";
import { clientIp } from "../auth/session";
import type { AppEnv } from "../env";
import { getState, CRON_STALE_MS } from "../jobs/cron";
import { hashPassword, newId } from "../lib/crypto";
import { badRequest, forbidden, notFound } from "../lib/errors";
import { audit } from "../lib/log";
import { now, safeJson } from "../lib/util";
import { body, zEmail, zName, zPassword } from "../lib/validate";
import { DEFAULT_SUBSCRIBED_FIELDS, fbMode, graphVersion, IG_SCOPES } from "../channels/instagram/api";

export const workspaceRoutes = new Hono<AppEnv>();

export interface WorkspaceSettings {
  log_retention_days: number;
  /** Hours after which a human takeover returns the conversation to automations (0 = never). */
  human_takeover_hours: number;
  /** Meta-approved HUMAN_AGENT tag allows manual replies up to 7 days. */
  human_agent_tag: boolean;
}

export async function getWorkspaceSettings(db: D1Database, wsId: string): Promise<WorkspaceSettings> {
  const r = await db.prepare(`SELECT settings FROM workspaces WHERE id = ?`).bind(wsId).first<{ settings: string }>();
  return { log_retention_days: 30, human_takeover_hours: 0, human_agent_tag: false, ...safeJson(r?.settings, {}) };
}

workspaceRoutes.get("/workspace", async (c) => {
  const wsId = c.get("workspaceId");
  const [ws, members] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id, name, created_at FROM workspaces WHERE id = ?`).bind(wsId),
    c.env.DB.prepare(
      `SELECT u.id, u.name, u.email, m.role, m.created_at FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY m.created_at`,
    ).bind(wsId),
  ]);
  return c.json({ workspace: ws.results[0], settings: await getWorkspaceSettings(c.env.DB, wsId), members: members.results, role: c.get("role") });
});

workspaceRoutes.patch("/workspace", requireRole("admin"), async (c) => {
  const input = await body(
    c,
    z.object({
      name: zName.optional(),
      settings: z
        .object({
          log_retention_days: z.number().int().min(7).max(365).optional(),
          human_takeover_hours: z.number().int().min(0).max(720).optional(),
          human_agent_tag: z.boolean().optional(),
        })
        .optional(),
    }),
  );
  const wsId = c.get("workspaceId");
  const settings = { ...(await getWorkspaceSettings(c.env.DB, wsId)), ...(input.settings ?? {}) };
  await c.env.DB.prepare(`UPDATE workspaces SET name = COALESCE(?, name), settings = ? WHERE id = ?`).bind(input.name ?? null, JSON.stringify(settings), wsId).run();
  await audit(c.env.DB, { workspaceId: wsId, userId: c.get("user").id, action: "workspace.updated", ip: clientIp(c) });
  return c.json({ ok: true, settings });
});

// ───────── Team & roles ─────────
workspaceRoutes.post("/workspace/members", requireRole("admin"), async (c) => {
  const input = await body(c, z.object({ email: zEmail, name: zName, role: z.enum(["admin", "agent", "viewer"]), password: zPassword }));
  const wsId = c.get("workspaceId");
  let user = await c.env.DB.prepare(`SELECT id FROM users WHERE email = ?`).bind(input.email).first<{ id: string }>();
  const t = now();
  if (!user) {
    user = { id: newId("usr") };
    await c.env.DB.prepare(`INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?,?,?,?,?,?)`)
      .bind(user.id, input.email, input.name, await hashPassword(input.password, Number(c.env.PBKDF2_ITERATIONS)), t, t)
      .run();
  }
  const r = await c.env.DB.prepare(`INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?,?,?,?)`).bind(wsId, user.id, input.role, t).run();
  if (r.meta.changes !== 1) throw badRequest("Uživatel už je členem týmu.");
  await audit(c.env.DB, { workspaceId: wsId, userId: c.get("user").id, action: "member.added", target: input.email, ip: clientIp(c) });
  return c.json({ ok: true });
});

workspaceRoutes.patch("/workspace/members/:userId", requireRole("admin"), async (c) => {
  const input = await body(c, z.object({ role: z.enum(["owner", "admin", "agent", "viewer"]) }));
  const wsId = c.get("workspaceId");
  const target = c.req.param("userId");
  if (input.role === "owner" && c.get("role") !== "owner") throw forbidden("Roli vlastníka může přidělit jen vlastník.");
  const cur = await c.env.DB.prepare(`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`).bind(wsId, target).first<{ role: string }>();
  if (!cur) throw notFound();
  if (cur.role === "owner" && c.get("role") !== "owner") throw forbidden();
  if (cur.role === "owner" && input.role !== "owner") {
    const owners = await c.env.DB.prepare(`SELECT COUNT(*) AS c FROM workspace_members WHERE workspace_id = ? AND role = 'owner'`).bind(wsId).first<{ c: number }>();
    if ((owners?.c ?? 0) <= 1) throw badRequest("Tým musí mít alespoň jednoho vlastníka.");
  }
  await c.env.DB.prepare(`UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?`).bind(input.role, wsId, target).run();
  await audit(c.env.DB, { workspaceId: wsId, userId: c.get("user").id, action: "member.role_changed", target: `${target}:${input.role}`, ip: clientIp(c) });
  return c.json({ ok: true });
});

workspaceRoutes.delete("/workspace/members/:userId", requireRole("admin"), async (c) => {
  const wsId = c.get("workspaceId");
  const target = c.req.param("userId");
  const cur = await c.env.DB.prepare(`SELECT role FROM workspace_members WHERE workspace_id = ? AND user_id = ?`).bind(wsId, target).first<{ role: string }>();
  if (!cur) throw notFound();
  if (cur.role === "owner") throw badRequest("Vlastníka nelze odebrat. Nejdřív mu změňte roli.");
  await c.env.DB.prepare(`DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?`).bind(wsId, target).run();
  await audit(c.env.DB, { workspaceId: wsId, userId: c.get("user").id, action: "member.removed", target, ip: clientIp(c) });
  return c.json({ ok: true });
});

// ───────── Notifications ─────────
workspaceRoutes.get("/notifications", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM notifications WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 50`).bind(c.get("workspaceId")).all();
  const unread = await c.env.DB.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE workspace_id = ? AND read_at IS NULL`).bind(c.get("workspaceId")).first<{ c: number }>();
  return c.json({ notifications: r.results, unread: unread?.c ?? 0 });
});

workspaceRoutes.post("/notifications/read", async (c) => {
  const input = await body(c, z.object({ ids: z.array(z.string().max(64)).max(100).optional() }));
  const wsId = c.get("workspaceId");
  if (input.ids?.length) {
    await c.env.DB.batch(input.ids.map((id) => c.env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE id = ? AND workspace_id = ? AND read_at IS NULL`).bind(now(), id, wsId)));
  } else {
    await c.env.DB.prepare(`UPDATE notifications SET read_at = ? WHERE workspace_id = ? AND read_at IS NULL`).bind(now(), wsId).run();
  }
  return c.json({ ok: true });
});

// ───────── Logs & audit ─────────
workspaceRoutes.get("/logs", async (c) => {
  const q = c.req.query();
  const where = ["l.workspace_id = ?"];
  const args: unknown[] = [c.get("workspaceId")];
  if (q.account_id) (where.push("l.account_id = ?"), args.push(q.account_id));
  if (q.level && ["info", "warn", "error"].includes(q.level)) (where.push("l.level = ?"), args.push(q.level));
  if (q.type && /^[a-z]+$/.test(q.type)) (where.push("l.type = ?"), args.push(q.type));
  if (q.automation_id) (where.push("l.automation_id = ?"), args.push(q.automation_id));
  if (q.before && /^\d+$/.test(q.before)) (where.push("l.created_at < ?"), args.push(Number(q.before)));
  const r = await c.env.DB.prepare(
    `SELECT l.*, a.name AS automation_name FROM system_logs l LEFT JOIN automations a ON a.id = l.automation_id
     WHERE ${where.join(" AND ")} ORDER BY l.created_at DESC LIMIT 100`,
  )
    .bind(...args)
    .all();
  return c.json({ logs: r.results });
});

workspaceRoutes.get("/audit", requireRole("admin"), async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.workspace_id = ? ORDER BY a.created_at DESC LIMIT 200`,
  )
    .bind(c.get("workspaceId"))
    .all();
  return c.json({ audit: r.results });
});

// ───────── Integrations / diagnostics ─────────
workspaceRoutes.get("/integrations/status", async (c) => {
  const env = c.env;
  const base = (env.APP_URL || new URL(c.req.url).origin).replace(/\/$/, "");
  const heartbeat = await getState<{ at: number; events: number; runs: number; ms: number }>(env.DB, "cron_heartbeat");
  const pending = await env.DB.prepare(`SELECT COUNT(*) AS c FROM webhook_events WHERE status IN ('pending','failed') AND next_attempt_at < ?`).bind(Number.MAX_SAFE_INTEGER).first<{ c: number }>();
  const lastWebhook = await env.DB.prepare(`SELECT MAX(last_webhook_at) AS t FROM channel_accounts WHERE workspace_id = ?`).bind(c.get("workspaceId")).first<{ t: number | null }>();
  let encryptionKeyValid = false;
  try {
    encryptionKeyValid = !!env.ENCRYPTION_KEY && atob(env.ENCRYPTION_KEY).length === 32;
  } catch {
    encryptionKeyValid = false;
  }
  return c.json({
    config: {
      META_APP_ID: !!env.META_APP_ID,
      META_CONFIG_ID: !!env.META_CONFIG_ID,
      IG_APP_ID: !!env.IG_APP_ID,
      IG_APP_SECRET: !!env.IG_APP_SECRET,
      META_APP_SECRET: !!env.META_APP_SECRET,
      WEBHOOK_VERIFY_TOKEN: !!env.WEBHOOK_VERIFY_TOKEN,
      ENCRYPTION_KEY: encryptionKeyValid,
      APP_URL: !!env.APP_URL,
    },
    loginMode: fbMode(env) ? "facebook" : "instagram",
    igAppId: (fbMode(env) ? env.META_APP_ID : env.IG_APP_ID) ?? null, // App ID is public (it is part of the OAuth URL)
    graphVersion: graphVersion(env),
    scopes: IG_SCOPES,
    subscribedFields: (env.IG_SUBSCRIBED_FIELDS || DEFAULT_SUBSCRIBED_FIELDS).split(","),
    urls: {
      oauthRedirect: `${base}/oauth/instagram/callback`,
      webhook: `${base}/webhooks/instagram`,
      privacy: `${base}/privacy`,
      terms: `${base}/terms`,
      dataDeletion: `${base}/data-deletion`,
    },
    cron: heartbeat ? { ...heartbeat.value, healthy: now() - heartbeat.updated_at < CRON_STALE_MS } : null,
    pendingEvents: pending?.c ?? 0,
    lastWebhookAt: lastWebhook?.t ?? null,
    signupOpen: env.ALLOW_SIGNUP === "true",
  });
});

/** GDPR: full export of the workspace (owner only). Tokens are never exported. */
workspaceRoutes.get("/workspace/export", requireRole("owner"), async (c) => {
  const wsId = c.get("workspaceId");
  const db = c.env.DB;
  const accounts = await db.prepare(`SELECT id, channel, external_id, username, name, status, created_at FROM channel_accounts WHERE workspace_id = ?`).bind(wsId).all<{ id: string }>();
  const out: Record<string, unknown> = { exported_at: new Date().toISOString(), accounts: [] as unknown[] };
  for (const a of accounts.results) {
    const [contacts, tags, fields, values, notes, messages, automations, triggers] = await db.batch([
      db.prepare(`SELECT * FROM contacts WHERE account_id = ?`).bind(a.id),
      db.prepare(`SELECT * FROM tags WHERE account_id = ?`).bind(a.id),
      db.prepare(`SELECT * FROM custom_fields WHERE account_id = ?`).bind(a.id),
      db.prepare(`SELECT v.* FROM contact_field_values v JOIN contacts ct ON ct.id = v.contact_id WHERE ct.account_id = ?`).bind(a.id),
      db.prepare(`SELECT n.* FROM contact_notes n JOIN contacts ct ON ct.id = n.contact_id WHERE ct.account_id = ?`).bind(a.id),
      db.prepare(`SELECT id, conversation_id, contact_id, direction, source, kind, text, status, created_at FROM messages WHERE account_id = ?`).bind(a.id),
      db.prepare(`SELECT id, name, description, status, flow, created_at, updated_at FROM automations WHERE account_id = ?`).bind(a.id),
      db.prepare(`SELECT * FROM triggers WHERE account_id = ?`).bind(a.id),
    ]);
    (out.accounts as unknown[]).push({
      account: a,
      contacts: contacts.results,
      tags: tags.results,
      custom_fields: fields.results,
      field_values: values.results,
      notes: notes.results,
      messages: messages.results,
      automations: automations.results,
      triggers: triggers.results,
    });
  }
  await audit(db, { workspaceId: wsId, userId: c.get("user").id, action: "workspace.exported", ip: clientIp(c) });
  c.header("Content-Disposition", `attachment; filename="flowdesk-export-${new Date().toISOString().slice(0, 10)}.json"`);
  return c.json(out);
});
