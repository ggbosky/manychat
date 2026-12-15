/**
 * Simulator: injects Instagram-like events for a clearly marked TEST contact. The full engine
 * runs (triggers, conditions, waits…), but the transport is the SandboxAdapter – nothing is ever
 * sent to Meta and test traffic is excluded from statistics and the contact list.
 */
import { Hono } from "hono";
import { z } from "zod";
import { writeRole } from "../auth/middleware";
import type { InboundEvent } from "../channels/types";
import { handleEvent } from "../engine/dispatch";
import { startRun } from "../engine/runner";
import { recordInbound, upsertContact, upsertConversation } from "../engine/store";
import type { AppEnv } from "../env";
import { randomToken } from "../lib/crypto";
import { notFound } from "../lib/errors";
import type { AutomationRow } from "../lib/types";
import { now } from "../lib/util";
import { body } from "../lib/validate";

export const simulateRoutes = new Hono<AppEnv>();
for (const p of ["/simulate", "/simulate/*"]) simulateRoutes.use(p, writeRole("admin"));

const testExternalId = (username: string) => `test_${username}`;

async function conversationView(db: D1Database, accountId: string, username: string) {
  const ct = await db.prepare(`SELECT * FROM contacts WHERE account_id = ? AND external_id = ?`).bind(accountId, testExternalId(username)).first<{ id: string }>();
  if (!ct) return { contact: null, messages: [], runs: [] };
  const [messages, runs, tags] = await db.batch([
    db.prepare(`SELECT id, direction, source, kind, text, payload, status, error, created_at FROM messages WHERE contact_id = ? ORDER BY created_at, rowid`).bind(ct.id),
    db.prepare(`SELECT r.id, r.status, r.error, r.resume_at, r.started_at, a.name AS automation_name FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE r.contact_id = ? ORDER BY r.started_at DESC LIMIT 10`).bind(ct.id),
    db.prepare(`SELECT t.name, t.color FROM contact_tags x JOIN tags t ON t.id = x.tag_id WHERE x.contact_id = ?`).bind(ct.id),
  ]);
  const fields = await db
    .prepare(`SELECT f.name, v.value FROM contact_field_values v JOIN custom_fields f ON f.id = v.field_id WHERE v.contact_id = ?`)
    .bind(ct.id)
    .all();
  return { contact: ct, messages: messages.results, runs: runs.results, tags: tags.results, fields: fields.results };
}

simulateRoutes.get("/simulate", async (c) => {
  const username = (c.req.query("username") || "tester").replace(/[^a-z0-9._]/gi, "").slice(0, 30) || "tester";
  return c.json(await conversationView(c.env.DB, c.get("account").id, username));
});

simulateRoutes.post("/simulate", async (c) => {
  const acc = c.get("account");
  const input = await body(
    c,
    z.object({
      type: z.enum(["dm", "story_reply", "story_mention", "comment", "quick_reply"]),
      username: z.string().trim().regex(/^[a-zA-Z0-9._]{1,30}$/, "Neplatné uživatelské jméno"),
      text: z.string().max(1000).default(""),
      media_id: z.string().max(64).optional(),
      payload: z.string().max(1000).optional(),
      /** Run this automation directly (also drafts) instead of trigger matching. */
      automation_id: z.string().max(64).optional(),
    }),
  );
  const db = c.env.DB;
  const ctx = { env: c.env, db, account: acc };
  const t = now();
  const id = randomToken(8);
  const base = {
    channel: acc.channel,
    accountExternalId: acc.external_id,
    contactExternalId: testExternalId(input.username),
    username: input.username,
    timestamp: t,
    test: true,
  } as const;

  if (input.automation_id) {
    const automation = await db.prepare(`SELECT * FROM automations WHERE id = ? AND account_id = ?`).bind(input.automation_id, acc.id).first<AutomationRow>();
    if (!automation) throw notFound("Automatizace nebyla nalezena.");
    const { contact, isNew } = await upsertContact(db, acc.id, base.contactExternalId, t, { username: input.username, isTest: true });
    const conversation = await upsertConversation(db, acc.id, contact.id);
    await recordInbound(db, { conversation, contactId: contact.id, accountId: acc.id, kind: "text", text: input.text || "(test)", externalId: `sim_${id}`, at: t, isTest: true });
    await startRun(ctx, {
      automation,
      contact,
      conversation,
      context: { trigger: "test", text: input.text, isNewContact: isNew, useDraft: true },
    });
    return c.json({ result: "Automatizace spuštěna v testovacím režimu.", ...(await conversationView(db, acc.id, input.username)) });
  }

  let ev: InboundEvent;
  switch (input.type) {
    case "comment":
      ev = { ...base, kind: "comment", dedupeKey: `sim:c:${id}`, text: input.text, comment: { id: `simc_${id}`, mediaId: input.media_id || "sim_media", text: input.text } };
      break;
    case "story_mention":
      ev = { ...base, kind: "story_mention", dedupeKey: `sim:m:${id}`, messageId: `sim_${id}`, attachments: [{ type: "story_mention", url: "https://example.com/story" }] };
      break;
    default:
      ev = {
        ...base,
        kind: "message",
        dedupeKey: `sim:m:${id}`,
        messageId: `sim_${id}`,
        text: input.text,
        quickReplyPayload: input.type === "quick_reply" ? input.payload : undefined,
        storyReply: input.type === "story_reply" ? { id: "sim_story", url: "https://example.com/story" } : undefined,
      };
  }
  const res = await handleEvent(ctx, ev);
  return c.json({ result: res.note ?? res.status, ...(await conversationView(db, acc.id, input.username)) });
});

simulateRoutes.post("/simulate/reset", async (c) => {
  const acc = c.get("account");
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM comment_events WHERE account_id = ? AND contact_id IN (SELECT id FROM contacts WHERE account_id = ? AND is_test = 1)`).bind(acc.id, acc.id),
    c.env.DB.prepare(`DELETE FROM contacts WHERE account_id = ? AND is_test = 1`).bind(acc.id),
  ]);
  return c.json({ ok: true });
});
