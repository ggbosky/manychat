/** Data access used by the engine (contacts, conversations, messages, contact data). */
import { newId } from "../lib/crypto";
import { incr } from "../lib/stats";
import type { ContactRow, ConversationRow } from "../lib/types";
import { dayNumber, now, preview } from "../lib/util";
import type { ContactSnapshot } from "./conditions";

export async function upsertContact(
  db: D1Database,
  accountId: string,
  externalId: string,
  at: number,
  opts: { username?: string; isTest?: boolean } = {},
): Promise<{ contact: ContactRow; isNew: boolean }> {
  const t = now();
  const id = newId("ct");
  // Single round-trip upsert; `created_at = ?` tells us whether the row was just inserted.
  const row = await db
    .prepare(
      `INSERT INTO contacts (id, account_id, external_id, username, status, first_seen_at, last_interaction_at, is_test, created_at)
       VALUES (?1, ?2, ?3, ?4, 'new', ?5, ?5, ?6, ?7)
       ON CONFLICT (account_id, external_id) DO UPDATE SET
         last_interaction_at = MAX(last_interaction_at, excluded.last_interaction_at),
         username = COALESCE(excluded.username, username)
       RETURNING *`,
    )
    .bind(id, accountId, externalId, opts.username ?? null, at, opts.isTest ? 1 : 0, t)
    .first<ContactRow>();
  if (!row) throw new Error("Contact upsert failed");
  const isNew = row.id === id;
  if (isNew) await incr(db, accountId, [{ metric: "contact_new" }], !!row.is_test);
  return { contact: row, isNew };
}

export async function upsertConversation(db: D1Database, accountId: string, contactId: string): Promise<ConversationRow> {
  const t = now();
  const row = await db
    .prepare(
      `INSERT INTO conversations (id, account_id, contact_id, last_message_at, created_at) VALUES (?,?,?,?,?)
       ON CONFLICT (account_id, contact_id) DO UPDATE SET account_id = account_id
       RETURNING *`,
    )
    .bind(newId("cv"), accountId, contactId, t, t)
    .first<ConversationRow>();
  if (!row) throw new Error("Conversation upsert failed");
  return row;
}

/** Acquires the per-conversation processing lease. Returns false when another worker holds it. */
export async function lockConversation(db: D1Database, id: string, ms = 30_000): Promise<boolean> {
  const t = now();
  const r = await db
    .prepare(`UPDATE conversations SET lock_until = ? WHERE id = ? AND lock_until < ?`)
    .bind(t + ms, id, t)
    .run();
  return r.meta.changes === 1;
}

export async function unlockConversation(db: D1Database, id: string): Promise<void> {
  await db.prepare(`UPDATE conversations SET lock_until = 0 WHERE id = ?`).bind(id).run();
}

export interface InboundRecord {
  conversation: ConversationRow;
  contactId: string;
  accountId: string;
  kind: string;
  text?: string | null;
  payload?: unknown;
  externalId?: string | null;
  at: number;
  isTest: boolean;
}

/**
 * Stores an inbound message and updates the conversation (unread, window, reopen).
 * Returns false when the message was already stored (duplicate delivery).
 */
export async function recordInbound(db: D1Database, r: InboundRecord): Promise<boolean> {
  const id = newId("msg");
  const ins = await db
    .prepare(
      `INSERT OR IGNORE INTO messages (id, account_id, conversation_id, contact_id, direction, source, kind, text, payload, external_id, status, created_at)
       VALUES (?,?,?,?, 'in', 'user', ?,?,?,?, 'received', ?)`,
    )
    .bind(
      id,
      r.accountId,
      r.conversation.id,
      r.contactId,
      r.kind,
      r.text ?? null,
      r.payload ? JSON.stringify(r.payload) : null,
      r.externalId ?? null,
      r.at,
    )
    .run();
  if (ins.meta.changes !== 1) return false;

  const today = dayNumber(r.at);
  const firstToday = r.conversation.active_day !== today;
  await db
    .prepare(
      `UPDATE conversations SET last_message_at = MAX(last_message_at, ?1), last_inbound_at = MAX(COALESCE(last_inbound_at, 0), ?1),
         last_preview = ?2, unread_count = unread_count + 1, status = 'open', active_day = ?3 WHERE id = ?4`,
    )
    .bind(r.at, preview(r.text) ?? `[${r.kind}]`, today, r.conversation.id)
    .run();
  await incr(
    db,
    r.accountId,
    [{ metric: "msg_in" }, ...(firstToday ? [{ metric: "conversation_active" as const }] : [])],
    r.isTest,
  );
  return true;
}

export interface OutboundRecord {
  id?: string;
  accountId: string;
  conversationId: string;
  contactId: string;
  source: "automation" | "agent" | "echo";
  kind: string;
  text?: string | null;
  payload?: unknown;
  externalId?: string | null;
  status: "sending" | "sent" | "failed" | "simulated";
  error?: string | null;
  automationId?: string | null;
  runId?: string | null;
  userId?: string | null;
}

export async function recordOutbound(db: D1Database, r: OutboundRecord): Promise<string> {
  const t = now();
  const id = r.id ?? newId("msg");
  await db.batch([
    db
      .prepare(
        `INSERT INTO messages (id, account_id, conversation_id, contact_id, direction, source, kind, text, payload, external_id, status, error, automation_id, run_id, sent_by_user_id, created_at)
         VALUES (?,?,?,?, 'out', ?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT (id) DO UPDATE SET status = excluded.status, error = excluded.error, external_id = excluded.external_id`,
      )
      .bind(
        id,
        r.accountId,
        r.conversationId,
        r.contactId,
        r.source,
        r.kind,
        r.text ?? null,
        r.payload ? JSON.stringify(r.payload) : null,
        r.externalId ?? null,
        r.status,
        r.error ?? null,
        r.automationId ?? null,
        r.runId ?? null,
        r.userId ?? null,
        t,
      ),
    db
      .prepare(`UPDATE conversations SET last_message_at = ?, last_preview = ? WHERE id = ?`)
      .bind(t, preview(r.text) ?? `[${r.kind}]`, r.conversationId),
  ]);
  return id;
}

/** Loads tags + fields for condition evaluation and message templates. */
export async function loadSnapshot(
  db: D1Database,
  contact: ContactRow,
  opts: { isNew: boolean; lastMessage: string | null },
): Promise<ContactSnapshot & { fieldKeys: Record<string, string | null> }> {
  const [tags, fields] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT tag_id FROM contact_tags WHERE contact_id = ?`).bind(contact.id),
    db
      .prepare(
        `SELECT f.id, f.key, f.type, v.value FROM custom_fields f
         LEFT JOIN contact_field_values v ON v.field_id = f.id AND v.contact_id = ?
         WHERE f.account_id = ?`,
      )
      .bind(contact.id, contact.account_id),
  ]);
  const snap = {
    status: contact.status,
    isNew: opts.isNew,
    lastMessage: opts.lastMessage,
    tagIds: new Set((tags.results as { tag_id: string }[]).map((r) => r.tag_id)),
    fields: new Map<string, string | null>(),
    fieldTypes: new Map<string, string>(),
    fieldKeys: {} as Record<string, string | null>,
  };
  for (const f of fields.results as { id: string; key: string; type: string; value: string | null }[]) {
    snap.fields.set(f.id, f.value);
    snap.fieldTypes.set(f.id, f.type);
    snap.fieldKeys[f.key] = f.value;
  }
  return snap;
}
