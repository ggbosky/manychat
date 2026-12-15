import { newId } from "./crypto";
import { now } from "./util";

export type LogLevel = "info" | "warn" | "error";
export type LogType = "webhook" | "automation" | "send" | "oauth" | "token" | "system" | "auth" | "comment";

export interface LogEntry {
  workspaceId?: string | null;
  accountId?: string | null;
  level: LogLevel;
  type: LogType;
  message: string;
  result?: string;
  automationId?: string | null;
  contactId?: string | null;
  runId?: string | null;
  /** Technical detail only – never put message contents here. */
  detail?: Record<string, unknown>;
}

/** Writes a technical log row. Logging must never break the caller. */
export async function writeLog(db: D1Database, e: LogEntry): Promise<void> {
  const line = `[${e.level}] ${e.type}: ${e.message}`;
  if (e.level === "error") console.error(line, e.detail ?? "");
  else console.log(line);
  try {
    await db
      .prepare(
        `INSERT INTO system_logs (id, workspace_id, account_id, level, type, automation_id, contact_id, run_id, result, message, detail, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        newId("log"),
        e.workspaceId ?? null,
        e.accountId ?? null,
        e.level,
        e.type,
        e.automationId ?? null,
        e.contactId ?? null,
        e.runId ?? null,
        e.result ?? null,
        e.message.slice(0, 500),
        e.detail ? JSON.stringify(e.detail).slice(0, 4000) : null,
        now(),
      )
      .run();
  } catch (err) {
    console.error("log write failed", err);
  }
}

export type NotificationKind =
  | "account_disconnected"
  | "token_invalid"
  | "token_expiring"
  | "webhook_error"
  | "send_failed"
  | "automation_error"
  | "limit"
  | "handoff";

/**
 * Creates an in-app notification. `dedupeKey` collapses repeats while the previous one is unread
 * (partial unique index), so a failing webhook cannot flood the bell.
 */
export async function notify(
  db: D1Database,
  n: {
    workspaceId: string;
    accountId?: string | null;
    kind: NotificationKind;
    severity?: "info" | "warning" | "error";
    title: string;
    body?: string;
    dedupeKey?: string;
  },
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT OR IGNORE INTO notifications (id, workspace_id, account_id, kind, severity, title, body, dedupe_key, created_at)
         VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        newId("ntf"),
        n.workspaceId,
        n.accountId ?? null,
        n.kind,
        n.severity ?? "error",
        n.title,
        n.body ?? "",
        n.dedupeKey ?? null,
        now(),
      )
      .run();
  } catch (err) {
    console.error("notify failed", err);
  }
}

export async function audit(
  db: D1Database,
  a: { workspaceId?: string | null; userId?: string | null; action: string; target?: string | null; ip?: string | null },
): Promise<void> {
  try {
    await db
      .prepare(`INSERT INTO audit_log (id, workspace_id, user_id, action, target, ip, created_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(newId("aud"), a.workspaceId ?? null, a.userId ?? null, a.action, a.target ?? null, a.ip ?? null, now())
      .run();
  } catch (err) {
    console.error("audit failed", err);
  }
}
