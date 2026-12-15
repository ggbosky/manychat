/**
 * Event dispatch: InboundEvent → contact/conversation/message records → the single automation
 * that should react (quick-reply continuation, pending input, or the best matching trigger).
 */
import { renderTemplate } from "../../shared/template";
import type { TriggerConfigMap } from "../../shared/triggers";
import { matchKeywords } from "../../shared/triggers";
import { getAdapter } from "../channels/registry";
import type { InboundEvent } from "../channels/types";
import { newId } from "../lib/crypto";
import { writeLog } from "../lib/log";
import { incr } from "../lib/stats";
import type { AutomationRow, ContactRow, ConversationRow, RunRow, TriggerRow } from "../lib/types";
import { DAY, now, safeJson, sleep } from "../lib/util";
import { executeRun, parseFlow, parsePayload, startRun, type EngineCtx } from "./runner";
import { lockConversation, recordInbound, recordOutbound, unlockConversation, upsertContact, upsertConversation } from "./store";

export type DispatchResult = { status: "done" | "ignored" | "deferred"; note?: string };

type TriggerWithAutomation = TriggerRow & { a_status: string };

/** Chooses the trigger for an event. Type precedence first, then `priority` (lower = earlier). */
export function selectTrigger(
  triggers: TriggerWithAutomation[],
  ev: InboundEvent,
  isNewContact: boolean,
): { trigger: TriggerWithAutomation; matched: string | true } | null {
  const byType = (type: string) => triggers.filter((t) => t.type === type);
  const tryKeyword = (list: TriggerWithAutomation[], text: string | undefined) => {
    for (const t of list) {
      const cfg = safeJson<TriggerConfigMap["keyword"]>(t.config, { keywords: [], match: "word", case_sensitive: false });
      // Keyword triggers must have at least one keyword (empty would match everything).
      if (t.type === "keyword" && !cfg.keywords?.some((k) => k.trim())) continue;
      const m = matchKeywords(text, cfg);
      if (m) return { trigger: t, matched: m };
    }
    return null;
  };
  const dmAny = () => {
    for (const t of byType("dm_any")) {
      const cfg = safeJson<TriggerConfigMap["dm_any"]>(t.config, { only_first_message: false });
      if (!cfg.only_first_message || isNewContact) return { trigger: t, matched: true as const };
    }
    return null;
  };

  switch (ev.kind) {
    case "comment": {
      for (const t of byType("comment")) {
        const cfg = safeJson<TriggerConfigMap["comment"]>(t.config, {} as TriggerConfigMap["comment"]);
        if (cfg.media_ids?.length && (!ev.comment?.mediaId || !cfg.media_ids.includes(ev.comment.mediaId))) continue;
        const m = matchKeywords(ev.comment?.text, { keywords: cfg.keywords ?? [], match: cfg.match ?? "word", case_sensitive: !!cfg.case_sensitive });
        if (m) return { trigger: t, matched: m };
      }
      return null;
    }
    case "story_mention":
      return byType("story_mention")[0] ? { trigger: byType("story_mention")[0], matched: true } : null;
    case "message":
    case "postback": {
      if (ev.storyReply) {
        const s = tryKeyword(byType("story_reply"), ev.text);
        if (s) return s;
      }
      return tryKeyword(byType("keyword"), ev.text) ?? (ev.kind === "message" ? dmAny() : null);
    }
    default:
      return null;
  }
}

async function loadTriggers(db: D1Database, accountId: string): Promise<TriggerWithAutomation[]> {
  const r = await db
    .prepare(
      `SELECT t.*, a.status AS a_status FROM triggers t JOIN automations a ON a.id = t.automation_id
       WHERE t.account_id = ? AND t.active = 1 AND a.status = 'active'
       ORDER BY t.priority ASC, t.created_at ASC`,
    )
    .bind(accountId)
    .all<TriggerWithAutomation>();
  return r.results;
}

export async function handleEvent(ctx: EngineCtx, ev: InboundEvent): Promise<DispatchResult> {
  const { db, account } = ctx;
  const isTest = !!ev.test;

  if (ev.kind === "read") {
    // Real read receipt from Instagram → mark our messages up to that one as seen.
    await db
      .prepare(
        `UPDATE messages SET status = 'seen' WHERE account_id = ?1 AND direction = 'out' AND status = 'sent'
         AND conversation_id = (SELECT conversation_id FROM messages WHERE account_id = ?1 AND external_id = ?2)
         AND created_at <= (SELECT created_at FROM messages WHERE account_id = ?1 AND external_id = ?2)`,
      )
      .bind(account.id, ev.messageId ?? "")
      .run();
    return { status: "done" };
  }

  const { contact, isNew } = await upsertContact(db, account.id, ev.contactExternalId, ev.timestamp, {
    username: ev.username,
    isTest,
  });
  let conversation = await upsertConversation(db, account.id, contact.id);

  // Serialize processing per conversation so consecutive messages are handled in order.
  let locked = false;
  for (let i = 0; i < 10 && !locked; i++) {
    locked = await lockConversation(db, conversation.id);
    if (!locked) await sleep(300);
  }
  if (!locked) return { status: "deferred", note: "conversation busy" };

  try {
    if (ev.kind === "echo") {
      const known = await db
        .prepare(`SELECT 1 FROM messages WHERE account_id = ? AND external_id = ?`)
        .bind(account.id, ev.messageId ?? "")
        .first();
      if (known) return { status: "ignored", note: "own echo" };
      // Sent manually from the Instagram app – keep the history complete.
      await recordOutbound(db, {
        accountId: account.id,
        conversationId: conversation.id,
        contactId: contact.id,
        source: "echo",
        kind: "text",
        text: ev.text ?? "[příloha]",
        externalId: ev.messageId,
        status: "sent",
      });
      return { status: "done" };
    }

    if (ev.kind === "comment") {
      const ins = await db
        .prepare(
          `INSERT OR IGNORE INTO comment_events (id, account_id, comment_id, media_id, contact_id, username, text, created_at)
           VALUES (?,?,?,?,?,?,?,?)`,
        )
        .bind(newId("cmt"), account.id, ev.comment!.id, ev.comment!.mediaId ?? null, contact.id, ev.username ?? null, ev.comment!.text ?? null, ev.timestamp)
        .run();
      if (ins.meta.changes !== 1) return { status: "ignored", note: "duplicate comment" };
      await incr(db, account.id, [{ metric: "comment_in" }], isTest);
    } else {
      const kind = ev.kind === "story_mention" ? "story_mention" : ev.kind === "postback" ? "postback" : ev.storyReply ? "story_reply" : ev.text ? "text" : "media";
      const stored = await recordInbound(db, {
        conversation,
        contactId: contact.id,
        accountId: account.id,
        kind,
        text: ev.text ?? (ev.unsupported ? "[nepodporovaný typ zprávy]" : null),
        payload: ev.attachments || ev.storyReply ? { attachments: ev.attachments, story: ev.storyReply } : undefined,
        externalId: ev.messageId,
        at: ev.timestamp,
        isTest,
      });
      if (!stored) return { status: "ignored", note: "duplicate message" };
    }

    if (!isTest && account.channel === "instagram" && (!contact.profile_fetched_at || now() - contact.profile_fetched_at > 7 * DAY)) {
      await refreshProfile(ctx, contact);
    }

    // Human takeover pauses automations (optionally only for a limited time).
    if (conversation.mode === "human") {
      if (conversation.human_until && conversation.human_until < now()) {
        await db.prepare(`UPDATE conversations SET mode = 'bot', human_until = NULL WHERE id = ?`).bind(conversation.id).run();
        conversation = { ...conversation, mode: "bot", human_until: null };
      } else {
        return { status: "done", note: "human mode – automations paused" };
      }
    }
    if (account.status !== "active" && account.channel === "instagram") {
      return { status: "done", note: `account ${account.status} – automations skipped` };
    }

    return await route(ctx, ev, contact, conversation, isNew);
  } finally {
    await unlockConversation(db, conversation.id);
  }
}

async function route(
  ctx: EngineCtx,
  ev: InboundEvent,
  contact: ContactRow,
  conversation: ConversationRow,
  isNew: boolean,
): Promise<DispatchResult> {
  const { db, account } = ctx;
  const text = ev.text ?? null;

  // 1) Quick reply / postback created by FlowDesk → continue that flow at the chosen branch.
  const payload = parsePayload(ev.quickReplyPayload ?? ev.postbackPayload);
  if (payload) {
    const automation = await db
      .prepare(`SELECT * FROM automations WHERE id = ? AND account_id = ?`)
      .bind(payload.automationId, account.id)
      .first<AutomationRow>();
    if (automation && (automation.status === "active" || contact.is_test)) {
      const flow = parseFlow(automation, !!contact.is_test && !!automation.draft_flow);
      const target = flow.edges.find((e) => e.source === payload.nodeId && (e.sourceHandle || "out") === payload.handle)?.target;
      await cancelWaitingInput(db, contact.id);
      if (target) {
        await startRun(ctx, {
          automation,
          contact,
          conversation,
          context: { trigger: "quick_reply", text, isNewContact: isNew, useDraft: !!contact.is_test && !!automation.draft_flow },
          startNodeId: target,
        });
        return { status: "done", note: "quick reply branch" };
      }
      return { status: "done", note: "quick reply without connected branch" };
    }
  }

  // 2) A run is waiting for this contact's answer (collect_input).
  if (ev.kind === "message") {
    const waiting = await db
      .prepare(`SELECT * FROM automation_runs WHERE contact_id = ? AND status = 'waiting_input' ORDER BY started_at DESC LIMIT 1`)
      .bind(contact.id)
      .first<RunRow>();
    if (waiting) {
      await executeRun(ctx, waiting.id, { text: text ?? "" });
      return { status: "done", note: "input captured" };
    }
  }

  // 3) Triggers.
  const triggers = await loadTriggers(db, account.id);
  const sel = selectTrigger(triggers, ev, isNew);
  if (!sel) return { status: "done", note: "no matching trigger" };
  const { trigger } = sel;
  const automation = await db.prepare(`SELECT * FROM automations WHERE id = ?`).bind(trigger.automation_id).first<AutomationRow>();
  if (!automation) return { status: "done", note: "automation missing" };
  await db.prepare(`UPDATE triggers SET match_count = match_count + 1 WHERE id = ?`).bind(trigger.id).run();

  if (ev.kind === "comment") {
    const cfg = safeJson<TriggerConfigMap["comment"]>(trigger.config, {} as TriggerConfigMap["comment"]);
    await db.prepare(`UPDATE comment_events SET trigger_id = ? WHERE account_id = ? AND comment_id = ?`).bind(trigger.id, account.id, ev.comment!.id).run();
    const replies = (cfg.public_replies ?? []).map((r) => r.trim()).filter(Boolean);
    if (replies.length) {
      const text = renderTemplate(replies[Math.floor(Math.random() * replies.length)], { name: contact.name, username: contact.username });
      const adapter = await getAdapter(ctx.env, account, !!contact.is_test);
      const res = await adapter.replyToComment(ev.comment!.id, text);
      await db
        .prepare(`UPDATE comment_events SET public_reply_status = ?, error = COALESCE(?, error) WHERE account_id = ? AND comment_id = ?`)
        .bind(res.ok ? "sent" : "failed", res.ok ? null : res.error.slice(0, 300), account.id, ev.comment!.id)
        .run();
      if (res.ok) await incr(db, account.id, [{ metric: "comment_public_reply", automationId: automation.id }], !!contact.is_test);
      else
        await writeLog(db, {
          workspaceId: account.workspace_id,
          accountId: account.id,
          level: "error",
          type: "comment",
          automationId: automation.id,
          contactId: contact.id,
          result: "failed",
          message: `Veřejná odpověď na komentář selhala: ${res.error}`,
          detail: { code: res.ok ? undefined : res.code },
        });
    }
    if (!cfg.private_reply)
      await db.prepare(`UPDATE comment_events SET private_reply_status = 'skipped' WHERE account_id = ? AND comment_id = ?`).bind(account.id, ev.comment!.id).run();
    await startRun(ctx, {
      automation,
      contact,
      conversation,
      triggerId: trigger.id,
      context: {
        trigger: "comment",
        text: ev.comment?.text ?? null,
        commentId: ev.comment!.id,
        commentAt: ev.timestamp,
        privateReplyPending: !!cfg.private_reply,
        isNewContact: isNew,
      },
    });
    return { status: "done", note: `comment trigger ${trigger.id}` };
  }

  await startRun(ctx, {
    automation,
    contact,
    conversation,
    triggerId: trigger.id,
    context: { trigger: trigger.type, text, isNewContact: isNew },
  });
  return { status: "done", note: `trigger ${trigger.id}` };
}

async function cancelWaitingInput(db: D1Database, contactId: string) {
  await db
    .prepare(`UPDATE automation_runs SET status = 'cancelled', finished_at = ?, error = 'Nahrazeno volbou rychlé odpovědi.' WHERE contact_id = ? AND status = 'waiting_input'`)
    .bind(now(), contactId)
    .run();
}

async function refreshProfile(ctx: EngineCtx, contact: ContactRow) {
  try {
    const adapter = await getAdapter(ctx.env, ctx.account, false);
    const p = await adapter.fetchProfile(contact.external_id);
    await ctx.db
      .prepare(
        `UPDATE contacts SET name = COALESCE(?, name), username = COALESCE(?, username), avatar_url = COALESCE(?, avatar_url), profile_fetched_at = ? WHERE id = ?`,
      )
      .bind(p?.name ?? null, p?.username ?? null, p?.avatarUrl ?? null, now(), contact.id)
      .run();
    if (p) {
      contact.name = p.name ?? contact.name;
      contact.username = p.username ?? contact.username;
    }
  } catch {
    /* profile is optional */
  }
}
