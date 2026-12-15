import { Hono } from "hono";
import { z } from "zod";
import { LIMITS } from "../../shared/flow";
import { writeRole } from "../auth/middleware";
import { ChannelUnavailableError, getAdapter } from "../channels/registry";
import { recordOutbound } from "../engine/store";
import type { AppEnv } from "../env";
import { badRequest, notFound } from "../lib/errors";
import { notify, writeLog } from "../lib/log";
import { rateLimit } from "../lib/ratelimit";
import { incr } from "../lib/stats";
import type { ContactRow, ConversationRow } from "../lib/types";
import { DAY, now } from "../lib/util";
import { body } from "../lib/validate";
import { getWorkspaceSettings } from "./workspace";

export const inboxRoutes = new Hono<AppEnv>();
for (const p of ["/conversations", "/conversations/*"]) inboxRoutes.use(p, writeRole("agent"));

async function getConversation(db: D1Database, accountId: string, id: string) {
  const cv = await db.prepare(`SELECT * FROM conversations WHERE id = ? AND account_id = ?`).bind(id, accountId).first<ConversationRow>();
  if (!cv) throw notFound("Konverzace nebyla nalezena.");
  return cv;
}

async function cancelPendingRuns(db: D1Database, conversationId: string, reason: string) {
  await db
    .prepare(`UPDATE automation_runs SET status = 'cancelled', finished_at = ?, error = ? WHERE conversation_id = ? AND status IN ('waiting','waiting_input','retrying')`)
    .bind(now(), reason, conversationId)
    .run();
}

inboxRoutes.get("/conversations", async (c) => {
  const acc = c.get("account");
  const q = c.req.query();
  const where = ["cv.account_id = ?"];
  const args: unknown[] = [acc.id];
  if (q.include_test !== "1") where.push("ct.is_test = 0");
  if (q.status === "open" || q.status === "resolved") (where.push("cv.status = ?"), args.push(q.status));
  if (q.mode === "human" || q.mode === "bot") (where.push("cv.mode = ?"), args.push(q.mode));
  if (q.unread === "1") where.push("cv.unread_count > 0");
  if (q.mine === "1") (where.push("cv.assigned_user_id = ?"), args.push(c.get("user").id));
  if (q.tag) (where.push("EXISTS (SELECT 1 FROM contact_tags x WHERE x.contact_id = ct.id AND x.tag_id = ?)"), args.push(q.tag));
  if (q.q) {
    const like = `%${q.q.replace(/[%_]/g, "")}%`;
    where.push("(ct.username LIKE ? OR ct.name LIKE ? OR cv.last_preview LIKE ?)");
    args.push(like, like, like);
  }
  if (q.before && /^\d+$/.test(q.before)) (where.push("cv.last_message_at < ?"), args.push(Number(q.before)));
  const r = await c.env.DB.prepare(
    `SELECT cv.*, ct.username, ct.name, ct.avatar_url, ct.status AS contact_status, ct.is_test, u.name AS assigned_name
     FROM conversations cv JOIN contacts ct ON ct.id = cv.contact_id LEFT JOIN users u ON u.id = cv.assigned_user_id
     WHERE ${where.join(" AND ")} ORDER BY cv.last_message_at DESC LIMIT 50`,
  )
    .bind(...args)
    .all();
  return c.json({ conversations: r.results });
});

inboxRoutes.get("/conversations/:id", async (c) => {
  const acc = c.get("account");
  const cv = await getConversation(c.env.DB, acc.id, c.req.param("id"));
  const before = Number(c.req.query("before")) || Number.MAX_SAFE_INTEGER;
  const [contact, messages, tags, runs] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT * FROM contacts WHERE id = ?`).bind(cv.contact_id),
    c.env.DB.prepare(
      `SELECT m.id, m.direction, m.source, m.kind, m.text, m.payload, m.status, m.error, m.created_at, m.automation_id, a.name AS automation_name, u.name AS sent_by
       FROM messages m LEFT JOIN automations a ON a.id = m.automation_id LEFT JOIN users u ON u.id = m.sent_by_user_id
       WHERE m.conversation_id = ? AND m.created_at < ? ORDER BY m.created_at DESC LIMIT 100`,
    ).bind(cv.id, before),
    c.env.DB.prepare(`SELECT t.* FROM contact_tags x JOIN tags t ON t.id = x.tag_id WHERE x.contact_id = ?`).bind(cv.contact_id),
    c.env.DB.prepare(
      `SELECT r.id, r.status, r.resume_at, r.started_at, r.error, a.name AS automation_name FROM automation_runs r JOIN automations a ON a.id = r.automation_id
       WHERE r.conversation_id = ? ORDER BY r.started_at DESC LIMIT 5`,
    ).bind(cv.id),
  ]);
  const lastIn = cv.last_inbound_at ?? 0;
  const settings = await getWorkspaceSettings(c.env.DB, acc.workspace_id);
  return c.json({
    conversation: cv,
    contact: contact.results[0],
    tags: tags.results,
    runs: runs.results,
    messages: messages.results.reverse(),
    window: {
      open: now() - lastIn < LIMITS.messagingWindowMs,
      closesAt: lastIn ? lastIn + LIMITS.messagingWindowMs : null,
      humanAgentUntil: settings.human_agent_tag && lastIn ? lastIn + 7 * DAY : null,
    },
  });
});

/** Manual reply through the official API. Replying takes the conversation over (pauses bots). */
inboxRoutes.post("/conversations/:id/messages", async (c) => {
  const acc = c.get("account");
  const user = c.get("user");
  const cv = await getConversation(c.env.DB, acc.id, c.req.param("id"));
  const input = await body(c, z.object({ text: z.string().trim().min(1, "Zpráva je prázdná.").max(LIMITS.maxTextLength) }));
  await rateLimit(c.env.DB, `send:${user.id}`, 60, 60_000);
  const contact = await c.env.DB.prepare(`SELECT * FROM contacts WHERE id = ?`).bind(cv.contact_id).first<ContactRow>();
  if (!contact) throw notFound();

  const settings = await getWorkspaceSettings(c.env.DB, acc.workspace_id);
  const since = now() - (cv.last_inbound_at ?? 0);
  let humanAgentTag = false;
  if (since > LIMITS.messagingWindowMs) {
    if (settings.human_agent_tag && since <= 7 * DAY) humanAgentTag = true;
    else
      throw badRequest(
        settings.human_agent_tag
          ? "Od poslední zprávy uživatele uběhlo víc než 7 dní – Instagram odeslání nedovolí."
          : "Od poslední zprávy uživatele uběhlo víc než 24 hodin – Instagram odeslání nedovolí. (Tag HUMAN_AGENT lze zapnout v Nastavení, pokud ho máte od Meta schválený.)",
      );
  }

  let adapter;
  try {
    adapter = await getAdapter(c.env, acc, !!contact.is_test);
  } catch (e) {
    if (e instanceof ChannelUnavailableError) throw badRequest(e.message);
    throw e;
  }
  const res = await adapter.send({ kind: "user", id: contact.external_id }, { type: "text", text: input.text }, { humanAgentTag });
  const id = await recordOutbound(c.env.DB, {
    accountId: acc.id,
    conversationId: cv.id,
    contactId: contact.id,
    source: "agent",
    kind: "text",
    text: input.text,
    externalId: res.ok ? res.messageId : null,
    status: res.ok ? (res.simulated ? "simulated" : "sent") : "failed",
    error: res.ok ? null : res.error,
    userId: user.id,
  });
  if (cv.mode !== "human") {
    await c.env.DB.prepare(`UPDATE conversations SET mode = 'human', assigned_user_id = ?, unread_count = 0 WHERE id = ?`).bind(user.id, cv.id).run();
    await cancelPendingRuns(c.env.DB, cv.id, "Konverzaci převzal člověk.");
  } else {
    await c.env.DB.prepare(`UPDATE conversations SET unread_count = 0 WHERE id = ?`).bind(cv.id).run();
  }
  if (res.ok) {
    await incr(c.env.DB, acc.id, [{ metric: "msg_out" }], !!contact.is_test);
    return c.json({ id, status: res.simulated ? "simulated" : "sent" });
  }
  await incr(c.env.DB, acc.id, [{ metric: "msg_failed" }], !!contact.is_test);
  await writeLog(c.env.DB, { workspaceId: acc.workspace_id, accountId: acc.id, level: "error", type: "send", contactId: contact.id, result: "failed", message: `Ruční odeslání selhalo: ${res.error}`, detail: { code: res.code } });
  if (res.tokenInvalid) {
    await c.env.DB.prepare(`UPDATE channel_accounts SET status = 'token_expired', status_detail = ? WHERE id = ?`).bind(res.error, acc.id).run();
    await notify(c.env.DB, { workspaceId: acc.workspace_id, accountId: acc.id, kind: "token_invalid", title: "Neplatný token Instagram účtu", body: "Připojte účet znovu.", dedupeKey: `token_invalid:${acc.id}` });
  }
  throw badRequest(`Zprávu se nepodařilo odeslat: ${res.error}`, { messageId: id });
});

inboxRoutes.post("/conversations/:id/takeover", async (c) => {
  const cv = await getConversation(c.env.DB, c.get("account").id, c.req.param("id"));
  const settings = await getWorkspaceSettings(c.env.DB, c.get("account").workspace_id);
  const until = settings.human_takeover_hours > 0 ? now() + settings.human_takeover_hours * 3_600_000 : null;
  await c.env.DB.prepare(`UPDATE conversations SET mode = 'human', assigned_user_id = ?, human_until = ? WHERE id = ?`).bind(c.get("user").id, until, cv.id).run();
  await cancelPendingRuns(c.env.DB, cv.id, "Konverzaci převzal člověk.");
  return c.json({ ok: true });
});

inboxRoutes.post("/conversations/:id/release", async (c) => {
  const cv = await getConversation(c.env.DB, c.get("account").id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE conversations SET mode = 'bot', assigned_user_id = NULL, human_until = NULL WHERE id = ?`).bind(cv.id).run();
  return c.json({ ok: true });
});

inboxRoutes.post("/conversations/:id/resolve", async (c) => {
  const cv = await getConversation(c.env.DB, c.get("account").id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE conversations SET status = 'resolved', unread_count = 0 WHERE id = ?`).bind(cv.id).run();
  return c.json({ ok: true });
});

inboxRoutes.post("/conversations/:id/reopen", async (c) => {
  const cv = await getConversation(c.env.DB, c.get("account").id, c.req.param("id"));
  await c.env.DB.prepare(`UPDATE conversations SET status = 'open' WHERE id = ?`).bind(cv.id).run();
  return c.json({ ok: true });
});

inboxRoutes.post("/conversations/:id/read", async (c) => {
  const cv = await getConversation(c.env.DB, c.get("account").id, c.req.param("id"));
  if (cv.unread_count) await c.env.DB.prepare(`UPDATE conversations SET unread_count = 0 WHERE id = ?`).bind(cv.id).run();
  return c.json({ ok: true });
});

// ───────── Comments & media ─────────
inboxRoutes.get("/comments", async (c) => {
  const acc = c.get("account");
  const trigger = c.req.query("trigger_id");
  const r = await c.env.DB.prepare(
    `SELECT e.*, t.name AS trigger_name FROM comment_events e LEFT JOIN triggers t ON t.id = e.trigger_id
     WHERE e.account_id = ? ${trigger ? "AND e.trigger_id = ?" : ""} ORDER BY e.created_at DESC LIMIT 100`,
  )
    .bind(...(trigger ? [acc.id, trigger] : [acc.id]))
    .all();
  return c.json({ comments: r.results });
});

/** Recent posts/reels from the Instagram API (for choosing posts in comment automations). */
inboxRoutes.get("/media", async (c) => {
  const acc = c.get("account");
  if (acc.channel === "sandbox") return c.json({ media: [], note: "Testovací účet nemá příspěvky – použijte libovolné ID příspěvku v simulátoru." });
  try {
    const adapter = await getAdapter(c.env, acc, false);
    return c.json({ media: await adapter.listMedia() });
  } catch (e) {
    throw badRequest(`Příspěvky se nepodařilo načíst: ${(e as Error).message}`);
  }
});
