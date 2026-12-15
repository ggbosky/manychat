import { afterEach, describe, expect, it, vi } from "vitest";
import { call, comment, createAutomation, dm, env, json, mockGraph, postWebhook, seedInstagramAccount, sends, signup, textFlow } from "./helpers";
import type { Flow } from "../shared/flow";
import { resumeDueRuns } from "../worker/jobs/cron";

afterEach(() => vi.restoreAllMocks());

async function setup() {
  const user = await signup();
  const acc = await seedInstagramAccount(user.workspaceId);
  return { ...user, acc };
}

describe("webhook endpoint", () => {
  it("answers the Meta verification challenge only with the right token", async () => {
    const ok = await call("GET", "/webhooks/instagram?hub.mode=subscribe&hub.verify_token=test-verify-token&hub.challenge=12345");
    expect(await ok.text()).toBe("12345");
    const bad = await call("GET", "/webhooks/instagram?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345");
    expect(bad.status).toBe(403);
  });

  it("rejects invalid or missing signatures and accepts both configured secrets", async () => {
    const body = { object: "instagram", entry: [] };
    expect((await call("POST", "/webhooks/instagram", { raw: JSON.stringify(body) })).status).toBe(401);
    expect((await postWebhook(body, "wrong-secret")).status).toBe(401);
    expect((await postWebhook(body)).status).toBe(200);
    expect((await postWebhook(body, env.META_APP_SECRET!)).status).toBe(200);
  });
});

describe("DM → keyword → reply (core scenario)", () => {
  it("receives a DM, matches the keyword, sends the reply via the Graph API and stores everything", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    const automationId = await createAutomation(cookie, acc.id, textFlow("Ahoj {{first_name|}}! Tady je ceník: https://x.cz"), {
      type: "keyword",
      config: { keywords: ["ceník"], match: "word", case_sensitive: false },
    });

    const { body } = dm(acc.externalId, "user-1", "Dobrý den, pošlete CENÍK");
    const res = await postWebhook(body);
    expect(res.status).toBe(200);

    const out = sends(calls);
    expect(out).toHaveLength(1);
    expect(out[0].url).toBe(`https://graph.instagram.com/v25.0/${acc.externalId}/messages`);
    expect(out[0].auth).toBe("Bearer IGTOKEN");
    expect(out[0].body).toEqual({ recipient: { id: "user-1" }, message: { text: "Ahoj ! Tady je ceník: https://x.cz" } });

    const conv = await json(await call("GET", `/api/a/${acc.id}/conversations`, { cookie }));
    expect(conv.conversations).toHaveLength(1);
    const detail = await json(await call("GET", `/api/a/${acc.id}/conversations/${conv.conversations[0].id}`, { cookie }));
    expect(detail.messages.map((m: any) => [m.direction, m.status])).toEqual([
      ["in", "received"],
      ["out", "sent"],
    ]);
    const runs = await json(await call("GET", `/api/a/${acc.id}/automations/${automationId}/runs`, { cookie }));
    expect(runs.runs[0].status).toBe("completed");
    const stats = await json(await call("GET", `/api/a/${acc.id}/stats`, { cookie }));
    expect(stats.totals).toMatchObject({ msg_in: 1, msg_out: 1, contact_new: 1, run_started: 1, run_completed: 1 });
    expect(stats.successRate).toBe(1);
  });

  it("ignores duplicate webhook deliveries (no double reply)", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("Odpověď"), { type: "dm_any", config: { only_first_message: false } });
    const { body } = dm(acc.externalId, "user-dup", "ahoj");
    await postWebhook(body);
    await postWebhook(body);
    await postWebhook(body);
    expect(sends(calls)).toHaveLength(1);
    const n = await env.DB.prepare(`SELECT COUNT(*) AS c FROM messages WHERE account_id = ? AND direction = 'in'`).bind(acc.id).first<{ c: number }>();
    expect(n?.c).toBe(1);
  });

  it("does not react to echo messages (loop protection) and keeps manual phone replies in history", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("Odpověď"), { type: "dm_any", config: { only_first_message: false } });
    const echo = { object: "instagram", entry: [{ id: acc.externalId, time: Date.now(), messaging: [{ sender: { id: acc.externalId }, recipient: { id: "user-e" }, timestamp: Date.now(), message: { mid: "echo-1", text: "ruční", is_echo: true } }] }] };
    await postWebhook(echo);
    // Echoes are delayed; process them now.
    await env.DB.prepare(`UPDATE webhook_events SET next_attempt_at = 0`).run();
    const { processDueEvents } = await import("../worker/engine/processor");
    await processDueEvents(env);
    expect(sends(calls)).toHaveLength(0);
    const m = await env.DB.prepare(`SELECT source FROM messages WHERE account_id = ? AND external_id = 'echo-1'`).bind(acc.id).first<{ source: string }>();
    expect(m?.source).toBe("echo");
  });

  it("only_first_message fires once per contact", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("Vítej"), { type: "dm_any", config: { only_first_message: true } });
    await postWebhook(dm(acc.externalId, "user-w", "ahoj").body);
    await postWebhook(dm(acc.externalId, "user-w", "ještě jednou").body);
    expect(sends(calls)).toHaveLength(1);
  });

  it("keyword priority: a keyword wins over the default reply", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("Výchozí"), { type: "dm_any", config: { only_first_message: false } });
    await createAutomation(cookie, acc.id, textFlow("Info odpověď"), { type: "keyword", config: { keywords: ["info"], match: "exact", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-p", "INFO").body);
    expect(sends(calls).map((c) => c.body.message.text)).toEqual(["Info odpověď"]);
  });
});

describe("engine features", () => {
  it("IF/ELSE branches on tags and adds tags", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    const { id: tagId } = await json(await call("POST", `/api/a/${acc.id}/tags`, { cookie, body: { name: "VIP" } }));
    const flow: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "cond", type: "condition", position: { x: 0, y: 0 }, data: { match: "all", rules: [{ type: "has_tag", tag_id: tagId }] } },
        { id: "yes", type: "send_message", position: { x: 0, y: 0 }, data: { text: "Vítej zpět, VIP!" } },
        { id: "no", type: "send_message", position: { x: 0, y: 0 }, data: { text: "Ahoj nováčku" } },
        { id: "tag", type: "add_tag", position: { x: 0, y: 0 }, data: { tag_id: tagId } },
      ],
      edges: [
        { id: "1", source: "start", target: "cond" },
        { id: "2", source: "cond", sourceHandle: "true", target: "yes" },
        { id: "3", source: "cond", sourceHandle: "false", target: "no" },
        { id: "4", source: "no", target: "tag" },
      ],
    };
    await createAutomation(cookie, acc.id, flow, { type: "keyword", config: { keywords: ["ahoj"], match: "word", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-if", "ahoj").body);
    await postWebhook(dm(acc.externalId, "user-if", "ahoj znovu").body);
    expect(sends(calls).map((c) => c.body.message.text)).toEqual(["Ahoj nováčku", "Vítej zpět, VIP!"]);
  });

  it("wait block pauses the run and the cron resumes it", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    const flow: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "a", type: "send_message", position: { x: 0, y: 0 }, data: { text: "první" } },
        { id: "w", type: "wait", position: { x: 0, y: 0 }, data: { amount: 5, unit: "minutes" } },
        { id: "b", type: "send_message", position: { x: 0, y: 0 }, data: { text: "druhá" } },
      ],
      edges: [
        { id: "1", source: "start", target: "a" },
        { id: "2", source: "a", target: "w" },
        { id: "3", source: "w", target: "b" },
      ],
    };
    const automationId = await createAutomation(cookie, acc.id, flow, { type: "keyword", config: { keywords: ["start"], match: "exact", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-wait", "start").body);
    expect(sends(calls)).toHaveLength(1);
    const run = await env.DB.prepare(`SELECT * FROM automation_runs WHERE automation_id = ?`).bind(automationId).first<any>();
    expect(run.status).toBe("waiting");
    expect(run.resume_at).toBeGreaterThan(Date.now() + 4 * 60_000);
    await env.DB.prepare(`UPDATE automation_runs SET resume_at = ? WHERE id = ?`).bind(Date.now() - 1000, run.id).run();
    await resumeDueRuns(env);
    expect(sends(calls).map((c) => c.body.message.text)).toEqual(["první", "druhá"]);
    const after = await env.DB.prepare(`SELECT status FROM automation_runs WHERE id = ?`).bind(run.id).first<any>();
    expect(after.status).toBe("completed");
  });

  it("collect_input validates the answer, stores it in a field and continues", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    const { id: fieldId } = await json(await call("POST", `/api/a/${acc.id}/fields`, { cookie, body: { name: "E-mail", key: "email", type: "text" } }));
    const flow: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "q", type: "collect_input", position: { x: 0, y: 0 }, data: { question: "Váš e-mail?", field_id: fieldId, validation: "email", retry_text: "Neplatný e-mail", max_retries: 1 } },
        { id: "ok", type: "send_message", position: { x: 0, y: 0 }, data: { text: "Díky, uloženo {{field.email}}" } },
      ],
      edges: [
        { id: "1", source: "start", target: "q" },
        { id: "2", source: "q", target: "ok" },
      ],
    };
    await createAutomation(cookie, acc.id, flow, { type: "keyword", config: { keywords: ["poptávka"], match: "word", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-in", "poptávka").body);
    await postWebhook(dm(acc.externalId, "user-in", "to nevím").body);
    await postWebhook(dm(acc.externalId, "user-in", "Jan@Firma.cz").body);
    expect(sends(calls).map((c) => c.body.message.text)).toEqual(["Váš e-mail?", "Neplatný e-mail", "Díky, uloženo jan@firma.cz"]);
  });

  it("quick replies continue the flow at the chosen branch", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    const flow: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "menu", type: "send_message", position: { x: 0, y: 0 }, data: { text: "Vyber", quick_replies: [{ title: "A" }, { title: "B" }] } },
        { id: "a", type: "send_message", position: { x: 0, y: 0 }, data: { text: "Zvolil jsi A" } },
        { id: "b", type: "send_message", position: { x: 0, y: 0 }, data: { text: "Zvolil jsi B" } },
      ],
      edges: [
        { id: "1", source: "start", target: "menu" },
        { id: "2", source: "menu", sourceHandle: "qr0", target: "a" },
        { id: "3", source: "menu", sourceHandle: "qr1", target: "b" },
      ],
    };
    await createAutomation(cookie, acc.id, flow, { type: "keyword", config: { keywords: ["menu"], match: "exact", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-qr", "menu").body);
    const qr = sends(calls)[0].body.message.quick_replies;
    expect(qr.map((q: any) => q.title)).toEqual(["A", "B"]);
    await postWebhook(dm(acc.externalId, "user-qr", "B", { quick_reply: { payload: qr[1].payload } }).body);
    expect(sends(calls).map((c) => c.body.message.text)).toEqual(["Vyber", "Zvolil jsi B"]);
  });

  it("comment trigger sends a public reply and a private reply to the comment", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("Posílám info do DM"), {
      type: "comment",
      config: { keywords: ["info"], match: "word", case_sensitive: false, media_ids: [], public_replies: ["Mrkni do zpráv!"], private_reply: true },
    });
    const c = comment(acc.externalId, "user-c", "INFO prosím");
    await postWebhook(c.body);
    const reply = calls.find((x) => x.url.includes(`/${c.id}/replies`));
    expect(reply?.url).toContain("message=Mrkni+do+zpr%C3%A1v%21");
    const pr = sends(calls)[0];
    expect(pr.body.recipient).toEqual({ comment_id: c.id });
    const list = await json(await call("GET", `/api/a/${acc.id}/comments`, { cookie }));
    expect(list.comments[0]).toMatchObject({ public_reply_status: "sent", private_reply_status: "sent" });
    // Our own comment (the public reply) coming back via webhook must not trigger anything.
    await postWebhook(comment(acc.externalId, acc.externalId, "Mrkni do zpráv! info").body);
    expect(sends(calls)).toHaveLength(1);
  });

  it("blocks messages outside the 24h window instead of violating Meta policy", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    const flow: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "w", type: "wait", position: { x: 0, y: 0 }, data: { amount: 1, unit: "hours" } },
        { id: "m", type: "send_message", position: { x: 0, y: 0 }, data: { text: "pozdě" } },
      ],
      edges: [
        { id: "1", source: "start", target: "w" },
        { id: "2", source: "w", target: "m" },
      ],
    };
    const automationId = await createAutomation(cookie, acc.id, flow, { type: "keyword", config: { keywords: ["x"], match: "exact", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-late", "x").body);
    await env.DB.prepare(`UPDATE conversations SET last_inbound_at = ? WHERE account_id = ?`).bind(Date.now() - 25 * 3600_000, acc.id).run();
    await env.DB.prepare(`UPDATE automation_runs SET resume_at = 0 WHERE automation_id = ?`).bind(automationId).run();
    await resumeDueRuns(env);
    expect(sends(calls)).toHaveLength(0);
    const run = await env.DB.prepare(`SELECT status, error FROM automation_runs WHERE automation_id = ?`).bind(automationId).first<any>();
    expect(run.status).toBe("failed");
    expect(run.error).toContain("24 hodin");
  });

  it("retries transient API errors and marks the account on invalid tokens", async () => {
    const { cookie, acc } = await setup();
    let fail: "500" | "190" | null = "500";
    const calls = mockGraph((c) => {
      if (!c.url.includes("/messages")) return undefined;
      if (fail === "500") return { status: 500, body: { error: { message: "Temporary", code: 2 } } };
      if (fail === "190") return { status: 400, body: { error: { message: "Invalid OAuth access token", code: 190 } } };
      return undefined;
    });
    const automationId = await createAutomation(cookie, acc.id, textFlow("zkouška"), { type: "keyword", config: { keywords: ["retry"], match: "exact", case_sensitive: false } });
    await postWebhook(dm(acc.externalId, "user-r", "retry").body);
    let run = await env.DB.prepare(`SELECT * FROM automation_runs WHERE automation_id = ?`).bind(automationId).first<any>();
    expect(run.status).toBe("retrying");
    fail = null;
    await env.DB.prepare(`UPDATE automation_runs SET resume_at = 0 WHERE id = ?`).bind(run.id).run();
    await resumeDueRuns(env);
    run = await env.DB.prepare(`SELECT * FROM automation_runs WHERE id = ?`).bind(run.id).first<any>();
    expect(run.status).toBe("completed");
    const msgs = await env.DB.prepare(`SELECT status FROM messages WHERE run_id = ?`).bind(run.id).all<any>();
    expect(msgs.results.map((m) => m.status)).toEqual(["sent"]); // retry reused the same message row
    expect(sends(calls)).toHaveLength(2);

    fail = "190";
    await postWebhook(dm(acc.externalId, "user-r2", "retry").body);
    const a = await env.DB.prepare(`SELECT status FROM channel_accounts WHERE id = ?`).bind(acc.id).first<any>();
    expect(a.status).toBe("token_expired");
    const n = await json(await call("GET", "/api/notifications", { cookie }));
    expect(n.notifications.some((x: any) => x.kind === "token_invalid")).toBe(true);
  });

  it("human takeover pauses automations and manual replies use the official API", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("bot"), { type: "dm_any", config: { only_first_message: false } });
    await postWebhook(dm(acc.externalId, "user-h", "ahoj").body);
    const conv = (await json(await call("GET", `/api/a/${acc.id}/conversations`, { cookie }))).conversations[0];
    expect((await call("POST", `/api/a/${acc.id}/conversations/${conv.id}/takeover`, { cookie })).status).toBe(200);
    await postWebhook(dm(acc.externalId, "user-h", "jste tam?").body);
    expect(sends(calls)).toHaveLength(1); // bot did not answer the 2nd message
    const r = await call("POST", `/api/a/${acc.id}/conversations/${conv.id}/messages`, { cookie, body: { text: "Ano, tady člověk." } });
    expect(r.status).toBe(200);
    expect(sends(calls).at(-1)!.body).toEqual({ recipient: { id: "user-h" }, message: { text: "Ano, tady člověk." } });
    await call("POST", `/api/a/${acc.id}/conversations/${conv.id}/release`, { cookie });
    await postWebhook(dm(acc.externalId, "user-h", "díky").body);
    expect(sends(calls)).toHaveLength(3);
  });

  it("per-account isolation: events for an unknown account are ignored", async () => {
    mockGraph();
    const res = await postWebhook(dm("999999999", "user-x", "ahoj").body);
    expect(res.status).toBe(200);
    const ev = await env.DB.prepare(`SELECT status FROM webhook_events WHERE account_external_id = '999999999'`).first<any>();
    expect(ev.status).toBe("ignored");
  });
});

describe("simulator", () => {
  it("runs the engine without sending anything to Meta and excludes stats", async () => {
    const { cookie, acc } = await setup();
    const calls = mockGraph();
    await createAutomation(cookie, acc.id, textFlow("Simulovaná odpověď"), { type: "keyword", config: { keywords: ["test"], match: "exact", case_sensitive: false } });
    const r = await json(await call("POST", `/api/a/${acc.id}/simulate`, { cookie, body: { type: "dm", username: "tester", text: "test" } }));
    expect(r.messages.map((m: any) => [m.direction, m.status])).toEqual([
      ["in", "received"],
      ["out", "simulated"],
    ]);
    expect(sends(calls)).toHaveLength(0);
    const stats = await json(await call("GET", `/api/a/${acc.id}/stats`, { cookie }));
    expect(stats.totals.msg_in).toBe(0);
    const contacts = await json(await call("GET", `/api/a/${acc.id}/contacts`, { cookie }));
    expect(contacts.total).toBe(0);
  });

  it("installs a template and activation is blocked until it validates", async () => {
    const { cookie, acc } = await setup();
    const { id } = await json(await call("POST", `/api/a/${acc.id}/templates/lead/install`, { cookie }));
    const detail = await json(await call("GET", `/api/a/${acc.id}/automations/${id}`, { cookie }));
    expect(detail.issues.filter((i: any) => i.severity === "error")).toHaveLength(0);
    expect(detail.triggers).toHaveLength(1);
    expect((await call("POST", `/api/a/${acc.id}/automations/${id}/activate`, { cookie })).status).toBe(200);
    const bad = await call("POST", `/api/a/${acc.id}/automations/${id}/publish`, { cookie, body: { flow: { nodes: [], edges: [] } } });
    expect(bad.status).toBe(400);
  });
});
