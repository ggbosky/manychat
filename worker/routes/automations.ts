import { Hono } from "hono";
import { z } from "zod";
import { writeRole } from "../auth/middleware";
import { clientIp } from "../auth/session";
import type { Flow } from "../../shared/flow";
import { emptyFlow, hasErrors, validateFlow } from "../../shared/flow";
import { TEMPLATES } from "../../shared/templates";
import { defaultTriggerConfig, type TriggerType } from "../../shared/triggers";
import { executeRun } from "../engine/runner";
import type { AppEnv } from "../env";
import { newId } from "../lib/crypto";
import { ApiError, badRequest, notFound } from "../lib/errors";
import { audit } from "../lib/log";
import type { AutomationRow, RunRow, TriggerRow } from "../lib/types";
import { DAY, now, safeJson } from "../lib/util";
import { body } from "../lib/validate";

export const automationRoutes = new Hono<AppEnv>();
// Note: sub-routers share the /api/a/:aid prefix, so middleware is scoped to explicit paths.
for (const p of ["/automations", "/automations/*", "/runs/*", "/triggers", "/triggers/*", "/templates/*"]) automationRoutes.use(p, writeRole("admin"));

// ───────── Schemas ─────────
const zFlow = z
  .object({
    nodes: z
      .array(
        z.object({
          id: z.string().min(1).max(64),
          type: z.string().max(40),
          position: z.object({ x: z.number().finite(), y: z.number().finite() }),
          data: z.record(z.unknown()),
        }),
      )
      .max(200, "Scénář může mít nejvýše 200 bloků."),
    edges: z
      .array(z.object({ id: z.string().max(200), source: z.string().max(64), sourceHandle: z.string().max(20).nullish(), target: z.string().max(64) }))
      .max(400),
  })
  .refine((f) => JSON.stringify(f).length < 200_000, "Scénář je příliš velký.") as unknown as z.ZodType<Flow>;

const zKeywords = z.array(z.string().trim().min(1).max(100)).max(50);
const zMatch = z.enum(["exact", "contains", "starts_with", "word"]);
const kwCfg = z.object({ keywords: zKeywords, match: zMatch, case_sensitive: z.boolean() });
const triggerConfigSchemas: Record<TriggerType, z.ZodTypeAny> = {
  keyword: kwCfg.refine((c) => c.keywords.length > 0, "Zadejte alespoň jedno klíčové slovo."),
  dm_any: z.object({ only_first_message: z.boolean() }),
  comment: kwCfg.extend({
    media_ids: z.array(z.string().max(64)).max(50),
    public_replies: z.array(z.string().trim().max(300)).max(10),
    private_reply: z.boolean(),
  }),
  story_reply: kwCfg,
  story_mention: z.object({}).passthrough(),
};
const zTriggerType = z.enum(["keyword", "dm_any", "comment", "story_reply", "story_mention"]);

// ───────── Helpers ─────────
async function loadRefs(db: D1Database, accountId: string) {
  const [tags, fields, autos] = await db.batch<{ id: string }>([
    db.prepare(`SELECT id FROM tags WHERE account_id = ?`).bind(accountId),
    db.prepare(`SELECT id FROM custom_fields WHERE account_id = ?`).bind(accountId),
    db.prepare(`SELECT id FROM automations WHERE account_id = ?`).bind(accountId),
  ]);
  return {
    tagIds: new Set(tags.results.map((r) => r.id)),
    fieldIds: new Set(fields.results.map((r) => r.id)),
    automationIds: new Set(autos.results.map((r) => r.id)),
  };
}

async function getAutomation(db: D1Database, accountId: string, id: string): Promise<AutomationRow> {
  const a = await db.prepare(`SELECT * FROM automations WHERE id = ? AND account_id = ?`).bind(id, accountId).first<AutomationRow>();
  if (!a) throw notFound("Automatizace nebyla nalezena.");
  return a;
}

function serialize(a: AutomationRow) {
  return { ...a, flow: safeJson<Flow>(a.flow, emptyFlow()), draft_flow: a.draft_flow ? safeJson<Flow>(a.draft_flow, emptyFlow()) : null };
}

const serializeTrigger = (t: TriggerRow) => ({ ...t, config: safeJson(t.config, {}), active: !!t.active });

// ───────── Automations ─────────
automationRoutes.get("/automations", async (c) => {
  const acc = c.get("account");
  const since = now() - 30 * DAY;
  const [autos, triggers, stats] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT id, name, description, status, version, run_count, last_run_at, created_at, updated_at, draft_flow IS NOT NULL AS has_draft FROM automations WHERE account_id = ? ORDER BY updated_at DESC`).bind(acc.id),
    c.env.DB.prepare(`SELECT id, automation_id, type, name, active FROM triggers WHERE account_id = ?`).bind(acc.id),
    c.env.DB.prepare(
      `SELECT automation_id, metric, SUM(value) AS v FROM stats_hourly WHERE account_id = ? AND automation_id != '' AND hour >= ? AND metric IN ('run_started','run_completed','run_failed','msg_out') GROUP BY automation_id, metric`,
    ).bind(acc.id, since),
  ]);
  const statMap = new Map<string, Record<string, number>>();
  for (const s of stats.results as { automation_id: string; metric: string; v: number }[]) {
    const m = statMap.get(s.automation_id) ?? {};
    m[s.metric] = s.v;
    statMap.set(s.automation_id, m);
  }
  return c.json({
    automations: autos.results.map((a) => ({
      ...a,
      has_draft: !!a.has_draft,
      triggers: (triggers.results as { automation_id: string }[]).filter((t) => t.automation_id === a.id),
      stats30d: statMap.get(a.id as string) ?? {},
    })),
  });
});

automationRoutes.post("/automations", async (c) => {
  const input = await body(c, z.object({ name: z.string().trim().min(1).max(120), description: z.string().max(500).default(""), flow: zFlow.optional() }));
  const acc = c.get("account");
  const t = now();
  const id = newId("au");
  await c.env.DB.prepare(`INSERT INTO automations (id, account_id, name, description, status, flow, created_at, updated_at) VALUES (?,?,?,?, 'draft', ?,?,?)`)
    .bind(id, acc.id, input.name, input.description, JSON.stringify(input.flow ?? emptyFlow()), t, t)
    .run();
  return c.json({ id });
});

automationRoutes.get("/automations/:id", async (c) => {
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  const triggers = await c.env.DB.prepare(`SELECT * FROM triggers WHERE automation_id = ? ORDER BY priority, created_at`).bind(a.id).all<TriggerRow>();
  const refs = await loadRefs(c.env.DB, acc.id);
  const s = serialize(a);
  return c.json({
    automation: s,
    triggers: triggers.results.map(serializeTrigger),
    issues: validateFlow(s.flow, { ...refs, selfId: a.id }),
  });
});

/** Autosave of the editor draft. Does not affect the live (published) flow. */
automationRoutes.put("/automations/:id/draft", async (c) => {
  const input = await body(c, z.object({ flow: zFlow }));
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE automations SET draft_flow = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(input.flow), now(), a.id).run();
  return c.json({ ok: true, savedAt: now() });
});

automationRoutes.post("/automations/:id/discard-draft", async (c) => {
  const a = await getAutomation(c.env.DB, c.get("account").id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE automations SET draft_flow = NULL WHERE id = ?`).bind(a.id).run();
  return c.json({ ok: true });
});

/** Publishes the flow. Validation errors block publishing; the live flow stays untouched. */
automationRoutes.post("/automations/:id/publish", async (c) => {
  const input = await body(c, z.object({ flow: zFlow }));
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  const issues = validateFlow(input.flow, { ...(await loadRefs(c.env.DB, acc.id)), selfId: a.id });
  if (hasErrors(issues)) throw new ApiError(400, "Scénář obsahuje chyby – opravte je před uložením.", "invalid_flow", { issues });
  await c.env.DB.prepare(`UPDATE automations SET flow = ?, draft_flow = NULL, version = version + 1, updated_at = ? WHERE id = ?`).bind(JSON.stringify(input.flow), now(), a.id).run();
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "automation.published", target: a.id, ip: clientIp(c) });
  return c.json({ ok: true, issues });
});

automationRoutes.patch("/automations/:id", async (c) => {
  const input = await body(c, z.object({ name: z.string().trim().min(1).max(120).optional(), description: z.string().max(500).optional() }));
  const a = await getAutomation(c.env.DB, c.get("account").id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE automations SET name = COALESCE(?, name), description = COALESCE(?, description), updated_at = ? WHERE id = ?`)
    .bind(input.name ?? null, input.description ?? null, now(), a.id)
    .run();
  return c.json({ ok: true });
});

automationRoutes.post("/automations/:id/activate", async (c) => {
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  const issues = validateFlow(safeJson<Flow>(a.flow, emptyFlow()), { ...(await loadRefs(c.env.DB, acc.id)), selfId: a.id });
  if (hasErrors(issues)) throw new ApiError(400, "Automatizaci nelze aktivovat – uložený scénář obsahuje chyby.", "invalid_flow", { issues });
  await c.env.DB.prepare(`UPDATE automations SET status = 'active', updated_at = ? WHERE id = ?`).bind(now(), a.id).run();
  const trig = await c.env.DB.prepare(`SELECT COUNT(*) AS c FROM triggers WHERE automation_id = ? AND active = 1`).bind(a.id).first<{ c: number }>();
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "automation.activated", target: a.id, ip: clientIp(c) });
  return c.json({
    ok: true,
    warning: trig?.c ? (a.draft_flow ? "Pozor: neuložený koncept není aktivní – běží poslední publikovaná verze." : null) : "Automatizace nemá žádný aktivní spouštěč – spustí se jen z jiné automatizace.",
  });
});

automationRoutes.post("/automations/:id/deactivate", async (c) => {
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE automations SET status = 'inactive', updated_at = ? WHERE id = ?`).bind(now(), a.id).run();
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "automation.deactivated", target: a.id, ip: clientIp(c) });
  return c.json({ ok: true });
});

automationRoutes.post("/automations/:id/duplicate", async (c) => {
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  const t = now();
  const id = newId("au");
  const triggers = await c.env.DB.prepare(`SELECT * FROM triggers WHERE automation_id = ?`).bind(a.id).all<TriggerRow>();
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO automations (id, account_id, name, description, status, flow, draft_flow, created_at, updated_at) VALUES (?,?,?,?, 'draft', ?,?,?,?)`).bind(
      id,
      acc.id,
      `${a.name} (kopie)`.slice(0, 120),
      a.description,
      a.flow,
      a.draft_flow,
      t,
      t,
    ),
    ...triggers.results.map((tr) =>
      c.env.DB.prepare(`INSERT INTO triggers (id, account_id, automation_id, type, name, config, priority, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`).bind(
        newId("tr"),
        acc.id,
        id,
        tr.type,
        tr.name,
        tr.config,
        tr.priority,
        tr.active,
        t,
        t,
      ),
    ),
  ]);
  return c.json({ id });
});

automationRoutes.delete("/automations/:id", async (c) => {
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  await c.env.DB.prepare(`DELETE FROM automations WHERE id = ?`).bind(a.id).run();
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "automation.deleted", target: `${a.id}:${a.name}`, ip: clientIp(c) });
  return c.json({ ok: true });
});

// ───────── Runs (execution history) ─────────
automationRoutes.get("/automations/:id/runs", async (c) => {
  const acc = c.get("account");
  const a = await getAutomation(c.env.DB, acc.id, c.req.param("id"));
  const status = c.req.query("status");
  const r = await c.env.DB.prepare(
    `SELECT r.id, r.status, r.current_node, r.steps_executed, r.attempts, r.error, r.is_test, r.started_at, r.finished_at, r.resume_at,
       ct.id AS contact_id, ct.username, ct.name AS contact_name
     FROM automation_runs r JOIN contacts ct ON ct.id = r.contact_id
     WHERE r.automation_id = ? ${status ? "AND r.status = ?" : ""} ORDER BY r.started_at DESC LIMIT 100`,
  )
    .bind(...(status ? [a.id, status] : [a.id]))
    .all();
  return c.json({ runs: r.results });
});

automationRoutes.get("/runs/:runId", async (c) => {
  const acc = c.get("account");
  const run = await c.env.DB.prepare(`SELECT * FROM automation_runs WHERE id = ? AND account_id = ?`).bind(c.req.param("runId"), acc.id).first<RunRow>();
  if (!run) throw notFound("Běh nebyl nalezen.");
  const steps = await c.env.DB.prepare(`SELECT * FROM run_steps WHERE run_id = ? ORDER BY created_at, rowid`).bind(run.id).all();
  return c.json({ run: { ...run, context: undefined }, steps: steps.results });
});

/** Manual retry of a failed run from the node where it failed. */
automationRoutes.post("/runs/:runId/retry", async (c) => {
  const acc = c.get("account");
  const run = await c.env.DB.prepare(`SELECT * FROM automation_runs WHERE id = ? AND account_id = ?`).bind(c.req.param("runId"), acc.id).first<RunRow>();
  if (!run) throw notFound("Běh nebyl nalezen.");
  if (run.status !== "failed") throw badRequest("Opakovat lze jen neúspěšný běh.");
  if (!run.current_node) throw badRequest("Běh nemá uložený krok, od kterého by šel zopakovat.");
  await c.env.DB.prepare(`UPDATE automation_runs SET status = 'retrying', attempts = 0, error = NULL, finished_at = NULL, resume_at = ?, lock_until = 0 WHERE id = ?`).bind(now(), run.id).run();
  await executeRun({ env: c.env, db: c.env.DB, account: acc }, run.id, {});
  const after = await c.env.DB.prepare(`SELECT status, error FROM automation_runs WHERE id = ?`).bind(run.id).first();
  return c.json({ ok: true, run: after });
});

automationRoutes.post("/runs/:runId/cancel", async (c) => {
  const acc = c.get("account");
  const r = await c.env.DB.prepare(
    `UPDATE automation_runs SET status = 'cancelled', finished_at = ?, error = 'Zrušeno uživatelem.' WHERE id = ? AND account_id = ? AND status IN ('waiting','waiting_input','retrying')`,
  )
    .bind(now(), c.req.param("runId"), acc.id)
    .run();
  if (r.meta.changes !== 1) throw badRequest("Běh nelze zrušit (už skončil nebo právě běží).");
  return c.json({ ok: true });
});

// ───────── Triggers (keywords, comments, stories, DMs) ─────────
function parseTriggerConfig(type: TriggerType, config: unknown) {
  const r = triggerConfigSchemas[type].safeParse({ ...defaultTriggerConfig(type), ...(config as object) });
  if (!r.success) throw badRequest(`Neplatná konfigurace spouštěče: ${r.error.issues[0]?.message}`);
  return r.data;
}

automationRoutes.get("/triggers", async (c) => {
  const acc = c.get("account");
  const type = c.req.query("type");
  const r = await c.env.DB.prepare(
    `SELECT t.*, a.name AS automation_name, a.status AS automation_status FROM triggers t JOIN automations a ON a.id = t.automation_id
     WHERE t.account_id = ? ${type ? "AND t.type = ?" : ""} ORDER BY t.priority, t.created_at`,
  )
    .bind(...(type ? [acc.id, type] : [acc.id]))
    .all<TriggerRow>();
  return c.json({ triggers: r.results.map(serializeTrigger) });
});

automationRoutes.post("/triggers", async (c) => {
  const acc = c.get("account");
  const input = await body(
    c,
    z.object({
      automation_id: z.string().max(64),
      type: zTriggerType,
      name: z.string().trim().max(120).default(""),
      config: z.unknown(),
      priority: z.number().int().min(0).max(10000).default(100),
      active: z.boolean().default(true),
    }),
  );
  await getAutomation(c.env.DB, acc.id, input.automation_id);
  const config = parseTriggerConfig(input.type, input.config);
  const t = now();
  const id = newId("tr");
  await c.env.DB.prepare(`INSERT INTO triggers (id, account_id, automation_id, type, name, config, priority, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, acc.id, input.automation_id, input.type, input.name, JSON.stringify(config), input.priority, input.active ? 1 : 0, t, t)
    .run();
  return c.json({ id });
});

automationRoutes.patch("/triggers/:tid", async (c) => {
  const acc = c.get("account");
  const tr = await c.env.DB.prepare(`SELECT * FROM triggers WHERE id = ? AND account_id = ?`).bind(c.req.param("tid"), acc.id).first<TriggerRow>();
  if (!tr) throw notFound("Spouštěč nebyl nalezen.");
  const input = await body(
    c,
    z.object({
      automation_id: z.string().max(64).optional(),
      name: z.string().trim().max(120).optional(),
      config: z.unknown().optional(),
      priority: z.number().int().min(0).max(10000).optional(),
      active: z.boolean().optional(),
    }),
  );
  if (input.automation_id) await getAutomation(c.env.DB, acc.id, input.automation_id);
  const config = input.config !== undefined ? JSON.stringify(parseTriggerConfig(tr.type as TriggerType, input.config)) : tr.config;
  await c.env.DB.prepare(`UPDATE triggers SET automation_id = ?, name = ?, config = ?, priority = ?, active = ?, updated_at = ? WHERE id = ?`)
    .bind(input.automation_id ?? tr.automation_id, input.name ?? tr.name, config, input.priority ?? tr.priority, input.active === undefined ? tr.active : input.active ? 1 : 0, now(), tr.id)
    .run();
  return c.json({ ok: true });
});

automationRoutes.delete("/triggers/:tid", async (c) => {
  const r = await c.env.DB.prepare(`DELETE FROM triggers WHERE id = ? AND account_id = ?`).bind(c.req.param("tid"), c.get("account").id).run();
  if (r.meta.changes !== 1) throw notFound("Spouštěč nebyl nalezen.");
  return c.json({ ok: true });
});

// ───────── Templates ─────────
automationRoutes.post("/templates/:tid/install", async (c) => {
  const acc = c.get("account");
  const tpl = TEMPLATES.find((t) => t.id === c.req.param("tid"));
  if (!tpl) throw notFound("Šablona neexistuje.");
  const db = c.env.DB;
  const t = now();
  // Resolve or create referenced tags/fields.
  const tagIds = new Map<string, string>();
  for (const tag of tpl.tags) {
    const ex = await db.prepare(`SELECT id FROM tags WHERE account_id = ? AND name = ?`).bind(acc.id, tag.name).first<{ id: string }>();
    const id = ex?.id ?? newId("tag");
    if (!ex) await db.prepare(`INSERT INTO tags (id, account_id, name, color, created_at) VALUES (?,?,?,?,?)`).bind(id, acc.id, tag.name, tag.color, t).run();
    tagIds.set(tag.name, id);
  }
  const fieldIds = new Map<string, string>();
  for (const f of tpl.fields) {
    const ex = await db.prepare(`SELECT id FROM custom_fields WHERE account_id = ? AND key = ?`).bind(acc.id, f.key).first<{ id: string }>();
    const id = ex?.id ?? newId("fld");
    if (!ex) await db.prepare(`INSERT INTO custom_fields (id, account_id, key, name, type, created_at) VALUES (?,?,?,?,?,?)`).bind(id, acc.id, f.key, f.name, f.type, t).run();
    fieldIds.set(f.key, id);
  }
  const flowJson = JSON.stringify(tpl.flow)
    .replace(/"@tag:([^"]+)"/g, (_m, name: string) => JSON.stringify(tagIds.get(name) ?? ""))
    .replace(/"@field:([^"]+)"/g, (_m, key: string) => JSON.stringify(fieldIds.get(key) ?? ""));
  const id = newId("au");
  await db.batch([
    db.prepare(`INSERT INTO automations (id, account_id, name, description, status, flow, created_at, updated_at) VALUES (?,?,?,?, 'draft', ?,?,?)`).bind(id, acc.id, tpl.name, tpl.description, flowJson, t, t),
    ...tpl.triggers.map((tr) =>
      db.prepare(`INSERT INTO triggers (id, account_id, automation_id, type, name, config, priority, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,1,?,?)`).bind(
        newId("tr"),
        acc.id,
        id,
        tr.type,
        tr.name,
        JSON.stringify(tr.config),
        tr.priority ?? 100,
        t,
        t,
      ),
    ),
  ]);
  return c.json({ id });
});
