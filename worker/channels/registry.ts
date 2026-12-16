import type { Env } from "../env";
import { safeJson } from "../lib/util";
import { decryptSecret } from "../lib/crypto";
import type { AccountRow } from "../lib/types";
import { InstagramAdapter } from "./instagram/adapter";
import { SandboxAdapter } from "./sandbox";
import type { ChannelAdapter } from "./types";

export class ChannelUnavailableError extends Error {}

/**
 * Picks the transport for an account. Test traffic (simulator contacts) and sandbox accounts
 * always use the SandboxAdapter, so a test can never message a real Instagram user.
 */
export async function getAdapter(env: Env, account: AccountRow, isTest: boolean): Promise<ChannelAdapter> {
  if (isTest || account.channel === "sandbox") return new SandboxAdapter();
  if (account.channel === "instagram") {
    if (!account.access_token_enc) throw new ChannelUnavailableError("Účet nemá platný přístupový token – připojte ho znovu.");
    if (!env.ENCRYPTION_KEY) throw new ChannelUnavailableError("Chybí ENCRYPTION_KEY – token nelze dešifrovat.");
    const token = await decryptSecret(account.access_token_enc, env.ENCRYPTION_KEY);
    return new InstagramAdapter(env, token, account.external_id, !!safeJson<{ fb_page_id?: string }>(account.settings, {}).fb_page_id);
  }
  throw new ChannelUnavailableError(`Kanál ${account.channel} není podporován.`);
}
