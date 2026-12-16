import { describe, expect, it } from "vitest";
import { emptyFlow, hasErrors, validateFlow, type Flow } from "../shared/flow";
import { renderTemplate } from "../shared/template";
import { matchKeywords } from "../shared/triggers";
import { coerceFieldValue, evalCondition, pickWeighted, validateInput, type ContactSnapshot } from "../worker/engine/conditions";
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from "../worker/lib/crypto";
import { parseWebhook } from "../worker/channels/instagram/webhook";

describe("keyword matching", () => {
  const kw = (keywords: string[], match: any = "word", case_sensitive = false) => ({ keywords, match, case_sensitive });
  it("exact match ignores case and diacritics", () => {
    expect(matchKeywords("CENÍK", kw(["ceník"], "exact"))).toBe("ceník");
    expect(matchKeywords("cenik", kw(["ceník"], "exact"))).toBe("ceník");
    expect(matchKeywords("ceník!", kw(["ceník"], "exact"))).toBe("ceník");
    expect(matchKeywords("pošli ceník", kw(["ceník"], "exact"))).toBeNull();
  });
  it("word match finds whole words only", () => {
    expect(matchKeywords("Ahoj, pošli mi INFO prosím", kw(["info"]))).toBe("info");
    expect(matchKeywords("informace", kw(["info"]))).toBeNull();
    expect(matchKeywords("chci cenovou nabídku", kw(["cenovou nabídku"]))).toBe("cenovou nabídku");
  });
  it("contains / starts_with", () => {
    expect(matchKeywords("informace", kw(["info"], "contains"))).toBe("info");
    expect(matchKeywords("info prosím", kw(["info"], "starts_with"))).toBe("info");
    expect(matchKeywords("prosím info", kw(["info"], "starts_with"))).toBeNull();
  });
  it("case sensitive mode", () => {
    expect(matchKeywords("info", kw(["INFO"], "exact", true))).toBeNull();
    expect(matchKeywords("INFO", kw(["INFO"], "exact", true))).toBe("INFO");
  });
  it("multiple variants and empty list", () => {
    expect(matchKeywords("kolik to stojí, ceny?", kw(["ceník", "ceny"]))).toBe("ceny");
    expect(matchKeywords("cokoli", kw([]))).toBe(true);
    expect(matchKeywords(undefined, kw(["x"]))).toBeNull();
  });
  it("special regex characters are escaped", () => {
    expect(matchKeywords("a+b?", kw(["a+b?"], "contains"))).toBe("a+b?");
  });
});

describe("conditions", () => {
  const snap = (over: Partial<ContactSnapshot> = {}): ContactSnapshot => ({
    status: "lead",
    isNew: false,
    tagIds: new Set(["t1"]),
    fields: new Map([["f_age", "30"], ["f_email", "a@b.cz"], ["f_empty", ""]]),
    fieldTypes: new Map([["f_age", "number"], ["f_email", "text"], ["f_empty", "text"]]),
    lastMessage: "Chci objednat",
    ...over,
  });
  it("evaluates all/any rules", () => {
    expect(evalCondition({ match: "all", rules: [{ type: "has_tag", tag_id: "t1" }, { type: "message_contains", value: "objednat" }] }, snap())).toBe(true);
    expect(evalCondition({ match: "all", rules: [{ type: "has_tag", tag_id: "t1" }, { type: "has_tag", tag_id: "t2" }] }, snap())).toBe(false);
    expect(evalCondition({ match: "any", rules: [{ type: "has_tag", tag_id: "t2" }, { type: "contact_status", status: "lead" }] }, snap())).toBe(true);
    expect(evalCondition({ match: "all", rules: [] }, snap())).toBe(false);
  });
  it("field rules", () => {
    expect(evalCondition({ match: "all", rules: [{ type: "field_is_set", field_id: "f_email" }] }, snap())).toBe(true);
    expect(evalCondition({ match: "all", rules: [{ type: "field_is_set", field_id: "f_empty" }] }, snap())).toBe(false);
    expect(evalCondition({ match: "all", rules: [{ type: "field_compare", field_id: "f_age", op: "gt", value: "18" }] }, snap())).toBe(true);
    expect(evalCondition({ match: "all", rules: [{ type: "field_compare", field_id: "f_age", op: "lt", value: "18" }] }, snap())).toBe(false);
    expect(evalCondition({ match: "all", rules: [{ type: "not_has_tag", tag_id: "t9" }, { type: "is_new_contact" }] }, snap({ isNew: true }))).toBe(true);
  });
  it("weighted split", () => {
    expect(pickWeighted([50, 50], 0.1)).toBe(0);
    expect(pickWeighted([50, 50], 0.9)).toBe(1);
    expect(pickWeighted([10, 80, 10], 0.5)).toBe(1);
  });
  it("input validation and field coercion", () => {
    expect(validateInput("email", " Jan@Example.CZ ")).toBe("jan@example.cz");
    expect(validateInput("email", "neni email")).toBeNull();
    expect(validateInput("phone", "+420 777 123 456")).toBe("+420777123456");
    expect(validateInput("number", "12,5")).toBe("12.5");
    expect(coerceFieldValue("boolean", "ano")).toBe("true");
    expect(coerceFieldValue("select", "B", ["A", "B"])).toBe("B");
    expect(coerceFieldValue("select", "C", ["A", "B"])).toBeNull();
    expect(coerceFieldValue("date", "2026-12-24")).toBe("2026-12-24");
  });
});

describe("flow validation", () => {
  it("empty flow: start is not connected", () => {
    expect(hasErrors(validateFlow(emptyFlow()))).toBe(true);
  });
  it("detects missing text, bad link, cycles and unknown tags", () => {
    const f: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "a", type: "send_message", position: { x: 0, y: 0 }, data: { text: "" } },
        { id: "b", type: "add_tag", position: { x: 0, y: 0 }, data: { tag_id: "missing" } },
        { id: "c", type: "send_link", position: { x: 0, y: 0 }, data: { title: "x", url: "http://insecure", button_title: "Go" } },
      ],
      edges: [
        { id: "1", source: "start", target: "a" },
        { id: "2", source: "a", target: "b" },
        { id: "3", source: "b", target: "c" },
        { id: "4", source: "c", target: "a" },
      ],
    };
    const msgs = validateFlow(f, { tagIds: new Set() }).map((i) => i.message).join(" | ");
    expect(msgs).toContain("prázdná");
    expect(msgs).toContain("štítek");
    expect(msgs).toContain("https");
    expect(msgs).toContain("smyčku");
  });
  it("a loop through a wait block is allowed", () => {
    const f: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "a", type: "send_message", position: { x: 0, y: 0 }, data: { text: "hi" } },
        { id: "w", type: "wait", position: { x: 0, y: 0 }, data: { amount: 1, unit: "hours" } },
      ],
      edges: [
        { id: "1", source: "start", target: "a" },
        { id: "2", source: "a", target: "w" },
        { id: "3", source: "w", target: "a" },
      ],
    };
    expect(hasErrors(validateFlow(f))).toBe(false);
  });
  it("one edge per output handle", () => {
    const f: Flow = {
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} },
        { id: "a", type: "end", position: { x: 0, y: 0 }, data: {} },
        { id: "b", type: "end", position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [
        { id: "1", source: "start", target: "a" },
        { id: "2", source: "start", target: "b" },
      ],
    };
    expect(hasErrors(validateFlow(f))).toBe(true);
  });
});

describe("templates", () => {
  it("renders variables with fallbacks", () => {
    expect(renderTemplate("Ahoj {{first_name|příteli}}!", { name: "Jan Novák" })).toBe("Ahoj Jan!");
    expect(renderTemplate("Ahoj {{first_name|příteli}}!", {})).toBe("Ahoj příteli!");
    expect(renderTemplate("{{username}} – {{field.email}}", { username: "jan", fields: { email: "j@x.cz" } })).toBe("jan – j@x.cz");
    expect(renderTemplate("Ahoj {{first_name|}}! Jak se máš?", {})).toBe("Ahoj! Jak se máš?");
    expect(renderTemplate("Kód: {{field.kod}} konec", {})).toBe("Kód:  konec");
  });
});

describe("crypto", () => {
  it("hashes and verifies passwords", async () => {
    const h = await hashPassword("tajne-heslo-123", 10000);
    expect(h.startsWith("pbkdf2$10000$")).toBe(true);
    expect(await verifyPassword("tajne-heslo-123", h)).toBe(true);
    expect(await verifyPassword("spatne", h)).toBe(false);
  });
  it("encrypts tokens with AES-GCM", async () => {
    const key = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
    const enc = await encryptSecret("token123", key);
    expect(enc).not.toContain("token123");
    expect(await decryptSecret(enc, key)).toBe("token123");
  });
});

describe("webhook parsing", () => {
  const acc = "1784000";
  it("normalizes messages, echoes, story replies, mentions, reads and comments", () => {
    const events = parseWebhook({
      object: "instagram",
      entry: [
        {
          id: acc,
          time: 1700000000,
          messaging: [
            { sender: { id: "u1" }, recipient: { id: acc }, timestamp: 1, message: { mid: "m1", text: "ahoj" } },
            { sender: { id: acc }, recipient: { id: "u1" }, timestamp: 2, message: { mid: "m2", text: "echo", is_echo: true } },
            { sender: { id: "u1" }, recipient: { id: acc }, timestamp: 3, message: { mid: "m3", text: "super", reply_to: { story: { id: "s1", url: "https://x" } } } },
            { sender: { id: "u1" }, recipient: { id: acc }, timestamp: 4, message: { mid: "m4", attachments: [{ type: "story_mention", payload: { url: "https://cdn" } }] } },
            { sender: { id: "u1" }, recipient: { id: acc }, timestamp: 5, read: { mid: "m2" } },
            { sender: { id: "u1" }, recipient: { id: acc }, timestamp: 6, message: { mid: "m5", is_deleted: true } },
          ],
          changes: [
            { field: "comments", value: { id: "c1", text: "INFO", from: { id: "u2", username: "petr" }, media: { id: "p1" } } },
            { field: "comments", value: { id: "c2", text: "díky", from: { id: acc, username: "brand" }, media: { id: "p1" } } },
          ],
        },
      ],
    });
    expect(events.map((e) => e.kind)).toEqual(["message", "echo", "message", "story_mention", "read", "comment"]);
    expect(events[1].contactExternalId).toBe("u1");
    expect(events[2].storyReply?.id).toBe("s1");
    expect(events[5].comment).toMatchObject({ id: "c1", mediaId: "p1" });
    expect(events[5].timestamp).toBe(1700000000000);
  });
  it("ignores foreign objects", () => {
    expect(parseWebhook({ object: "page", entry: [] })).toEqual([]);
    expect(parseWebhook(null)).toEqual([]);
  });
});

import { buildCommentDmFlow, DEFAULT_COMMENT_DM } from "../shared/commentFlow";
import { validateFlow as validateFlowCd } from "../shared/flow";
describe("comment → DM wizard flow", () => {
  it.each([true, false])("generates a valid flow (follow gate: %s)", (followGate) => {
    const flow = buildCommentDmFlow({ ...DEFAULT_COMMENT_DM, followGate, url: "https://example.com/shop" });
    expect(validateFlowCd(flow).filter((i) => i.severity === "error")).toEqual([]);
    expect(flow.nodes.some((n) => n.type === "condition")).toBe(followGate);
  });
});
