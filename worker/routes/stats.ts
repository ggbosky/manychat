import { Hono } from "hono";
import type { AppEnv } from "../env";
import { badRequest } from "../lib/errors";
import { METRICS } from "../lib/stats";
import { DAY, HOUR, now } from "../lib/util";

export const statsRoutes = new Hono<AppEnv>();

/** Reads pre-aggregated counters (cheap on D1 row reads) for a time range. */
async function series(db: D1Database, accountId: string, from: number, to: number, bucket: "hour" | "day", tzOffsetMin: number) {
  const size = bucket === "hour" ? HOUR : DAY;
  const off = tzOffsetMin * 60_000;
  const r = await db
    .prepare(
      `SELECT ((hour + ?1) / ?2) * ?2 - ?1 AS b, metric, SUM(value) AS v FROM stats_hourly
       WHERE account_id = ?3 AND automation_id = '' AND hour >= ?4 AND hour < ?5 GROUP BY b, metric ORDER BY b`,
    )
    .bind(off, size, accountId, from, to)
    .all<{ b: number; metric: string; v: number }>();
  return r.results;
}

function totals(rows: { metric: string; v: number }[]) {
  const t: Record<string, number> = Object.fromEntries(METRICS.map((m) => [m, 0]));
  for (const r of rows) t[r.metric] = (t[r.metric] ?? 0) + r.v;
  return t;
}

function parseRange(q: Record<string, string>) {
  const to = Number(q.to) || now();
  const from = Number(q.from) || to - 7 * DAY;
  if (from >= to) throw badRequest("Začátek období musí být před koncem.");
  if (to - from > 400 * DAY) throw badRequest("Maximální rozsah je 400 dní.");
  const tz = Math.max(-840, Math.min(840, Number(q.tz_offset) || 0));
  const bucket: "hour" | "day" = q.bucket === "hour" || (q.bucket !== "day" && to - from <= 2 * DAY) ? "hour" : "day";
  return { from, to, tz, bucket };
}

statsRoutes.get("/stats", async (c) => {
  const acc = c.get("account");
  const { from, to, tz, bucket } = parseRange(c.req.query());
  const len = to - from;
  const db = c.env.DB;
  const [cur, prev] = await Promise.all([series(db, acc.id, from, to, bucket, tz), series(db, acc.id, from - len, from, bucket, tz)]);
  const [contacts, autos, top] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT COUNT(*) AS n FROM contacts WHERE account_id = ? AND is_test = 0`).bind(acc.id),
    db.prepare(`SELECT status, COUNT(*) AS n FROM automations WHERE account_id = ? GROUP BY status`).bind(acc.id),
    db.prepare(
      `SELECT s.automation_id, a.name, a.status,
         SUM(CASE WHEN s.metric = 'run_started' THEN s.value ELSE 0 END) AS started,
         SUM(CASE WHEN s.metric = 'run_completed' THEN s.value ELSE 0 END) AS completed,
         SUM(CASE WHEN s.metric = 'run_failed' THEN s.value ELSE 0 END) AS failed,
         SUM(CASE WHEN s.metric = 'msg_out' THEN s.value ELSE 0 END) AS sent
       FROM stats_hourly s JOIN automations a ON a.id = s.automation_id
       WHERE s.account_id = ? AND s.automation_id != '' AND s.hour >= ? AND s.hour < ?
       GROUP BY s.automation_id ORDER BY started DESC LIMIT 10`,
    ).bind(acc.id, from, to),
  ]);
  const t = totals(cur);
  const finished = t.run_completed + t.run_failed;
  return c.json({
    range: { from, to, bucket },
    totals: t,
    previous: totals(prev),
    series: cur,
    contactsTotal: (contacts.results[0] as { n: number }).n,
    automations: Object.fromEntries((autos.results as { status: string; n: number }[]).map((r) => [r.status, r.n])),
    successRate: finished ? t.run_completed / finished : null,
    topAutomations: top.results,
  });
});

/** Latest activity for the dashboard feed (real events only, no message contents in errors). */
statsRoutes.get("/activity", async (c) => {
  const acc = c.get("account");
  const db = c.env.DB;
  const [runs, inbound, errors] = await db.batch([
    db.prepare(
      `SELECT r.id, r.status, r.started_at AS at, r.error, a.name AS automation_name, ct.username, ct.name AS contact_name
       FROM automation_runs r JOIN automations a ON a.id = r.automation_id JOIN contacts ct ON ct.id = r.contact_id
       WHERE r.account_id = ? AND r.is_test = 0 ORDER BY r.started_at DESC LIMIT 8`,
    ).bind(acc.id),
    db.prepare(
      `SELECT cv.id AS conversation_id, cv.last_inbound_at AS at, cv.last_preview, ct.username, ct.name AS contact_name
       FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id
       WHERE cv.account_id = ? AND ct.is_test = 0 AND cv.last_inbound_at IS NOT NULL ORDER BY cv.last_inbound_at DESC LIMIT 8`,
    ).bind(acc.id),
    db.prepare(`SELECT id, type, message, created_at AS at FROM system_logs WHERE account_id = ? AND level = 'error' ORDER BY created_at DESC LIMIT 5`).bind(acc.id),
  ]);
  return c.json({ runs: runs.results, inbound: inbound.results, errors: errors.results });
});

/** Per-automation time series (automation detail page). */
statsRoutes.get("/automations/:id/stats", async (c) => {
  const acc = c.get("account");
  const { from, to } = parseRange(c.req.query());
  const r = await c.env.DB.prepare(
    `SELECT (hour / ?1) * ?1 AS b, metric, SUM(value) AS v FROM stats_hourly WHERE account_id = ? AND automation_id = ? AND hour >= ? AND hour < ? GROUP BY b, metric ORDER BY b`,
  )
    .bind(DAY, acc.id, c.req.param("id"), from, to)
    .all<{ b: number; metric: string; v: number }>();
  return c.json({ series: r.results, totals: totals(r.results) });
});
