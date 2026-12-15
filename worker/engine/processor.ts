/**
 * Durable event pipeline. Webhooks are first persisted to `webhook_events` (deduplicated by a
 * unique key), acknowledged to Meta immediately, then processed – right away via waitUntil and,
 * if that fails or the Worker dies, by the cron job. This gives at-least-once processing with
 * idempotent handlers (unique message ids), i.e. effectively exactly-once side effects.
 */
import type { InboundEvent } from "../channels/types";
import type { Env } from "../env";
import { newId } from "../lib/crypto";
import { notify, writeLog } from "../lib/log";
import type { AccountRow } from "../lib/types";
import { now } from "../lib/util";
import { handleEvent } from "./dispatch";

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000];
/** Echoes are processed later so our own send has stored its message id first. */
const ECHO_DELAY_MS = 15_000;

/** Persists events. Returns ids of newly inserted (non-duplicate) events, in order. */
export async function ingestEvents(db: D1Database, events: InboundEvent[]): Promise<{ id: string; delayed: boolean }[]> {
  if (!events.length) return [];
  const t = now();
  const rows = events.map((ev) => ({ id: newId("evt"), ev, delayed: ev.kind === "echo" }));
  const results = await db.batch(
    rows.map((r) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO webhook_events (id, dedupe_key, channel, account_external_id, event_type, payload, status, next_attempt_at, received_at)
           VALUES (?,?,?,?,?,?, 'pending', ?, ?)`,
        )
        .bind(r.id, r.ev.dedupeKey, r.ev.channel, r.ev.accountExternalId, r.ev.kind, JSON.stringify(r.ev), r.delayed ? t + ECHO_DELAY_MS : 0, t),
    ),
  );
  const accountIds = [...new Set(events.map((e) => e.accountExternalId))];
  await db.batch(
    accountIds.map((id) =>
      db.prepare(`UPDATE channel_accounts SET last_webhook_at = ? WHERE external_id = ? AND channel = 'instagram'`).bind(t, id),
    ),
  );
  return rows.filter((_, i) => results[i].meta.changes === 1).map((r) => ({ id: r.id, delayed: r.delayed }));
}

/** Claims and processes one stored event. Never throws. */
export async function processEvent(env: Env, eventId: string): Promise<string> {
  const db = env.DB;
  const t = now();
  const ev = await db
    .prepare(
      `UPDATE webhook_events SET status = 'processing', attempts = attempts + 1, lock_until = ?
       WHERE id = ? AND status IN ('pending','failed') AND lock_until < ? AND next_attempt_at <= ?
       RETURNING id, payload, attempts, account_external_id, channel`,
    )
    .bind(t + 120_000, eventId, t, t)
    .first<{ id: string; payload: string; attempts: number; account_external_id: string; channel: string }>();
  if (!ev) return "skipped";

  const event = JSON.parse(ev.payload) as InboundEvent;
  const account = await db
    .prepare(`SELECT * FROM channel_accounts WHERE channel = ? AND external_id = ?`)
    .bind(ev.channel, ev.account_external_id)
    .first<AccountRow>();

  const mark = (status: string, error: string | null, next = 0) =>
    db
      .prepare(`UPDATE webhook_events SET status = ?, error = ?, lock_until = 0, next_attempt_at = ?, processed_at = ? WHERE id = ?`)
      .bind(status, error, next, status === "done" || status === "ignored" ? now() : null, ev.id)
      .run();

  if (!account || account.status === "disconnected") {
    await mark("ignored", "Účet není ve FlowDesku připojen.");
    return "ignored";
  }
  try {
    const res = await handleEvent({ env, db, account }, event);
    if (res.status === "deferred") {
      // Conversation busy: give it back without consuming an attempt.
      await db
        .prepare(`UPDATE webhook_events SET status = 'pending', attempts = attempts - 1, lock_until = 0, next_attempt_at = ? WHERE id = ?`)
        .bind(now() + 3_000, ev.id)
        .run();
      return "deferred";
    }
    await mark(res.status, res.note ?? null);
    return res.status;
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    const final = ev.attempts >= MAX_ATTEMPTS;
    await mark("failed", msg.slice(0, 500), final ? Number.MAX_SAFE_INTEGER : now() + BACKOFF_MS[Math.min(ev.attempts - 1, BACKOFF_MS.length - 1)]);
    await writeLog(db, {
      workspaceId: account.workspace_id,
      accountId: account.id,
      level: "error",
      type: "webhook",
      result: final ? "failed" : "retry",
      message: `Zpracování události selhalo (pokus ${ev.attempts}/${MAX_ATTEMPTS}): ${msg}`,
      detail: { event_id: ev.id, kind: event.kind },
    });
    if (final)
      await notify(db, {
        workspaceId: account.workspace_id,
        accountId: account.id,
        kind: "webhook_error",
        title: "Událost se nepodařilo zpracovat",
        body: msg,
        dedupeKey: `event_failed:${account.id}`,
      });
    return "failed";
  }
}

/** Processes due events (used by cron and as a safety net). */
export async function processDueEvents(env: Env, limit = 25): Promise<number> {
  const t = now();
  const rows = await env.DB.prepare(
    `SELECT id FROM webhook_events WHERE status IN ('pending','failed') AND next_attempt_at <= ? AND lock_until < ?
     ORDER BY received_at ASC LIMIT ?`,
  )
    .bind(t, t, limit)
    .all<{ id: string }>();
  for (const r of rows.results) await processEvent(env, r.id);
  return rows.results.length;
}
