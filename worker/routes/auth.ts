import { Hono } from "hono";
import { z } from "zod";
import { clientIp, createSession, destroySession } from "../auth/session";
import { requireUser } from "../auth/middleware";
import type { AppEnv } from "../env";
import { hashPassword, newId, verifyPassword } from "../lib/crypto";
import { ApiError, badRequest, forbidden } from "../lib/errors";
import { audit } from "../lib/log";
import { rateLimit } from "../lib/ratelimit";
import { now } from "../lib/util";
import { body, zEmail, zName, zPassword } from "../lib/validate";

export const authRoutes = new Hono<AppEnv>();

async function signupAllowed(db: D1Database, env: AppEnv["Bindings"]) {
  if (env.ALLOW_SIGNUP === "true") return true;
  const r = await db.prepare(`SELECT COUNT(*) AS c FROM users`).first<{ c: number }>();
  return (r?.c ?? 0) === 0; // first user can always register (becomes owner)
}

authRoutes.get("/status", async (c) => c.json({ signupAllowed: await signupAllowed(c.env.DB, c.env) }));

authRoutes.post("/signup", async (c) => {
  const ip = clientIp(c) ?? "unknown";
  await rateLimit(c.env.DB, `signup:${ip}`, 5, 3_600_000);
  if (!(await signupAllowed(c.env.DB, c.env))) throw forbidden("Registrace je vypnutá. Požádejte správce o pozvánku.");
  const input = await body(c, z.object({ name: zName, email: zEmail, password: zPassword, workspace: z.string().trim().max(120).optional() }));
  const exists = await c.env.DB.prepare(`SELECT 1 FROM users WHERE email = ?`).bind(input.email).first();
  if (exists) throw badRequest("Účet s tímto e-mailem už existuje.");
  const t = now();
  const userId = newId("usr");
  const wsId = newId("ws");
  const hash = await hashPassword(input.password, Number(c.env.PBKDF2_ITERATIONS));
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?,?,?,?,?,?)`).bind(userId, input.email, input.name, hash, t, t),
    c.env.DB.prepare(`INSERT INTO workspaces (id, name, settings, created_at) VALUES (?,?,?,?)`).bind(
      wsId,
      input.workspace || `${input.name} – FlowDesk`,
      JSON.stringify({ log_retention_days: 30, human_takeover_hours: 0, human_agent_tag: false }),
      t,
    ),
    c.env.DB.prepare(`INSERT INTO workspace_members (workspace_id, user_id, role, created_at) VALUES (?,?, 'owner', ?)`).bind(wsId, userId, t),
  ]);
  await audit(c.env.DB, { workspaceId: wsId, userId, action: "user.signup", ip });
  await createSession(c, userId);
  return c.json({ ok: true });
});

authRoutes.post("/login", async (c) => {
  const ip = clientIp(c) ?? "unknown";
  const input = await body(c, z.object({ email: zEmail, password: z.string().min(1).max(200) }));
  await rateLimit(c.env.DB, `login:${ip}`, 20, 15 * 60_000);
  await rateLimit(c.env.DB, `login:${input.email}`, 8, 15 * 60_000);
  const user = await c.env.DB.prepare(`SELECT id, password_hash FROM users WHERE email = ?`).bind(input.email).first<{ id: string; password_hash: string }>();
  // Same error for unknown e-mail and wrong password (no account enumeration).
  if (!user || !(await verifyPassword(input.password, user.password_hash))) {
    await audit(c.env.DB, { action: "user.login_failed", target: input.email, ip });
    throw new ApiError(401, "Nesprávný e-mail nebo heslo.", "invalid_credentials");
  }
  await createSession(c, user.id);
  await audit(c.env.DB, { userId: user.id, action: "user.login", ip });
  return c.json({ ok: true });
});

authRoutes.post("/logout", async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

// ───────── Authenticated: profile & security ─────────
authRoutes.use("/me/*", requireUser);
authRoutes.use("/me", requireUser);

authRoutes.get("/me", async (c) => {
  const user = c.get("user");
  const ws = await c.env.DB.prepare(
    `SELECT w.id, w.name, m.role FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY m.created_at`,
  )
    .bind(user.id)
    .all();
  return c.json({ user: { ...user, notify_prefs: JSON.parse(user.notify_prefs || "{}") }, workspaces: ws.results, workspaceId: c.get("workspaceId"), role: c.get("role") });
});

authRoutes.patch("/me", async (c) => {
  const input = await body(
    c,
    z.object({
      name: zName.optional(),
      locale: z.enum(["cs", "en"]).optional(),
      timezone: z.string().max(60).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "Neznámé časové pásmo").optional(),
      theme: z.enum(["dark", "light", "system"]).optional(),
      notify_prefs: z.record(z.boolean()).optional(),
    }),
  );
  const u = c.get("user");
  await c.env.DB.prepare(`UPDATE users SET name = ?, locale = ?, timezone = ?, theme = ?, notify_prefs = ?, updated_at = ? WHERE id = ?`)
    .bind(input.name ?? u.name, input.locale ?? u.locale, input.timezone ?? u.timezone, input.theme ?? u.theme, input.notify_prefs ? JSON.stringify(input.notify_prefs) : u.notify_prefs, now(), u.id)
    .run();
  return c.json({ ok: true });
});

authRoutes.post("/me/password", async (c) => {
  const input = await body(c, z.object({ current: z.string().min(1), next: zPassword }));
  const u = c.get("user");
  await rateLimit(c.env.DB, `pwd:${u.id}`, 5, 15 * 60_000);
  const row = await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(u.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(input.current, row.password_hash))) throw badRequest("Současné heslo není správné.");
  const hash = await hashPassword(input.next, Number(c.env.PBKDF2_ITERATIONS));
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).bind(hash, now(), u.id),
    // Log out every other session.
    c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`).bind(u.id, c.get("sessionId")),
  ]);
  await audit(c.env.DB, { workspaceId: c.get("workspaceId"), userId: u.id, action: "user.password_changed", ip: clientIp(c) });
  return c.json({ ok: true });
});

authRoutes.get("/me/sessions", async (c) => {
  const r = await c.env.DB.prepare(`SELECT id, created_at, last_seen_at, user_agent, ip FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC`)
    .bind(c.get("user").id)
    .all<{ id: string }>();
  return c.json({ sessions: r.results.map((s) => ({ ...s, id: s.id.slice(0, 8), current: s.id === c.get("sessionId") })) });
});

authRoutes.post("/me/sessions/revoke-others", async (c) => {
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`).bind(c.get("user").id, c.get("sessionId")).run();
  return c.json({ ok: true });
});

/** GDPR: export of the user's own personal data. */
authRoutes.get("/me/export", async (c) => {
  const u = c.get("user");
  const [user, sessions, audits] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT id, email, name, locale, timezone, theme, created_at, updated_at FROM users WHERE id = ?`).bind(u.id),
    c.env.DB.prepare(`SELECT created_at, last_seen_at, user_agent, ip FROM sessions WHERE user_id = ?`).bind(u.id),
    c.env.DB.prepare(`SELECT action, target, ip, created_at FROM audit_log WHERE user_id = ? ORDER BY created_at DESC LIMIT 1000`).bind(u.id),
  ]);
  c.header("Content-Disposition", `attachment; filename="flowdesk-my-data.json"`);
  return c.json({ exported_at: new Date().toISOString(), user: user.results[0], sessions: sessions.results, audit: audits.results });
});

/** Deletes the user. Workspaces where they are the only owner are deleted with all data. */
authRoutes.post("/me/delete", async (c) => {
  const input = await body(c, z.object({ password: z.string().min(1), confirm: z.literal("SMAZAT") }));
  const u = c.get("user");
  const row = await c.env.DB.prepare(`SELECT password_hash FROM users WHERE id = ?`).bind(u.id).first<{ password_hash: string }>();
  if (!row || !(await verifyPassword(input.password, row.password_hash))) throw badRequest("Heslo není správné.");
  const owned = await c.env.DB.prepare(
    `SELECT m.workspace_id FROM workspace_members m WHERE m.user_id = ? AND m.role = 'owner'
     AND NOT EXISTS (SELECT 1 FROM workspace_members o WHERE o.workspace_id = m.workspace_id AND o.role = 'owner' AND o.user_id != m.user_id)`,
  )
    .bind(u.id)
    .all<{ workspace_id: string }>();
  await c.env.DB.batch([
    ...owned.results.map((w) => c.env.DB.prepare(`DELETE FROM workspaces WHERE id = ?`).bind(w.workspace_id)),
    c.env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(u.id),
  ]);
  await audit(c.env.DB, { userId: u.id, action: "user.deleted", ip: clientIp(c) });
  await destroySession(c);
  return c.json({ ok: true, deletedWorkspaces: owned.results.length });
});
