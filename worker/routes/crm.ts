import { Hono } from "hono";
import { z } from "zod";
import { CONTACT_STATUSES } from "../../shared/flow";
import { writeRole } from "../auth/middleware";
import { clientIp } from "../auth/session";
import { coerceFieldValue } from "../engine/conditions";
import type { AppEnv } from "../env";
import { newId } from "../lib/crypto";
import { badRequest, conflict, notFound } from "../lib/errors";
import { audit } from "../lib/log";
import type { ContactRow } from "../lib/types";
import { now, safeJson } from "../lib/util";
import { body, zColor } from "../lib/validate";

export const crmRoutes = new Hono<AppEnv>();
for (const p of ["/contacts", "/contacts/*"]) crmRoutes.use(p, writeRole("agent"));
for (const p of ["/tags", "/tags/*", "/fields", "/fields/*"]) crmRoutes.use(p, writeRole("admin"));

async function getContact(db: D1Database, accountId: string, id: string) {
  const ct = await db.prepare(`SELECT * FROM contacts WHERE id = ? AND account_id = ?`).bind(id, accountId).first<ContactRow>();
  if (!ct) throw notFound("Kontakt nebyl nalezen.");
  return ct;
}

const zStatus = z.enum(CONTACT_STATUSES as [string, ...string[]]);

// ───────── Contacts ─────────
function contactFilter(accountId: string, q: Record<string, string>) {
  const where = ["c.account_id = ?"];
  const args: unknown[] = [accountId];
  if (q.include_test !== "1") where.push("c.is_test = 0");
  if (q.q) {
    where.push("(c.username LIKE ? OR c.name LIKE ? OR c.external_id = ?)");
    const like = `%${q.q.replace(/[%_]/g, "")}%`;
    args.push(like, like, q.q);
  }
  if (q.status && (CONTACT_STATUSES as string[]).includes(q.status)) (where.push("c.status = ?"), args.push(q.status));
  if (q.tag) (where.push("EXISTS (SELECT 1 FROM contact_tags x WHERE x.contact_id = c.id AND x.tag_id = ?)"), args.push(q.tag));
  if (q.no_tag) (where.push("NOT EXISTS (SELECT 1 FROM contact_tags x WHERE x.contact_id = c.id AND x.tag_id = ?)"), args.push(q.no_tag));
  return { where: where.join(" AND "), args };
}

const SORTS: Record<string, string> = {
  last: "c.last_interaction_at DESC",
  created: "c.created_at DESC",
  oldest: "c.created_at ASC",
  name: "COALESCE(c.username, c.name) COLLATE NOCASE ASC",
};

crmRoutes.get("/contacts", async (c) => {
  const acc = c.get("account");
  const q = c.req.query();
  const { where, args } = contactFilter(acc.id, q);
  const limit = Math.min(Number(q.limit) || 50, 200);
  const offset = Math.max(Number(q.offset) || 0, 0);
  const [rows, total] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT c.* FROM contacts c WHERE ${where} ORDER BY ${SORTS[q.sort] ?? SORTS.last} LIMIT ? OFFSET ?`).bind(...args, limit, offset),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM contacts c WHERE ${where}`).bind(...args),
  ]);
  const ids = rows.results.map((r) => r.id as string);
  const tags = ids.length
    ? await c.env.DB.prepare(`SELECT contact_id, tag_id FROM contact_tags WHERE contact_id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all<{ contact_id: string; tag_id: string }>()
    : { results: [] };
  return c.json({
    contacts: rows.results.map((r) => ({ ...r, tag_ids: tags.results.filter((t) => t.contact_id === r.id).map((t) => t.tag_id) })),
    total: (total.results[0] as { n: number }).n,
  });
});

crmRoutes.get("/contacts/export", async (c) => {
  const acc = c.get("account");
  const q = c.req.query();
  const { where, args } = contactFilter(acc.id, q);
  const [rows, tags, fields, values] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT c.id, c.external_id, c.username, c.name, c.status, c.first_seen_at, c.last_interaction_at FROM contacts c WHERE ${where} ORDER BY c.created_at`).bind(...args),
    c.env.DB.prepare(`SELECT ct.contact_id, t.name FROM contact_tags ct JOIN tags t ON t.id = ct.tag_id WHERE t.account_id = ?`).bind(acc.id),
    c.env.DB.prepare(`SELECT id, key FROM custom_fields WHERE account_id = ? ORDER BY created_at`).bind(acc.id),
    c.env.DB.prepare(`SELECT v.contact_id, v.field_id, v.value FROM contact_field_values v JOIN custom_fields f ON f.id = v.field_id WHERE f.account_id = ?`).bind(acc.id),
  ]);
  const fieldList = fields.results as { id: string; key: string }[];
  const data = rows.results.map((r) => {
    const out: Record<string, unknown> = {
      ...r,
      first_seen_at: new Date(r.first_seen_at as number).toISOString(),
      last_interaction_at: new Date(r.last_interaction_at as number).toISOString(),
      tags: (tags.results as { contact_id: string; name: string }[]).filter((t) => t.contact_id === r.id).map((t) => t.name).join("; "),
    };
    for (const f of fieldList)
      out[`field_${f.key}`] = (values.results as { contact_id: string; field_id: string; value: string }[]).find((v) => v.contact_id === r.id && v.field_id === f.id)?.value ?? "";
    return out;
  });
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "contacts.exported", target: acc.id, ip: clientIp(c) });
  if (q.format === "json") {
    c.header("Content-Disposition", `attachment; filename="kontakty.json"`);
    return c.json(data);
  }
  const cols = data.length ? Object.keys(data[0]) : ["id"];
  // Prefix formula-like values to prevent CSV injection in spreadsheet apps.
  const cell = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const csv = "﻿" + [cols.join(","), ...data.map((d) => cols.map((k) => cell(d[k])).join(","))].join("\r\n");
  return c.body(csv, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="kontakty.csv"` });
});

crmRoutes.get("/contacts/:id", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  const [tags, fields, notes, conv, runs] = await c.env.DB.batch<Record<string, unknown>>([
    c.env.DB.prepare(`SELECT t.* FROM contact_tags x JOIN tags t ON t.id = x.tag_id WHERE x.contact_id = ?`).bind(ct.id),
    c.env.DB.prepare(`SELECT f.id, f.key, f.name, f.type, f.options, v.value, v.updated_at FROM custom_fields f LEFT JOIN contact_field_values v ON v.field_id = f.id AND v.contact_id = ? WHERE f.account_id = ? ORDER BY f.created_at`).bind(ct.id, acc.id),
    c.env.DB.prepare(`SELECT * FROM contact_notes WHERE contact_id = ? ORDER BY created_at DESC`).bind(ct.id),
    c.env.DB.prepare(`SELECT * FROM conversations WHERE contact_id = ?`).bind(ct.id),
    c.env.DB.prepare(`SELECT r.id, r.status, r.started_at, r.error, a.name AS automation_name FROM automation_runs r JOIN automations a ON a.id = r.automation_id WHERE r.contact_id = ? ORDER BY r.started_at DESC LIMIT 20`).bind(ct.id),
  ]);
  return c.json({
    contact: ct,
    tags: tags.results,
    fields: fields.results.map((f) => ({ ...f, options: safeJson(f.options as string, []) })),
    notes: notes.results,
    conversation: conv.results[0] ?? null,
    runs: runs.results,
  });
});

crmRoutes.patch("/contacts/:id", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  const input = await body(c, z.object({ status: zStatus.optional(), name: z.string().trim().max(120).optional() }));
  await c.env.DB.prepare(`UPDATE contacts SET status = COALESCE(?, status), name = COALESCE(?, name) WHERE id = ?`).bind(input.status ?? null, input.name ?? null, ct.id).run();
  return c.json({ ok: true });
});

crmRoutes.post("/contacts/:id/tags", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  const input = await body(c, z.object({ tag_id: z.string().max(64) }));
  const r = await c.env.DB.prepare(`INSERT OR IGNORE INTO contact_tags (contact_id, tag_id, created_at) SELECT ?, id, ? FROM tags WHERE id = ? AND account_id = ?`).bind(ct.id, now(), input.tag_id, acc.id).run();
  if (r.meta.changes === 0) {
    const tag = await c.env.DB.prepare(`SELECT 1 FROM tags WHERE id = ? AND account_id = ?`).bind(input.tag_id, acc.id).first();
    if (!tag) throw notFound("Štítek neexistuje.");
  }
  return c.json({ ok: true });
});

crmRoutes.delete("/contacts/:id/tags/:tagId", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  await c.env.DB.prepare(`DELETE FROM contact_tags WHERE contact_id = ? AND tag_id = ?`).bind(ct.id, c.req.param("tagId")).run();
  return c.json({ ok: true });
});

crmRoutes.put("/contacts/:id/fields/:fieldId", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  const input = await body(c, z.object({ value: z.string().max(2000) }));
  const field = await c.env.DB.prepare(`SELECT * FROM custom_fields WHERE id = ? AND account_id = ?`).bind(c.req.param("fieldId"), acc.id).first<{ id: string; type: string; options: string }>();
  if (!field) throw notFound("Pole neexistuje.");
  const value = coerceFieldValue(field.type, input.value, safeJson<string[]>(field.options, []));
  if (value === null) throw badRequest("Hodnota neodpovídá typu pole.");
  if (value === "") await c.env.DB.prepare(`DELETE FROM contact_field_values WHERE contact_id = ? AND field_id = ?`).bind(ct.id, field.id).run();
  else
    await c.env.DB.prepare(`INSERT INTO contact_field_values (contact_id, field_id, value, updated_at) VALUES (?,?,?,?) ON CONFLICT (contact_id, field_id) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(ct.id, field.id, value, now())
      .run();
  return c.json({ ok: true, value });
});

crmRoutes.post("/contacts/:id/notes", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  const input = await body(c, z.object({ body: z.string().trim().min(1).max(2000) }));
  const id = newId("note");
  await c.env.DB.prepare(`INSERT INTO contact_notes (id, contact_id, author, body, created_at) VALUES (?,?,?,?,?)`).bind(id, ct.id, c.get("user").name, input.body, now()).run();
  return c.json({ id });
});

crmRoutes.delete("/contacts/:id/notes/:noteId", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  await c.env.DB.prepare(`DELETE FROM contact_notes WHERE id = ? AND contact_id = ?`).bind(c.req.param("noteId"), ct.id).run();
  return c.json({ ok: true });
});

/** GDPR: everything stored about one contact. */
crmRoutes.get("/contacts/:id/export", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  const [tags, fields, notes, messages, comments] = await c.env.DB.batch([
    c.env.DB.prepare(`SELECT t.name FROM contact_tags x JOIN tags t ON t.id = x.tag_id WHERE x.contact_id = ?`).bind(ct.id),
    c.env.DB.prepare(`SELECT f.key, f.name, v.value FROM contact_field_values v JOIN custom_fields f ON f.id = v.field_id WHERE v.contact_id = ?`).bind(ct.id),
    c.env.DB.prepare(`SELECT author, body, created_at FROM contact_notes WHERE contact_id = ?`).bind(ct.id),
    c.env.DB.prepare(`SELECT direction, source, kind, text, status, created_at FROM messages WHERE contact_id = ? ORDER BY created_at`).bind(ct.id),
    c.env.DB.prepare(`SELECT comment_id, media_id, text, created_at FROM comment_events WHERE contact_id = ?`).bind(ct.id),
  ]);
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "contact.exported", target: ct.id, ip: clientIp(c) });
  c.header("Content-Disposition", `attachment; filename="kontakt-${ct.id}.json"`);
  return c.json({ contact: ct, tags: tags.results, fields: fields.results, notes: notes.results, messages: messages.results, comments: comments.results });
});

/** GDPR erasure: deletes the contact and all their messages, notes, runs and comments. */
crmRoutes.delete("/contacts/:id", async (c) => {
  const acc = c.get("account");
  const ct = await getContact(c.env.DB, acc.id, c.req.param("id"));
  await deleteContacts(c.env.DB, acc.id, [ct.id]);
  await audit(c.env.DB, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "contact.deleted", target: ct.id, ip: clientIp(c) });
  return c.json({ ok: true });
});

async function deleteContacts(db: D1Database, accountId: string, ids: string[]) {
  const stmts = ids.flatMap((id) => [
    db.prepare(`DELETE FROM comment_events WHERE contact_id = ? AND account_id = ?`).bind(id, accountId),
    db.prepare(`DELETE FROM contacts WHERE id = ? AND account_id = ?`).bind(id, accountId), // cascades messages, runs, tags, fields, notes
  ]);
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
}

crmRoutes.post("/contacts/bulk", async (c) => {
  const acc = c.get("account");
  const input = await body(
    c,
    z.object({
      ids: z.array(z.string().max(64)).min(1).max(500),
      action: z.enum(["add_tag", "remove_tag", "set_status", "delete"]),
      tag_id: z.string().max(64).optional(),
      status: zStatus.optional(),
    }),
  );
  const db = c.env.DB;
  const ph = input.ids.map(() => "?").join(",");
  // Only ids that belong to this account are touched (tenant isolation).
  const valid = (await db.prepare(`SELECT id FROM contacts WHERE account_id = ? AND id IN (${ph})`).bind(acc.id, ...input.ids).all<{ id: string }>()).results.map((r) => r.id);
  if (!valid.length) throw badRequest("Žádný z vybraných kontaktů neexistuje.");
  const t = now();
  switch (input.action) {
    case "add_tag":
    case "remove_tag": {
      if (!input.tag_id) throw badRequest("Vyberte štítek.");
      const tag = await db.prepare(`SELECT id FROM tags WHERE id = ? AND account_id = ?`).bind(input.tag_id, acc.id).first();
      if (!tag) throw notFound("Štítek neexistuje.");
      await db.batch(
        valid.map((id) =>
          input.action === "add_tag"
            ? db.prepare(`INSERT OR IGNORE INTO contact_tags (contact_id, tag_id, created_at) VALUES (?,?,?)`).bind(id, input.tag_id, t)
            : db.prepare(`DELETE FROM contact_tags WHERE contact_id = ? AND tag_id = ?`).bind(id, input.tag_id),
        ),
      );
      break;
    }
    case "set_status":
      if (!input.status) throw badRequest("Vyberte stav.");
      await db.prepare(`UPDATE contacts SET status = ? WHERE account_id = ? AND id IN (${valid.map(() => "?").join(",")})`).bind(input.status, acc.id, ...valid).run();
      break;
    case "delete":
      await deleteContacts(db, acc.id, valid);
      await audit(db, { workspaceId: acc.workspace_id, userId: c.get("user").id, action: "contacts.bulk_deleted", target: String(valid.length), ip: clientIp(c) });
      break;
  }
  return c.json({ ok: true, affected: valid.length });
});

// ───────── Tags ─────────
crmRoutes.get("/tags", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT t.*, (SELECT COUNT(*) FROM contact_tags x JOIN contacts ct ON ct.id = x.contact_id WHERE x.tag_id = t.id AND ct.is_test = 0) AS contact_count
     FROM tags t WHERE t.account_id = ? ORDER BY t.name COLLATE NOCASE`,
  )
    .bind(c.get("account").id)
    .all();
  return c.json({ tags: r.results });
});

crmRoutes.post("/tags", async (c) => {
  const input = await body(c, z.object({ name: z.string().trim().min(1).max(60), color: zColor.default("#6366f1") }));
  const id = newId("tag");
  const r = await c.env.DB.prepare(`INSERT OR IGNORE INTO tags (id, account_id, name, color, created_at) VALUES (?,?,?,?,?)`).bind(id, c.get("account").id, input.name, input.color, now()).run();
  if (r.meta.changes !== 1) throw conflict("Štítek s tímto názvem už existuje.");
  return c.json({ id });
});

crmRoutes.patch("/tags/:id", async (c) => {
  const input = await body(c, z.object({ name: z.string().trim().min(1).max(60).optional(), color: zColor.optional() }));
  try {
    const r = await c.env.DB.prepare(`UPDATE tags SET name = COALESCE(?, name), color = COALESCE(?, color) WHERE id = ? AND account_id = ?`)
      .bind(input.name ?? null, input.color ?? null, c.req.param("id"), c.get("account").id)
      .run();
    if (r.meta.changes !== 1) throw notFound("Štítek nebyl nalezen.");
  } catch (e) {
    if (String(e).includes("UNIQUE")) throw conflict("Štítek s tímto názvem už existuje.");
    throw e;
  }
  return c.json({ ok: true });
});

crmRoutes.delete("/tags/:id", async (c) => {
  const r = await c.env.DB.prepare(`DELETE FROM tags WHERE id = ? AND account_id = ?`).bind(c.req.param("id"), c.get("account").id).run();
  if (r.meta.changes !== 1) throw notFound("Štítek nebyl nalezen.");
  return c.json({ ok: true });
});

// ───────── Custom fields ─────────
const zFieldType = z.enum(["text", "number", "date", "boolean", "select"]);

crmRoutes.get("/fields", async (c) => {
  const r = await c.env.DB.prepare(`SELECT * FROM custom_fields WHERE account_id = ? ORDER BY created_at`).bind(c.get("account").id).all<{ options: string }>();
  return c.json({ fields: r.results.map((f) => ({ ...f, options: safeJson(f.options, []) })) });
});

crmRoutes.post("/fields", async (c) => {
  const input = await body(
    c,
    z.object({
      name: z.string().trim().min(1).max(60),
      key: z.string().trim().regex(/^[a-z][a-z0-9_]{0,39}$/, "Klíč smí obsahovat jen malá písmena, čísla a _ (začíná písmenem)."),
      type: zFieldType,
      options: z.array(z.string().trim().min(1).max(60)).max(50).default([]),
    }),
  );
  if (input.type === "select" && !input.options.length) throw badRequest("Pole typu výběr potřebuje alespoň jednu možnost.");
  const id = newId("fld");
  const r = await c.env.DB.prepare(`INSERT OR IGNORE INTO custom_fields (id, account_id, key, name, type, options, created_at) VALUES (?,?,?,?,?,?,?)`)
    .bind(id, c.get("account").id, input.key, input.name, input.type, JSON.stringify(input.options), now())
    .run();
  if (r.meta.changes !== 1) throw conflict("Pole s tímto klíčem už existuje.");
  return c.json({ id });
});

crmRoutes.patch("/fields/:id", async (c) => {
  const input = await body(c, z.object({ name: z.string().trim().min(1).max(60).optional(), options: z.array(z.string().trim().min(1).max(60)).max(50).optional() }));
  const r = await c.env.DB.prepare(`UPDATE custom_fields SET name = COALESCE(?, name), options = COALESCE(?, options) WHERE id = ? AND account_id = ?`)
    .bind(input.name ?? null, input.options ? JSON.stringify(input.options) : null, c.req.param("id"), c.get("account").id)
    .run();
  if (r.meta.changes !== 1) throw notFound("Pole nebylo nalezeno.");
  return c.json({ ok: true });
});

crmRoutes.delete("/fields/:id", async (c) => {
  const r = await c.env.DB.prepare(`DELETE FROM custom_fields WHERE id = ? AND account_id = ?`).bind(c.req.param("id"), c.get("account").id).run();
  if (r.meta.changes !== 1) throw notFound("Pole nebylo nalezeno.");
  return c.json({ ok: true });
});
