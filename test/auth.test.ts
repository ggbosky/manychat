import { describe, expect, it } from "vitest";
import { call, json, seedInstagramAccount, signup } from "./helpers";

describe("authentication & authorization", () => {
  it("signs up, logs in and rejects a wrong password", async () => {
    const { email } = await signup();
    const ok = await call("POST", "/api/auth/login", { body: { email, password: "correct horse battery" } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/fd_session=.*HttpOnly/i);
    const bad = await call("POST", "/api/auth/login", { body: { email, password: "nope" } });
    expect(bad.status).toBe(401);
  });

  it("requires login for API", async () => {
    expect((await call("GET", "/api/accounts")).status).toBe(401);
  });

  it("rejects state-changing requests without the CSRF header", async () => {
    const { cookie } = await signup();
    const res = await call("POST", "/api/accounts/sandbox", { cookie, body: { name: "x" }, headers: { "x-flowdesk": "0" } });
    expect(res.status).toBe(403);
    const foreign = await call("POST", "/api/accounts/sandbox", { cookie, body: { name: "x" }, headers: { origin: "https://evil.example" } });
    expect(foreign.status).toBe(403);
  });

  it("ignores the demo session header outside the static demo build", async () => {
    const { cookie } = await signup();
    const token = cookie.replace(/^fd_session=/, "").split(";")[0];
    const res = await call("GET", "/api/auth/me", { headers: { "x-fd-demo-session": token } });
    expect(res.status).toBe(401);
    expect((await call("GET", "/api/auth/me", { cookie })).status).toBe(200);
  });

  it("validates input", async () => {
    const res = await call("POST", "/api/auth/signup", { body: { name: "", email: "bad", password: "short" } });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("isolates data between workspaces", async () => {
    const a = await signup();
    const b = await signup();
    const acc = await seedInstagramAccount(a.workspaceId);
    expect((await call("GET", `/api/a/${acc.id}/contacts`, { cookie: a.cookie })).status).toBe(200);
    expect((await call("GET", `/api/a/${acc.id}/contacts`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("GET", `/api/accounts/${acc.id}`, { cookie: b.cookie })).status).toBe(404);
    const list = await json(await call("GET", "/api/accounts", { cookie: b.cookie }));
    expect(list.accounts).toHaveLength(0);
  });

  it("never exposes access tokens", async () => {
    const a = await signup();
    await seedInstagramAccount(a.workspaceId);
    const text = await (await call("GET", "/api/accounts", { cookie: a.cookie })).text();
    expect(text).not.toContain("access_token_enc");
    expect(text).not.toContain("IGTOKEN");
  });

  it("viewer role cannot modify automations", async () => {
    const owner = await signup();
    const acc = await seedInstagramAccount(owner.workspaceId);
    const viewerEmail = `v${Math.random().toString(36).slice(2)}@example.com`;
    const add = await call("POST", "/api/workspace/members", { cookie: owner.cookie, body: { email: viewerEmail, name: "Viewer", role: "viewer", password: "viewer password 1" } });
    expect(add.status).toBe(200);
    const login = await call("POST", "/api/auth/login", { body: { email: viewerEmail, password: "viewer password 1" } });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    expect((await call("GET", `/api/a/${acc.id}/automations`, { cookie })).status).toBe(200);
    expect((await call("POST", `/api/a/${acc.id}/automations`, { cookie, body: { name: "x" } })).status).toBe(403);
    expect((await call("POST", `/api/a/${acc.id}/tags`, { cookie, body: { name: "x" } })).status).toBe(403);
  });
});
