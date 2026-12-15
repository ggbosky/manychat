import { Hono } from "hono";
import { parseWebhook, verifySignature } from "../channels/instagram/webhook";
import { ingestEvents, processEvent } from "../engine/processor";
import type { AppEnv } from "../env";
import { timingSafeEqual } from "../lib/crypto";
import { writeLog } from "../lib/log";

export const webhookRoutes = new Hono<AppEnv>();

/** Meta verification handshake (hub.challenge). */
webhookRoutes.get("/instagram", (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token") ?? "";
  const challenge = c.req.query("hub.challenge") ?? "";
  const expected = c.env.WEBHOOK_VERIFY_TOKEN;
  if (mode === "subscribe" && expected && timingSafeEqual(token, expected)) return c.text(challenge);
  return c.text("Forbidden", 403);
});

/**
 * Receives events. Order of operations matters for reliability:
 * 1) verify signature on the raw body, 2) persist (deduplicated), 3) ACK 200 fast,
 * 4) process in the background (waitUntil); the cron job re-processes anything left over.
 */
webhookRoutes.post("/instagram", async (c) => {
  const raw = await c.req.text();
  if (raw.length > 1_000_000) return c.text("Payload too large", 413);
  if (!(await verifySignature(c.env, raw, c.req.header("x-hub-signature-256") ?? null))) {
    await writeLog(c.env.DB, { level: "warn", type: "webhook", result: "rejected", message: "Webhook s neplatným podpisem byl odmítnut.", detail: { ip: c.req.header("cf-connecting-ip") } });
    return c.text("Invalid signature", 401);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return c.text("Bad JSON", 400);
  }
  const events = parseWebhook(payload);
  // DB failure → 500 so Meta redelivers; never ACK something we did not store.
  const fresh = await ingestEvents(c.env.DB, events);
  const immediate = fresh.filter((e) => !e.delayed);
  if (immediate.length) {
    c.executionCtx.waitUntil(
      (async () => {
        for (const e of immediate) await processEvent(c.env, e.id);
      })(),
    );
  }
  return c.text("EVENT_RECEIVED");
});
