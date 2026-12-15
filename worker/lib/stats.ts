import { hourBucket, now } from "./util";

/** Metrics stored in stats_hourly. All counts come from real processed events. */
export type Metric =
  | "msg_in"
  | "msg_out"
  | "msg_failed"
  | "contact_new"
  | "conversation_active"
  | "run_started"
  | "run_completed"
  | "run_failed"
  | "comment_in"
  | "comment_public_reply"
  | "comment_private_reply";

export const METRICS: Metric[] = [
  "msg_in",
  "msg_out",
  "msg_failed",
  "contact_new",
  "conversation_active",
  "run_started",
  "run_completed",
  "run_failed",
  "comment_in",
  "comment_public_reply",
  "comment_private_reply",
];

export function statStmt(
  db: D1Database,
  accountId: string,
  metric: Metric,
  automationId: string | null = null,
  value = 1,
  at = now(),
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO stats_hourly (account_id, hour, metric, automation_id, value) VALUES (?,?,?,?,?)
       ON CONFLICT (account_id, metric, automation_id, hour) DO UPDATE SET value = value + excluded.value`,
    )
    .bind(accountId, hourBucket(at), metric, automationId ?? "", value);
}

/** Increments one or more counters. Skipped for simulator (test) traffic so stats stay real. */
export async function incr(
  db: D1Database,
  accountId: string,
  metrics: { metric: Metric; automationId?: string | null; value?: number }[],
  isTest = false,
): Promise<void> {
  if (isTest || !metrics.length) return;
  // Automation-level metrics are also counted in the account-wide ("") bucket.
  const stmts: D1PreparedStatement[] = [];
  for (const m of metrics) {
    stmts.push(statStmt(db, accountId, m.metric, null, m.value ?? 1));
    if (m.automationId) stmts.push(statStmt(db, accountId, m.metric, m.automationId, m.value ?? 1));
  }
  await db.batch(stmts);
}
