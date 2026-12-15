import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env as rawEnv } from "cloudflare:workers";
import { vi } from "vitest";
import type { Flow } from "../shared/flow";
import { app } from "../worker/index";
import type { Env } from "../worker/env";
import { encryptSecret, hmacSha256Hex, newId } from "../worker/lib/crypto";

export const env = rawEnv as unknown as Env;
export const IG_ACCOUNT = () => `1784${Math.floor(Math.random() * 1e12)}`;

/** Calls the worker app and waits for all waitUntil() work (webhook background processing). */
export async function call(
  method: string,
  path: string,
  opts: { body?: unknown; raw?: string; cookie?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (method !== "GET" && path.startsWith("/api") && !("x-flowdesk" in headers)) headers["x-flowdesk"] = "1";
  let body: string | undefined = opts.raw;
  if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["content-type"] = "application/json";
  }
  const ctx = createExecutionContext();
  const res = await app.fetch(new Request(`https://flowdesk.test${path}`, { method, headers, body }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}

export async function json<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Registers a user and returns its session cookie + workspace id. */
export async function signup(email = `u${Math.random().toString(36).slice(2)}@example.com`) {
  await env.DB.prepare(`DELETE FROM rate_limits`).run();
  const prevAllow = env.ALLOW_SIGNUP;
  env.ALLOW_SIGNUP = "true";
  const res = await call("POST", "/api/auth/signup", { body: { name: "Tester", email, password: "correct horse battery" } });
  env.ALLOW_SIGNUP = prevAllow;
  if (res.status !== 200) throw new Error(`signup failed ${res.status} ${await res.text()}`);
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const me = await json(await call("GET", "/api/auth/me", { cookie }));
  return { cookie, workspaceId: me.workspaceId as string, email };
}

export async function seedInstagramAccount(workspaceId: string, externalId = IG_ACCOUNT()) {
  const id = newId("acc");
  const t = Date.now();
  await env.DB.prepare(
    `INSERT INTO channel_accounts (id, workspace_id, channel, external_id, username, status, access_token_enc, token_expires_at, created_at, updated_at)
     VALUES (?,?, 'instagram', ?, 'mybrand', 'active', ?, ?, ?, ?)`,
  )
    .bind(id, workspaceId, externalId, await encryptSecret("IGTOKEN", env.ENCRYPTION_KEY!), t + 50 * 86400_000, t, t)
    .run();
  return { id, externalId };
}

export async function createAutomation(cookie: string, aid: string, flow: Flow, trigger?: { type: string; config: unknown; priority?: number }) {
  const { id } = await json(await call("POST", `/api/a/${aid}/automations`, { cookie, body: { name: "Test", flow } }));
  const pub = await call("POST", `/api/a/${aid}/automations/${id}/publish`, { cookie, body: { flow } });
  if (pub.status !== 200) throw new Error(`publish failed: ${await pub.text()}`);
  if (trigger) {
    const t = await call("POST", `/api/a/${aid}/triggers`, { cookie, body: { automation_id: id, ...trigger } });
    if (t.status !== 200) throw new Error(`trigger failed: ${await t.text()}`);
  }
  const act = await call("POST", `/api/a/${aid}/automations/${id}/activate`, { cookie });
  if (act.status !== 200) throw new Error(`activate failed: ${await act.text()}`);
  return id as string;
}

export async function signed(body: unknown, secret = env.IG_APP_SECRET!) {
  const raw = JSON.stringify(body);
  return { raw, headers: { "x-hub-signature-256": `sha256=${await hmacSha256Hex(secret, raw)}`, "content-type": "application/json" } };
}

export async function postWebhook(body: unknown, secret?: string) {
  const s = await signed(body, secret);
  return call("POST", "/webhooks/instagram", { raw: s.raw, headers: s.headers });
}

let midCounter = 0;
export function dm(account: string, sender: string, text: string, extra: Record<string, unknown> = {}) {
  const mid = `mid.${Date.now()}.${++midCounter}`;
  return {
    mid,
    body: {
      object: "instagram",
      entry: [{ id: account, time: Date.now(), messaging: [{ sender: { id: sender }, recipient: { id: account }, timestamp: Date.now(), message: { mid, text, ...extra } }] }],
    },
  };
}

export function comment(account: string, from: string, text: string, mediaId = "media1") {
  const id = `c${Date.now()}${++midCounter}`;
  return {
    id,
    body: {
      object: "instagram",
      entry: [{ id: account, time: Math.floor(Date.now() / 1000), changes: [{ field: "comments", value: { from: { id: from, username: "commenter" }, media: { id: mediaId, media_product_type: "FEED" }, id, text } }] }],
    },
  };
}

export interface GraphCall {
  url: string;
  method: string;
  body: any;
  auth: string | null;
}

/**
 * Mocks outbound fetch to Meta. `responder` decides the response per call; default = success.
 * Returns the list of recorded calls.
 */
export function mockGraph(responder?: (call: GraphCall) => { status: number; body: unknown } | undefined) {
  const calls: GraphCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let body: any = init?.body;
    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        /* keep string */
      }
    }
    const headers = new Headers(init?.headers);
    const call: GraphCall = { url, method: init?.method ?? "GET", body, auth: headers.get("authorization") };
    calls.push(call);
    const r = responder?.(call);
    if (r) return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
    if (url.includes("/messages")) return Response.json({ recipient_id: "x", message_id: `m_out_${calls.length}` });
    if (url.includes("/replies")) return Response.json({ id: `reply_${calls.length}` });
    return Response.json({});
  });
  return calls;
}

export const sends = (calls: GraphCall[]) => calls.filter((c) => c.url.includes("/messages") && c.method === "POST");

export function textFlow(text: string): Flow {
  return {
    nodes: [
      { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
      { id: "m1", type: "send_message", position: { x: 0, y: 100 }, data: { text } },
    ],
    edges: [{ id: "e1", source: "start", sourceHandle: "out", target: "m1" }],
  };
}
