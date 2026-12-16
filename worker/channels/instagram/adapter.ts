import type { Env } from "../../env";
import type { ChannelAdapter, ContactProfile, MediaItem, OutboundMessage, SendResult, SendTarget } from "../types";
import { fbMode, graph, GraphError } from "./api";

function toPayload(msg: OutboundMessage): Record<string, unknown> {
  switch (msg.type) {
    case "text":
      return {
        text: msg.text,
        ...(msg.quickReplies?.length
          ? { quick_replies: msg.quickReplies.map((q) => ({ content_type: "text", title: q.title, payload: q.payload })) }
          : {}),
      };
    case "media":
      return { attachment: { type: msg.mediaType, payload: { url: msg.url } } };
    case "link":
      if (msg.body)
        return { attachment: { type: "template", payload: { template_type: "button", text: msg.body, buttons: [{ type: "web_url", url: msg.url, title: msg.buttonTitle }] } } };
      return {
        attachment: {
          type: "template",
          payload: {
            template_type: "generic",
            elements: [
              {
                title: msg.title,
                ...(msg.subtitle ? { subtitle: msg.subtitle } : {}),
                ...(msg.imageUrl ? { image_url: msg.imageUrl } : {}),
                buttons: [{ type: "web_url", url: msg.url, title: msg.buttonTitle }],
              },
            ],
          },
        },
      };
  }
}

function fail(e: unknown): SendResult {
  if (e instanceof GraphError) {
    return {
      ok: false,
      error: e.message,
      code: e.code,
      retryable: e.retryable && !e.tokenInvalid && !e.outsideWindow,
      tokenInvalid: e.tokenInvalid,
      outsideWindow: e.outsideWindow,
    };
  }
  return { ok: false, error: (e as Error)?.message ?? String(e), retryable: true };
}

/** Real Instagram transport. Every call goes to the official Graph API. */
export class InstagramAdapter implements ChannelAdapter {
  readonly kind = "instagram" as const;
  constructor(
    private env: Env,
    private token: string,
    private igUserId: string,
    /** Token belongs to a Facebook Page (send via /me/messages); otherwise a user token acting on the IG account. */
    private viaPage = false,
  ) {}

  async send(target: SendTarget, message: OutboundMessage, opts?: { humanAgentTag?: boolean }): Promise<SendResult> {
    try {
      const body: Record<string, unknown> = {
        recipient: target.kind === "comment" ? { comment_id: target.commentId } : { id: target.id },
        message: toPayload(message),
      };
      if (opts?.humanAgentTag) {
        body.messaging_type = "MESSAGE_TAG";
        body.tag = "HUMAN_AGENT";
      }
      const res = await graph<{ message_id?: string; recipient_id?: string }>(this.env, fbMode(this.env) && this.viaPage ? "/me/messages" : `/${this.igUserId}/messages`, {
        method: "POST",
        token: this.token,
        json: body,
      });
      return { ok: true, messageId: res.message_id };
    } catch (e) {
      return fail(e);
    }
  }

  async replyToComment(commentId: string, text: string): Promise<SendResult> {
    try {
      const res = await graph<{ id?: string }>(this.env, `/${encodeURIComponent(commentId)}/replies`, {
        method: "POST",
        token: this.token,
        query: { message: text },
      });
      return { ok: true, messageId: res.id };
    } catch (e) {
      return fail(e);
    }
  }

  async fetchProfile(igsid: string): Promise<ContactProfile | null> {
    try {
      const p = await graph<{ name?: string; username?: string; profile_pic?: string }>(
        this.env,
        `/${encodeURIComponent(igsid)}`,
        { token: this.token, query: { fields: "name,username,profile_pic" } },
      );
      return { name: p.name, username: p.username, avatarUrl: p.profile_pic };
    } catch {
      return null; // Profile is optional (user may have restricted access)
    }
  }

  async isFollowing(igsid: string): Promise<boolean | null> {
    try {
      const p = await graph<{ is_user_follow_business?: boolean }>(this.env, `/${encodeURIComponent(igsid)}`, {
        token: this.token,
        query: { fields: "is_user_follow_business" },
      });
      return typeof p.is_user_follow_business === "boolean" ? p.is_user_follow_business : null;
    } catch {
      return null;
    }
  }

  async listMedia(): Promise<MediaItem[]> {
    const res = await graph<{ data: MediaItem[] }>(this.env, fbMode(this.env) ? `/${this.igUserId}/media` : "/me/media", {
      token: this.token,
      query: {
        fields: "id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp",
        limit: "30",
      },
    });
    return res.data ?? [];
  }
}
