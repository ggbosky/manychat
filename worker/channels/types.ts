/**
 * Channel abstraction. The automation engine only talks to `ChannelAdapter` and consumes
 * `InboundEvent`s, so adding Messenger / WhatsApp / Telegram later means writing a new adapter +
 * webhook parser – the engine stays untouched. Only Instagram (+ sandbox for testing) exist in v1.
 */

export type ChannelKind = "instagram" | "sandbox";

export type InboundKind = "message" | "postback" | "comment" | "story_mention" | "read" | "echo";

export interface InboundEvent {
  kind: InboundKind;
  channel: ChannelKind;
  /** Business account id on the platform (IG professional account id). */
  accountExternalId: string;
  /** End user id (IGSID). */
  contactExternalId: string;
  timestamp: number;
  /** Idempotency key – identical deliveries produce the same key. */
  dedupeKey: string;
  messageId?: string;
  text?: string;
  quickReplyPayload?: string;
  postbackPayload?: string;
  postbackTitle?: string;
  storyReply?: { id?: string; url?: string };
  attachments?: { type: string; url?: string }[];
  unsupported?: boolean;
  comment?: { id: string; mediaId?: string; mediaType?: string; text?: string; parentId?: string };
  username?: string;
  /** Simulator events: never sent to Meta, excluded from statistics. */
  test?: boolean;
}

export type OutboundMessage =
  | { type: "text"; text: string; quickReplies?: { title: string; payload: string }[] }
  | { type: "media"; mediaType: "image" | "video" | "audio"; url: string }
  | { type: "link"; title: string; subtitle?: string; body?: string; url: string; buttonTitle: string; imageUrl?: string };

export type SendTarget = { kind: "user"; id: string } | { kind: "comment"; commentId: string };

export type SendResult =
  | { ok: true; messageId?: string; simulated?: boolean }
  | {
      ok: false;
      error: string;
      retryable: boolean;
      /** Access token is invalid/expired – account needs reconnecting. */
      tokenInvalid?: boolean;
      /** Messaging window closed / user unreachable – do not retry. */
      outsideWindow?: boolean;
      code?: number;
    };

export interface ContactProfile {
  name?: string;
  username?: string;
  avatarUrl?: string;
}

export interface MediaItem {
  id: string;
  caption?: string;
  media_type?: string;
  media_product_type?: string;
  thumbnail_url?: string;
  media_url?: string;
  permalink?: string;
  timestamp?: string;
}

export interface ChannelAdapter {
  readonly kind: ChannelKind;
  send(target: SendTarget, message: OutboundMessage, opts?: { humanAgentTag?: boolean }): Promise<SendResult>;
  replyToComment(commentId: string, text: string): Promise<SendResult>;
  fetchProfile(contactExternalId: string): Promise<ContactProfile | null>;
  listMedia(): Promise<MediaItem[]>;
  /** Whether the contact follows the business account; null = unknown. */
  isFollowing(contactExternalId: string): Promise<boolean | null>;
}
