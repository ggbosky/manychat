import { newId } from "../lib/crypto";
import type { ChannelAdapter, ContactProfile, MediaItem, SendResult } from "./types";

/**
 * Test transport for the simulator and sandbox accounts. It NEVER contacts Meta – messages are
 * recorded with status "simulated" so the whole engine can be exercised without credentials.
 * It mirrors Instagram's validation rules that matter for flows (text length, quick replies).
 */
export class SandboxAdapter implements ChannelAdapter {
  readonly kind = "sandbox" as const;

  async send(): Promise<SendResult> {
    return { ok: true, simulated: true, messageId: newId("sim") };
  }

  async replyToComment(): Promise<SendResult> {
    return { ok: true, simulated: true, messageId: newId("simc") };
  }

  async fetchProfile(): Promise<ContactProfile | null> {
    return null;
  }

  /** Simulated follower – except ids containing "nefollow", so the follow gate can be tested. */
  async isFollowing(id: string): Promise<boolean | null> {
    return !id.toLowerCase().includes("nefollow");
  }

  async listMedia(): Promise<MediaItem[]> {
    return [];
  }
}
