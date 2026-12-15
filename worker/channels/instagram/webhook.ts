/**
 * Instagram webhook: signature verification and payload normalization into InboundEvents.
 * Payload formats: https://developers.facebook.com/docs/instagram-platform/webhooks/examples/
 */
import { hmacSha256Hex, timingSafeEqual } from "../../lib/crypto";
import type { Env } from "../../env";
import type { InboundEvent } from "../types";

/**
 * Validates `X-Hub-Signature-256` against the raw body. Meta's docs are ambiguous on whether
 * Instagram-Login webhooks are signed with the Meta App Secret or the Instagram App Secret,
 * so every configured secret is tried (constant-time compare).
 */
export async function verifySignature(env: Env, rawBody: string, header: string | null): Promise<boolean> {
  if (!header || !header.startsWith("sha256=")) return false;
  const sig = header.slice(7).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;
  const secrets = [env.IG_APP_SECRET, env.META_APP_SECRET].filter((s): s is string => !!s);
  for (const secret of secrets) {
    if (timingSafeEqual(await hmacSha256Hex(secret, rawBody), sig)) return true;
  }
  return false;
}

interface IgMessaging {
  sender?: { id?: string };
  recipient?: { id?: string };
  timestamp?: number;
  message?: {
    mid?: string;
    text?: string;
    is_echo?: boolean;
    is_deleted?: boolean;
    is_unsupported?: boolean;
    quick_reply?: { payload?: string };
    reply_to?: { mid?: string; story?: { id?: string; url?: string } };
    attachments?: { type?: string; payload?: { url?: string } }[];
  };
  postback?: { mid?: string; title?: string; payload?: string };
  read?: { mid?: string };
}

interface IgChange {
  field?: string;
  value?: Record<string, unknown>;
}

interface IgPayload {
  object?: string;
  entry?: { id?: string; time?: number; messaging?: IgMessaging[]; changes?: IgChange[] }[];
}

function fromMessaging(accountId: string, m: IgMessaging): InboundEvent | null {
  const ts = typeof m.timestamp === "number" ? m.timestamp : Date.now();
  const sender = m.sender?.id;
  const recipient = m.recipient?.id;
  if (!sender || !recipient) return null;

  if (m.message) {
    const msg = m.message;
    if (msg.is_deleted || !msg.mid) return null;
    if (msg.is_echo) {
      // Message sent by the business account (by FlowDesk or manually from the Instagram app).
      return {
        kind: "echo",
        channel: "instagram",
        accountExternalId: accountId,
        contactExternalId: recipient,
        timestamp: ts,
        dedupeKey: `ig:echo:${msg.mid}`,
        messageId: msg.mid,
        text: msg.text,
      };
    }
    const attachments = (msg.attachments ?? []).map((a) => ({ type: a.type ?? "unknown", url: a.payload?.url }));
    const isMention = attachments.some((a) => a.type === "story_mention");
    return {
      kind: isMention ? "story_mention" : "message",
      channel: "instagram",
      accountExternalId: accountId,
      contactExternalId: sender,
      timestamp: ts,
      dedupeKey: `ig:msg:${msg.mid}`,
      messageId: msg.mid,
      text: msg.text,
      quickReplyPayload: msg.quick_reply?.payload,
      storyReply: msg.reply_to?.story ? { id: msg.reply_to.story.id, url: msg.reply_to.story.url } : undefined,
      attachments: attachments.length ? attachments : undefined,
      unsupported: msg.is_unsupported || undefined,
    };
  }
  if (m.postback) {
    const mid = m.postback.mid ?? `${sender}:${ts}`;
    return {
      kind: "postback",
      channel: "instagram",
      accountExternalId: accountId,
      contactExternalId: sender,
      timestamp: ts,
      dedupeKey: `ig:pb:${mid}`,
      messageId: m.postback.mid,
      postbackPayload: m.postback.payload,
      postbackTitle: m.postback.title,
      text: m.postback.title,
    };
  }
  if (m.read?.mid) {
    return {
      kind: "read",
      channel: "instagram",
      accountExternalId: accountId,
      contactExternalId: sender,
      timestamp: ts,
      dedupeKey: `ig:read:${m.read.mid}`,
      messageId: m.read.mid,
    };
  }
  return null; // reactions and other fields are not used by FlowDesk
}

function fromComment(accountId: string, v: Record<string, unknown>, time: number): InboundEvent | null {
  const from = v.from as { id?: string; username?: string } | undefined;
  const media = v.media as { id?: string; media_product_type?: string } | undefined;
  const id = v.id as string | undefined;
  if (!id || !from?.id) return null;
  // Ignore the account's own comments (e.g. our public replies) – prevents reply loops.
  if (from.id === accountId) return null;
  return {
    kind: "comment",
    channel: "instagram",
    accountExternalId: accountId,
    contactExternalId: from.id,
    username: from.username,
    timestamp: time,
    dedupeKey: `ig:comment:${id}`,
    text: v.text as string | undefined,
    comment: {
      id,
      mediaId: media?.id,
      mediaType: media?.media_product_type,
      text: v.text as string | undefined,
      parentId: v.parent_id as string | undefined,
    },
  };
}

/** Converts a raw webhook body into normalized events. Unknown parts are skipped, never thrown. */
export function parseWebhook(body: unknown): InboundEvent[] {
  const p = body as IgPayload;
  if (!p || p.object !== "instagram" || !Array.isArray(p.entry)) return [];
  const out: InboundEvent[] = [];
  for (const entry of p.entry) {
    const accountId = entry.id ? String(entry.id) : "";
    if (!accountId) continue;
    const time = typeof entry.time === "number" ? (entry.time < 1e12 ? entry.time * 1000 : entry.time) : Date.now();
    for (const m of entry.messaging ?? []) {
      const ev = fromMessaging(accountId, m);
      if (ev) out.push(ev);
    }
    for (const ch of entry.changes ?? []) {
      if (!ch.value) continue;
      if (ch.field === "comments") {
        const ev = fromComment(accountId, ch.value, time);
        if (ev) out.push(ev);
      } else if (ch.field === "messages") {
        // App Dashboard "Test" button delivers messaging events inside `changes`.
        const ev = fromMessaging(accountId, ch.value as IgMessaging);
        if (ev) out.push(ev);
      }
    }
  }
  return out;
}
