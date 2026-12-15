/**
 * FlowDesk – Cloudflare Worker entry point.
 *  - /api/*        JSON API for the dashboard (session cookie auth, CSRF header)
 *  - /webhooks/*   Meta webhooks (signature verified)
 *  - /oauth/*      OAuth redirects
 *  - /health       uptime check
 *  - everything else → React SPA (Workers Static Assets)
 *  - scheduled()   cron every minute (waits, retries, token refresh, retention)
 */
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";
import { TEMPLATES } from "../shared/templates";
import { TRIGGER_CATALOG } from "../shared/triggers";
import { csrf, requireAccount, requireUser } from "./auth/middleware";
import type { AppEnv, Env } from "./env";
import { CRON_STALE_MS, getState, runCron } from "./jobs/cron";
import { ApiError } from "./lib/errors";
import { now } from "./lib/util";
import { accountRoutes, oauthRoutes } from "./routes/accounts";
import { authRoutes } from "./routes/auth";
import { automationRoutes } from "./routes/automations";
import { crmRoutes } from "./routes/crm";
import { inboxRoutes } from "./routes/inbox";
import { simulateRoutes } from "./routes/simulate";
import { statsRoutes } from "./routes/stats";
import { webhookRoutes } from "./routes/webhooks";
import { workspaceRoutes } from "./routes/workspace";

const app = new Hono<AppEnv>();

app.use("*", secureHeaders({ crossOriginResourcePolicy: "same-origin", referrerPolicy: "strict-origin-when-cross-origin" }));

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message, code: err.code, details: err.details }, err.status);
  const msg = String((err as Error)?.message ?? err);
  console.error("Unhandled error", c.req.method, c.req.path, err);
  if (msg.includes("D1_ERROR") && /limit|exceeded/i.test(msg))
    return c.json({ error: "Byl překročen denní limit databáze Cloudflare D1 (Free plán). Obnoví se o půlnoci UTC.", code: "d1_limit" }, 503);
  return c.json({ error: "Interní chyba serveru. Podrobnosti jsou v logu.", code: "internal" }, 500);
});

app.get("/health", async (c) => {
  let db = false;
  try {
    await c.env.DB.prepare("SELECT 1").first();
    db = true;
  } catch {
    db = false;
  }
  const hb = db ? await getState<{ at: number }>(c.env.DB, "cron_heartbeat") : null;
  const cron = !!hb && now() - hb.updated_at < CRON_STALE_MS;
  return c.json({ ok: db, db, cron, cronLastRun: hb?.updated_at ?? null, time: new Date().toISOString() }, db ? 200 : 503);
});

app.route("/webhooks", webhookRoutes);
app.route("/oauth", oauthRoutes);

// ───────── API ─────────
const api = new Hono<AppEnv>();
api.use("*", csrf);
api.route("/auth", authRoutes);

const authed = new Hono<AppEnv>();
authed.use("*", requireUser);
authed.get("/meta", (c) => c.json({ triggers: TRIGGER_CATALOG, templates: TEMPLATES.map(({ flow: _f, ...t }) => t) }));
authed.route("/", workspaceRoutes);
authed.route("/accounts", accountRoutes);

// Account-scoped resources (tenant isolation enforced by requireAccount).
const scoped = new Hono<AppEnv>();
scoped.use("*", requireAccount);
scoped.route("/", automationRoutes);
scoped.route("/", crmRoutes);
scoped.route("/", inboxRoutes);
scoped.route("/", statsRoutes);
scoped.route("/", simulateRoutes);
authed.route("/a/:aid", scoped);

api.route("/", authed);
app.route("/api", api);
app.all("/api/*", (c) => c.json({ error: "Endpoint neexistuje.", code: "not_found" }, 404));

// Anything else is the SPA (only reached when run_worker_first matched but no route did).
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runCron(env, controller.scheduledTime));
  },
} satisfies ExportedHandler<Env>;

export { app };
