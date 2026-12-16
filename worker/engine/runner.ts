/**
 * Automation run executor.
 *
 * A run walks the flow graph node by node. State lives in `automation_runs`, so a run can stop
 * (wait, waiting for user input, retry after an API error, Worker crash) and be resumed later by
 * the cron job from `current_node`. Guards: max steps per run, max nesting depth, per-contact run
 * rate, run lease (`lock_until`) so two workers never execute the same run concurrently, and
 * deterministic outbound message IDs so a retried step never sends the same message twice.
 */
import type { Flow, FlowNode, NodeDataMap } from "../../shared/flow";
import { LIMITS, waitMs } from "../../shared/flow";
import { renderTemplate } from "../../shared/template";
import { ChannelUnavailableError, getAdapter } from "../channels/registry";
import type { ChannelAdapter, OutboundMessage, SendResult } from "../channels/types";
import type { Env } from "../env";
import { newId } from "../lib/crypto";
import { notify, writeLog } from "../lib/log";
import { incr } from "../lib/stats";
import type { AccountRow, AutomationRow, ContactRow, ConversationRow, RunRow } from "../lib/types";
import { now, safeJson } from "../lib/util";
import { coerceFieldValue, evalCondition, pickWeighted, validateInput } from "./conditions";
import { loadSnapshot, recordOutbound } from "./store";

export interface EngineCtx {
  env: Env;
  db: D1Database;
  account: AccountRow;
}

export interface RunContext {
  trigger?: string;
  text?: string | null;
  commentId?: string;
  commentAt?: number;
  privateReplyPending?: boolean;
  isNewContact?: boolean;
  input?: { nodeId: string; retries: number };
  useDraft?: boolean;
}

const RETRY_BACKOFF_MS = [30_000, 120_000, 600_000];
const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 3600 * 1000;
export const PAYLOAD_PREFIX = "fd1";

export function quickReplyPayload(automationId: string, nodeId: string, handle: string) {
  return `${PAYLOAD_PREFIX}|${automationId}|${nodeId}|${handle}`;
}

export function parsePayload(p: string | undefined | null) {
  if (!p) return null;
  const [prefix, automationId, nodeId, handle] = p.split("|");
  if (prefix !== PAYLOAD_PREFIX || !automationId || !nodeId || !handle) return null;
  return { automationId, nodeId, handle };
}

type Step =
  | { t: "next"; handle: string }
  | { t: "wait"; until: number }
  | { t: "input"; until: number | null }
  | { t: "end" }
  | { t: "retry"; error: string }
  | { t: "fail"; error: string };

export function parseFlow(a: AutomationRow, useDraft: boolean): Flow {
  return safeJson<Flow>(useDraft && a.draft_flow ? a.draft_flow : a.flow, { nodes: [], edges: [] });
}

/** Creates a run and executes it immediately. Returns the run id (or null when blocked by limits). */
export async function startRun(
  ctx: EngineCtx,
  args: {
    automation: AutomationRow;
    contact: ContactRow;
    conversation: ConversationRow;
    triggerId?: string | null;
    context: RunContext;
    startNodeId?: string;
    depth?: number;
  },
): Promise<string | null> {
  const { db, account } = ctx;
  const t = now();
  const isTest = !!args.contact.is_test;

  // Loop / spam guard: limit runs per contact per minute.
  const recent = await db
    .prepare(`SELECT COUNT(*) AS c FROM automation_runs WHERE contact_id = ? AND started_at > ?`)
    .bind(args.contact.id, t - 60_000)
    .first<{ c: number }>();
  if ((recent?.c ?? 0) >= LIMITS.maxRunsPerContactPerMinute) {
    await writeLog(db, {
      workspaceId: account.workspace_id,
      accountId: account.id,
      level: "warn",
      type: "automation",
      automationId: args.automation.id,
      contactId: args.contact.id,
      result: "blocked",
      message: `Limit ${LIMITS.maxRunsPerContactPerMinute} spuštění za minutu pro kontakt překročen – automatizace nespuštěna.`,
    });
    return null;
  }

  const flow = parseFlow(args.automation, !!args.context.useDraft);
  let startNode = args.startNodeId;
  if (!startNode) {
    const start = flow.nodes.find((n) => n.type === "start");
    startNode = start ? flow.edges.find((e) => e.source === start.id)?.target : undefined;
  }
  const runId = newId("run");
  await db.batch([
    db
      .prepare(
        `INSERT INTO automation_runs (id, account_id, automation_id, contact_id, conversation_id, trigger_id, status, current_node, context, depth, is_test, started_at, updated_at)
         VALUES (?,?,?,?,?,?, 'running', ?,?,?,?,?,?)`,
      )
      .bind(
        runId,
        account.id,
        args.automation.id,
        args.contact.id,
        args.conversation.id,
        args.triggerId ?? null,
        startNode ?? null,
        JSON.stringify(args.context),
        args.depth ?? 0,
        isTest ? 1 : 0,
        t,
        t,
      ),
    db
      .prepare(`UPDATE automations SET run_count = run_count + 1, last_run_at = ? WHERE id = ?`)
      .bind(t, args.automation.id),
  ]);
  await incr(db, account.id, [{ metric: "run_started", automationId: args.automation.id }], isTest);
  await executeRun(ctx, runId, {});
  return runId;
}

interface ResumeInput {
  text?: string | null;
  timeout?: boolean;
}

/** Executes (or resumes) a run until it finishes or has to pause. Safe to call concurrently. */
export async function executeRun(ctx: EngineCtx, runId: string, input: ResumeInput): Promise<void> {
  const { db, env, account } = ctx;
  const t0 = now();
  // Claim the run lease. Only one executor may hold it.
  const claimed = await db
    .prepare(
      `UPDATE automation_runs SET lock_until = ?, updated_at = ? WHERE id = ? AND lock_until < ?
       AND status IN ('running','waiting','waiting_input','retrying') RETURNING *`,
    )
    .bind(t0 + 60_000, t0, runId, t0)
    .first<RunRow>();
  if (!claimed) return;
  const run = claimed;
  const context = safeJson<RunContext>(run.context, {});
  const steps: D1PreparedStatement[] = [];
  const logStep = (node: FlowNode, status: "ok" | "error" | "skipped", detail?: string) =>
    steps.push(
      db
        .prepare(`INSERT INTO run_steps (id, run_id, node_id, node_type, status, detail, created_at) VALUES (?,?,?,?,?,?,?)`)
        .bind(newId("st"), run.id, node.id, node.type, status, detail?.slice(0, 500) ?? null, now()),
    );

  const finish = async (
    status: RunRow["status"],
    patch: { current_node?: string | null; resume_at?: number | null; error?: string | null; attempts?: number } = {},
  ) => {
    const terminal = status === "completed" || status === "failed" || status === "cancelled";
    steps.push(
      db
        .prepare(
          `UPDATE automation_runs SET status = ?, current_node = ?, resume_at = ?, error = ?, attempts = ?, steps_executed = ?,
             context = ?, lock_until = 0, finished_at = ?, updated_at = ? WHERE id = ?`,
        )
        .bind(
          status,
          patch.current_node === undefined ? run.current_node : patch.current_node,
          patch.resume_at ?? null,
          patch.error ?? null,
          patch.attempts ?? run.attempts,
          run.steps_executed,
          JSON.stringify(context),
          terminal ? now() : null,
          now(),
          run.id,
        ),
    );
    await db.batch(steps);
    if (status === "completed") await incr(db, account.id, [{ metric: "run_completed", automationId: run.automation_id }], !!run.is_test);
    if (status === "failed") {
      await incr(db, account.id, [{ metric: "run_failed", automationId: run.automation_id }], !!run.is_test);
      await writeLog(db, {
        workspaceId: account.workspace_id,
        accountId: account.id,
        level: "error",
        type: "automation",
        automationId: run.automation_id,
        contactId: run.contact_id,
        runId: run.id,
        result: "failed",
        message: patch.error ?? "Automatizace selhala.",
      });
      if (!run.is_test)
        await notify(db, {
          workspaceId: account.workspace_id,
          accountId: account.id,
          kind: "automation_error",
          title: "Automatizace selhala",
          body: patch.error ?? "",
          dedupeKey: `run_failed:${run.automation_id}`,
        });
    }
  };

  const [automation, contact, conversation] = await Promise.all([
    db.prepare(`SELECT * FROM automations WHERE id = ?`).bind(run.automation_id).first<AutomationRow>(),
    db.prepare(`SELECT * FROM contacts WHERE id = ?`).bind(run.contact_id).first<ContactRow>(),
    db.prepare(`SELECT * FROM conversations WHERE id = ?`).bind(run.conversation_id).first<ConversationRow>(),
  ]);
  if (!automation || !contact || !conversation) return finish("cancelled", { error: "Automatizace nebo kontakt byl smazán." });
  if (!run.is_test && automation.status !== "active")
    return finish("cancelled", { error: "Automatizace byla deaktivována." });
  if (conversation.mode === "human" && run.status !== "running")
    return finish("cancelled", { error: "Konverzaci převzal člověk – automatizace ukončena." });

  const flow = parseFlow(automation, !!context.useDraft);
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  const nextOf = (nodeId: string, handle: string) =>
    flow.edges.find((e) => e.source === nodeId && (e.sourceHandle || "out") === handle)?.target ?? null;

  const snap = await loadSnapshot(db, contact, { isNew: !!context.isNewContact, lastMessage: input.text ?? context.text ?? null });
  const vars = () => ({ name: contact.name, username: contact.username, message: snap.lastMessage, fields: snap.fieldKeys });

  let adapter: ChannelAdapter | null = null;
  const getAdapterOnce = async () => (adapter ??= await getAdapter(env, account, !!run.is_test));

  /** Sends one outbound message with window checks, idempotency and error classification. */
  const deliver = async (node: FlowNode, msg: OutboundMessage, text: string | null): Promise<Step | null> => {
    const msgId = `msg_${run.id}_${run.steps_executed}`;
    const existing = await db.prepare(`SELECT status FROM messages WHERE id = ?`).bind(msgId).first<{ status: string }>();
    if (existing && (existing.status === "sent" || existing.status === "simulated")) return null; // already delivered

    const t = now();
    const usePrivateReply = !!context.privateReplyPending && !!context.commentId;
    if (usePrivateReply) {
      if (context.commentAt && t - context.commentAt > PRIVATE_REPLY_WINDOW_MS)
        return { t: "fail", error: "Soukromou odpověď na komentář lze poslat jen do 7 dnů od komentáře." };
    } else {
      // Re-read the window – the user may have written since the run started.
      const conv = await db
        .prepare(`SELECT last_inbound_at FROM conversations WHERE id = ?`)
        .bind(conversation.id)
        .first<{ last_inbound_at: number | null }>();
      if (!conv?.last_inbound_at || t - conv.last_inbound_at > LIMITS.messagingWindowMs)
        return {
          t: "fail",
          error: "Instagram nedovoluje poslat zprávu: uživatel nenapsal během posledních 24 hodin (nebo po soukromé odpovědi zatím neodpověděl).",
        };
    }
    let res: SendResult;
    try {
      res = await (await getAdapterOnce()).send(
        usePrivateReply ? { kind: "comment", commentId: context.commentId! } : { kind: "user", id: contact.external_id },
        msg,
      );
    } catch (e) {
      if (e instanceof ChannelUnavailableError) return { t: "fail", error: e.message };
      res = { ok: false, error: (e as Error).message, retryable: true };
    }
    const kind = msg.type === "text" ? "text" : msg.type === "media" ? "media" : "template";
    const payload = msg.type === "text" ? (msg.quickReplies?.length ? { quick_replies: msg.quickReplies } : undefined) : msg;
    await recordOutbound(db, {
      id: msgId,
      accountId: account.id,
      conversationId: conversation.id,
      contactId: contact.id,
      source: "automation",
      kind: usePrivateReply ? "comment_reply" : kind,
      text,
      payload,
      externalId: res.ok ? res.messageId : null,
      status: res.ok ? (res.simulated ? "simulated" : "sent") : "failed",
      error: res.ok ? null : res.error,
      automationId: automation.id,
      runId: run.id,
    });
    if (res.ok) {
      await incr(db, account.id, [{ metric: "msg_out", automationId: automation.id }], !!run.is_test);
      if (usePrivateReply) {
        context.privateReplyPending = false;
        await db
          .prepare(`UPDATE comment_events SET private_reply_status = 'sent' WHERE account_id = ? AND comment_id = ?`)
          .bind(account.id, context.commentId!)
          .run();
        await incr(db, account.id, [{ metric: "comment_private_reply", automationId: automation.id }], !!run.is_test);
      }
      return null;
    }
    await incr(db, account.id, [{ metric: "msg_failed", automationId: automation.id }], !!run.is_test);
    if (usePrivateReply)
      await db
        .prepare(`UPDATE comment_events SET private_reply_status = 'failed', error = ? WHERE account_id = ? AND comment_id = ?`)
        .bind(res.error.slice(0, 300), account.id, context.commentId!)
        .run();
    await writeLog(db, {
      workspaceId: account.workspace_id,
      accountId: account.id,
      level: "error",
      type: "send",
      automationId: automation.id,
      contactId: contact.id,
      runId: run.id,
      result: res.retryable ? "retry" : "failed",
      message: `Odeslání zprávy selhalo: ${res.error}`,
      detail: { code: res.code, node: node.id },
    });
    if (res.tokenInvalid) {
      await db
        .prepare(`UPDATE channel_accounts SET status = 'token_expired', status_detail = ?, updated_at = ? WHERE id = ?`)
        .bind(res.error.slice(0, 300), now(), account.id)
        .run();
      await notify(db, {
        workspaceId: account.workspace_id,
        accountId: account.id,
        kind: "token_invalid",
        title: `Neplatný token účtu @${account.username ?? account.external_id}`,
        body: "Připojte Instagram účet znovu v sekci Připojené účty.",
        dedupeKey: `token_invalid:${account.id}`,
      });
      return { t: "fail", error: `Neplatný přístupový token: ${res.error}` };
    }
    if (!run.is_test)
      await notify(db, {
        workspaceId: account.workspace_id,
        accountId: account.id,
        kind: "send_failed",
        title: "Nepodařilo se odeslat zprávu",
        body: res.error,
        dedupeKey: `send_failed:${automation.id}`,
      });
    return res.retryable ? { t: "retry", error: res.error } : { t: "fail", error: res.error };
  };

  const pending: { child: AutomationRow | null } = { child: null };
  const exec = async (node: FlowNode): Promise<Step> => {
    switch (node.type) {
      case "start":
        return { t: "next", handle: "out" };
      case "send_message": {
        const d = node.data as NodeDataMap["send_message"];
        const text = renderTemplate(d.text, vars()).slice(0, LIMITS.maxTextLength);
        const qrs = (d.quick_replies ?? []).map((q, i) => ({
          title: q.title.slice(0, LIMITS.maxQuickReplyTitle),
          payload: quickReplyPayload(automation.id, node.id, `qr${i}`),
        }));
        return (await deliver(node, { type: "text", text, quickReplies: qrs }, text)) ?? { t: "next", handle: "out" };
      }
      case "send_media": {
        const d = node.data as NodeDataMap["send_media"];
        return (await deliver(node, { type: "media", mediaType: d.media_type, url: d.url }, `[${d.media_type}] ${d.url}`)) ?? { t: "next", handle: "out" };
      }
      case "send_link": {
        const d = node.data as NodeDataMap["send_link"];
        const msg: OutboundMessage = {
          type: "link",
          title: renderTemplate(d.title ?? "", vars()).slice(0, 80),
          body: d.body?.trim() ? renderTemplate(d.body, vars()).slice(0, 640) : undefined,
          subtitle: d.subtitle ? renderTemplate(d.subtitle, vars()).slice(0, 80) : undefined,
          url: d.url,
          buttonTitle: d.button_title.slice(0, 20),
          imageUrl: d.image_url || undefined,
        };
        return (await deliver(node, msg, `${msg.body ?? msg.title} – ${d.url}`)) ?? { t: "next", handle: "out" };
      }
      case "add_tag": {
        const d = node.data as NodeDataMap["add_tag"];
        await db
          .prepare(`INSERT OR IGNORE INTO contact_tags (contact_id, tag_id, created_at) SELECT ?, id, ? FROM tags WHERE id = ? AND account_id = ?`)
          .bind(contact.id, now(), d.tag_id, account.id)
          .run();
        snap.tagIds.add(d.tag_id);
        return { t: "next", handle: "out" };
      }
      case "remove_tag": {
        const d = node.data as NodeDataMap["remove_tag"];
        await db.prepare(`DELETE FROM contact_tags WHERE contact_id = ? AND tag_id = ?`).bind(contact.id, d.tag_id).run();
        snap.tagIds.delete(d.tag_id);
        return { t: "next", handle: "out" };
      }
      case "set_field": {
        const d = node.data as NodeDataMap["set_field"];
        const ok = await setField(db, account.id, contact.id, d.field_id, renderTemplate(d.value, vars()), snap);
        if (!ok) logStep(node, "error", "Hodnota neodpovídá typu pole – přeskočeno.");
        return { t: "next", handle: "out" };
      }
      case "set_status": {
        const d = node.data as NodeDataMap["set_status"];
        await db.prepare(`UPDATE contacts SET status = ? WHERE id = ?`).bind(d.status, contact.id).run();
        snap.status = d.status;
        contact.status = d.status;
        return { t: "next", handle: "out" };
      }
      case "add_note": {
        const d = node.data as NodeDataMap["add_note"];
        await db
          .prepare(`INSERT INTO contact_notes (id, contact_id, author, body, created_at) VALUES (?,?,?,?,?)`)
          .bind(newId("note"), contact.id, `Automatizace: ${automation.name}`, renderTemplate(d.text, vars()).slice(0, 2000), now())
          .run();
        return { t: "next", handle: "out" };
      }
      case "condition": {
        if ((node.data as NodeDataMap["condition"]).rules.some((r) => r.type === "follows_account")) {
          try {
            snap.follows = await (await getAdapterOnce()).isFollowing(contact.external_id);
          } catch {
            snap.follows = null;
          }
        }
        return { t: "next", handle: evalCondition(node.data as NodeDataMap["condition"], snap) ? "true" : "false" };
      }
      case "random_split": {
        const d = node.data as NodeDataMap["random_split"];
        return { t: "next", handle: `b${pickWeighted(d.weights, Math.random())}` };
      }
      case "wait":
        return { t: "wait", until: now() + Math.min(waitMs(node.data as NodeDataMap["wait"]), LIMITS.maxWaitMs) };
      case "collect_input": {
        const d = node.data as NodeDataMap["collect_input"];
        const waiting = context.input?.nodeId === node.id;
        if (waiting && input.timeout) {
          context.input = undefined;
          return { t: "next", handle: "timeout" };
        }
        if (waiting && input.text !== undefined) {
          const value = validateInput(d.validation, input.text ?? undefined);
          const stored = value !== null && (await setField(db, account.id, contact.id, d.field_id, value, snap));
          if (stored) {
            context.input = undefined;
            return { t: "next", handle: "out" };
          }
          const retries = context.input!.retries;
          if (retries >= (d.max_retries ?? 0)) {
            context.input = undefined;
            return { t: "next", handle: "invalid" };
          }
          const retryText = renderTemplate(d.retry_text?.trim() || d.question, vars());
          run.steps_executed++; // distinct idempotency key for the retry prompt
          const r = await deliver(node, { type: "text", text: retryText }, retryText);
          if (r) return r;
          context.input = { nodeId: node.id, retries: retries + 1 };
          return { t: "input", until: d.timeout_hours ? now() + d.timeout_hours * 3_600_000 : null };
        }
        const q = renderTemplate(d.question, vars());
        const r = await deliver(node, { type: "text", text: q }, q);
        if (r) return r;
        context.input = { nodeId: node.id, retries: 0 };
        return { t: "input", until: d.timeout_hours ? now() + d.timeout_hours * 3_600_000 : null };
      }
      case "handoff": {
        const d = node.data as NodeDataMap["handoff"];
        if (d.message?.trim()) {
          const text = renderTemplate(d.message, vars());
          const r = await deliver(node, { type: "text", text }, text);
          if (r?.t === "retry") return r; // a failed courtesy message must not block the handoff
        }
        const ws = await db.prepare(`SELECT settings FROM workspaces WHERE id = ?`).bind(account.workspace_id).first<{ settings: string }>();
        const hours = Number(safeJson<{ human_takeover_hours?: number }>(ws?.settings, {}).human_takeover_hours ?? 0);
        await db
          .prepare(`UPDATE conversations SET mode = 'human', status = 'open', human_until = ? WHERE id = ?`)
          .bind(hours > 0 ? now() + hours * 3_600_000 : null, conversation.id)
          .run();
        if (!run.is_test)
          await notify(db, {
            workspaceId: account.workspace_id,
            accountId: account.id,
            kind: "handoff",
            severity: "info",
            title: `Konverzace čeká na člověka: ${contact.username ? "@" + contact.username : contact.name ?? "kontakt"}`,
            body: `Automatizace „${automation.name}“ předala konverzaci do Inboxu.`,
            dedupeKey: `handoff:${conversation.id}`,
          });
        return { t: "end" };
      }
      case "start_automation": {
        const d = node.data as NodeDataMap["start_automation"];
        if (run.depth + 1 > LIMITS.maxDepth) return { t: "fail", error: `Překročena max. hloubka vnoření automatizací (${LIMITS.maxDepth}).` };
        const target = await db
          .prepare(`SELECT * FROM automations WHERE id = ? AND account_id = ?`)
          .bind(d.automation_id, account.id)
          .first<AutomationRow>();
        if (!target || (target.status !== "active" && !run.is_test)) {
          logStep(node, "error", "Cílová automatizace neexistuje nebo není aktivní.");
          return { t: "end" };
        }
        // The child starts after this run is persisted as completed.
        pending.child = target;
        return { t: "end" };
      }
      case "end":
        return { t: "end" };
      default:
        return { t: "fail", error: `Neznámý typ bloku ${(node as FlowNode).type}.` };
    }
  };

  let nodeId = run.current_node;

  try {
    while (nodeId) {
      const node = nodes.get(nodeId);
      if (!node) return finish("failed", { error: "Blok scénáře už neexistuje (scénář byl upraven)." });
      if (run.steps_executed >= LIMITS.maxStepsPerRun)
        return finish("failed", { current_node: nodeId, error: `Překročen limit ${LIMITS.maxStepsPerRun} kroků – možná smyčka.` });

      const res = await exec(node);
      switch (res.t) {
        case "next": {
          logStep(node, "ok", res.handle !== "out" ? `výstup: ${res.handle}` : undefined);
          run.steps_executed++;
          nodeId = nextOf(node.id, res.handle);
          input.text = undefined; // input is consumed by the first node only
          input.timeout = false;
          continue;
        }
        case "wait": {
          logStep(node, "ok", `čekání do ${new Date(res.until).toISOString()}`);
          run.steps_executed++;
          const next = nextOf(node.id, "out");
          if (!next) return finish("completed", { current_node: null });
          return finish("waiting", { current_node: next, resume_at: res.until });
        }
        case "input":
          logStep(node, "ok", "čeká na odpověď uživatele");
          run.steps_executed++;
          return finish("waiting_input", { current_node: node.id, resume_at: res.until });
        case "end":
          logStep(node, "ok");
          run.steps_executed++;
          await finish("completed", { current_node: null });
          if (pending.child) {
            await startRun(ctx, {
              automation: pending.child,
              contact,
              conversation,
              context: { ...context, input: undefined, useDraft: false },
              depth: run.depth + 1,
            });
          }
          return;
        case "retry": {
          const attempts = run.attempts + 1;
          if (attempts > RETRY_BACKOFF_MS.length) {
            logStep(node, "error", res.error);
            return finish("failed", { current_node: node.id, error: `${res.error} (po ${RETRY_BACKOFF_MS.length} opakováních)` });
          }
          logStep(node, "error", `opakování ${attempts}: ${res.error}`);
          return finish("retrying", { current_node: node.id, resume_at: now() + RETRY_BACKOFF_MS[attempts - 1], attempts });
        }
        case "fail":
          logStep(node, "error", res.error);
          return finish("failed", { current_node: node.id, error: res.error });
      }
    }
    return finish("completed", { current_node: null });
  } catch (e) {
    // Unexpected error (e.g. D1 hiccup): schedule a retry instead of losing the run.
    const attempts = run.attempts + 1;
    const msg = (e as Error)?.message ?? String(e);
    if (attempts > RETRY_BACKOFF_MS.length) return finish("failed", { current_node: nodeId, error: msg });
    return finish("retrying", { current_node: nodeId, resume_at: now() + RETRY_BACKOFF_MS[attempts - 1], attempts, error: msg });
  }
}

/** Stores a custom field value after type coercion. Returns false when the value doesn't fit. */
export async function setField(
  db: D1Database,
  accountId: string,
  contactId: string,
  fieldId: string,
  raw: string,
  snap?: { fields: Map<string, string | null>; fieldKeys: Record<string, string | null> },
): Promise<boolean> {
  const field = await db
    .prepare(`SELECT id, key, type, options FROM custom_fields WHERE id = ? AND account_id = ?`)
    .bind(fieldId, accountId)
    .first<{ id: string; key: string; type: string; options: string }>();
  if (!field) return false;
  const value = coerceFieldValue(field.type, raw, safeJson<string[]>(field.options, []));
  if (value === null) return false;
  await db
    .prepare(
      `INSERT INTO contact_field_values (contact_id, field_id, value, updated_at) VALUES (?,?,?,?)
       ON CONFLICT (contact_id, field_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(contactId, fieldId, value, now())
    .run();
  if (snap) {
    snap.fields.set(fieldId, value);
    snap.fieldKeys[field.key] = value;
  }
  return true;
}
