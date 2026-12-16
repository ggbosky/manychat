/**
 * Cron job (every minute): the "heartbeat" that keeps FlowDesk running 24/7 without an open
 * dashboard. It resumes waiting runs, retries failures, recovers from crashes, refreshes tokens
 * and applies data retention.
 */
import { fbMode, refreshLongLived } from "../channels/instagram/api";
import { executeRun } from "../engine/runner";
import { processDueEvents } from "../engine/processor";
import type { Env } from "../env";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { notify, writeLog } from "../lib/log";
import type { AccountRow, RunRow } from "../lib/types";
import { DAY, now, safeJson } from "../lib/util";

export async function setState(db: D1Database, key: string, value: unknown) {
  await db
    .prepare(`INSERT INTO system_state (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .bind(key, JSON.stringify(value), now())
    .run();
}

export async function getState<T>(db: D1Database, key: string): Promise<{ value: T; updated_at: number } | null> {
  const r = await db.prepare(`SELECT value, updated_at FROM system_state WHERE key = ?`).bind(key).first<{ value: string; updated_at: number }>();
  return r ? { value: safeJson<T>(r.value, null as T), updated_at: r.updated_at } : null;
}

/** Resumes runs whose wait/retry time has come, plus runs orphaned by a crash. */
export async function resumeDueRuns(env: Env, limit = 20): Promise<number> {
  const db = env.DB;
  const t = now();
  const rows = await db
    .prepare(
      `SELECT r.* FROM automation_runs r
       WHERE ((r.status IN ('waiting','retrying','waiting_input') AND r.resume_at IS NOT NULL AND r.resume_at <= ?1)
          OR (r.status = 'running' AND r.updated_at < ?1 - 300000))
         AND r.lock_until < ?1
       ORDER BY r.resume_at ASC LIMIT ?2`,
    )
    .bind(t, limit)
    .all<RunRow>();
  for (const run of rows.results) {
    const account = await db.prepare(`SELECT * FROM channel_accounts WHERE id = ?`).bind(run.account_id).first<AccountRow>();
    if (!account) continue;
    try {
      await executeRun({ env, db, account }, run.id, run.status === "waiting_input" ? { timeout: true } : {});
    } catch (e) {
      console.error("resume failed", run.id, e);
    }
  }
  return rows.results.length;
}

/** Refreshes long-lived Instagram tokens 10 days before expiry (they last 60 days). */
export async function refreshTokens(env: Env): Promise<void> {
  const db = env.DB;
  if (!env.ENCRYPTION_KEY) return;
  const t = now();
  const rows = await db
    .prepare(
      `SELECT * FROM channel_accounts WHERE channel = 'instagram' AND status IN ('active','error') AND access_token_enc IS NOT NULL
       AND token_expires_at IS NOT NULL AND token_expires_at < ? AND COALESCE(token_refreshed_at, created_at) < ? LIMIT 10`,
    )
    .bind(t + 10 * DAY, t - DAY)
    .all<AccountRow>();
  for (const acc of rows.results) await refreshAccountToken(env, acc);
}

export async function refreshAccountToken(env: Env, acc: AccountRow): Promise<{ ok: boolean; error?: string }> {
  const db = env.DB;
  if (fbMode(env)) {
    // Page tokens never expire. A user token (no Page) cannot be refreshed server-side – ask the owner to reconnect.
    if (safeJson<{ fb_page_id?: string }>(acc.settings, {}).fb_page_id) return { ok: true };
    const expired = (acc.token_expires_at ?? 0) < now();
    await notify(db, {
      workspaceId: acc.workspace_id,
      accountId: acc.id,
      kind: expired ? "token_invalid" : "token_expiring",
      title: `Přístup k účtu @${acc.username ?? acc.external_id} brzy vyprší`,
      body: "Klikněte v sekci Připojené účty na „Připojit Instagram“ a přihlaste se znovu, jinak automatizace přestanou fungovat.",
      dedupeKey: `token_refresh:${acc.id}`,
    });
    return { ok: false, error: "vyžaduje opětovné připojení" };
  }
  try {
    const token = await decryptSecret(acc.access_token_enc!, env.ENCRYPTION_KEY!);
    const res = await refreshLongLived(env, token);
    const t = now();
    await db
      .prepare(`UPDATE channel_accounts SET access_token_enc = ?, token_expires_at = ?, token_refreshed_at = ?, status = 'active', status_detail = NULL, updated_at = ? WHERE id = ?`)
      .bind(await encryptSecret(res.access_token, env.ENCRYPTION_KEY!), t + res.expires_in * 1000, t, t, acc.id)
      .run();
    await writeLog(db, { workspaceId: acc.workspace_id, accountId: acc.id, level: "info", type: "token", result: "ok", message: "Přístupový token obnoven." });
    return { ok: true };
  } catch (e) {
    const msg = (e as Error).message;
    const expired = (acc.token_expires_at ?? 0) < now();
    await db
      .prepare(`UPDATE channel_accounts SET status = ?, status_detail = ?, updated_at = ? WHERE id = ?`)
      .bind(expired ? "token_expired" : "error", `Obnova tokenu selhala: ${msg}`.slice(0, 300), now(), acc.id)
      .run();
    await writeLog(db, { workspaceId: acc.workspace_id, accountId: acc.id, level: "error", type: "token", result: "failed", message: `Obnova tokenu selhala: ${msg}` });
    await notify(db, {
      workspaceId: acc.workspace_id,
      accountId: acc.id,
      kind: expired ? "token_invalid" : "token_expiring",
      title: `Token účtu @${acc.username ?? acc.external_id} se nepodařilo obnovit`,
      body: "Připojte účet znovu v sekci Připojené účty, jinak automatizace přestanou fungovat.",
      dedupeKey: `token_refresh:${acc.id}`,
    });
    return { ok: false, error: msg };
  }
}

/** Deletes old technical data according to each workspace's retention settings. */
export async function applyRetention(env: Env): Promise<void> {
  const db = env.DB;
  const t = now();
  const ws = await db.prepare(`SELECT id, settings FROM workspaces`).all<{ id: string; settings: string }>();
  for (const w of ws.results) {
    const days = Math.max(7, Number(safeJson<{ log_retention_days?: number }>(w.settings, {}).log_retention_days ?? 30));
    await db.batch([
      db.prepare(`DELETE FROM system_logs WHERE workspace_id = ? AND created_at < ?`).bind(w.id, t - days * DAY),
      db.prepare(`DELETE FROM notifications WHERE workspace_id = ? AND read_at IS NOT NULL AND created_at < ?`).bind(w.id, t - days * DAY),
    ]);
  }
  await db.batch([
    // Raw webhook payloads contain message text – keep them only briefly.
    db.prepare(`DELETE FROM webhook_events WHERE received_at < ? AND status IN ('done','ignored')`).bind(t - 3 * DAY),
    db.prepare(`DELETE FROM webhook_events WHERE received_at < ?`).bind(t - 14 * DAY),
    db.prepare(`DELETE FROM run_steps WHERE created_at < ?`).bind(t - 30 * DAY),
    db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(t),
    db.prepare(`DELETE FROM oauth_states WHERE expires_at < ?`).bind(t),
    db.prepare(`DELETE FROM rate_limits WHERE window_end < ?`).bind(t),
    db.prepare(`DELETE FROM audit_log WHERE created_at < ?`).bind(t - 365 * DAY),
  ]);
}

export async function runCron(env: Env, scheduledTime: number): Promise<void> {
  const db = env.DB;
  const started = now();
  // Crash recovery for events stuck in "processing".
  await db.prepare(`UPDATE webhook_events SET status = 'failed' WHERE status = 'processing' AND lock_until < ?`).bind(started).run();
  const events = await processDueEvents(env);
  const runs = await resumeDueRuns(env);

  const minute = new Date(scheduledTime).getUTCMinutes();
  const hour = new Date(scheduledTime).getUTCHours();
  if (minute === 7) await refreshTokens(env);
  if (minute === 17 && hour === 3) await applyRetention(env);

  await setState(db, "cron_heartbeat", { at: started, events, runs, ms: now() - started });
}

export const CRON_STALE_MS = 5 * 60 * 1000;
