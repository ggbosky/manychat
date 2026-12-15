/**
 * Minimal Cloudflare D1 API on top of sql.js (SQLite compiled to WebAssembly).
 * Used only by the static demo build, so the real worker code runs unchanged in the browser.
 */
import type { Database, SqlValue } from "sql.js";

type Row = Record<string, unknown>;
interface Result { results: Row[]; success: true; meta: { changes: number; last_row_id: number } }

const norm = (v: unknown): SqlValue => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as SqlValue));

class Statement {
  constructor(private db: D1Shim, private sql: string, private params: unknown[] = []) {}
  bind(...params: unknown[]) {
    return new Statement(this.db, this.sql, params);
  }
  /** Executes synchronously (used by batch inside a transaction). */
  exec(): Result {
    const st = this.db.raw.prepare(this.sql);
    try {
      st.bind(this.params.map(norm));
      const rows: Row[] = [];
      while (st.step()) rows.push(st.getAsObject() as Row);
      const changes = this.db.raw.getRowsModified();
      const id = this.db.raw.exec("SELECT last_insert_rowid()")[0]?.values[0]?.[0];
      if (!/^\s*select/i.test(this.sql)) this.db.markDirty();
      return { results: rows, success: true, meta: { changes, last_row_id: Number(id ?? 0) } };
    } finally {
      st.free();
    }
  }
  async all() {
    return this.exec();
  }
  async run() {
    return this.exec();
  }
  async first(col?: string) {
    const r = this.exec().results[0] ?? null;
    return col ? ((r?.[col] as unknown) ?? null) : r;
  }
  async raw() {
    return this.exec().results.map((r) => Object.values(r));
  }
}

export class D1Shim {
  dirty = false;
  constructor(public raw: Database) {}
  markDirty() {
    this.dirty = true;
  }
  prepare(sql: string) {
    return new Statement(this, sql);
  }
  async batch(stmts: Statement[]) {
    this.raw.exec("BEGIN");
    try {
      const out = stmts.map((s) => s.exec());
      this.raw.exec("COMMIT");
      return out;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    }
  }
  async exec(sql: string) {
    this.raw.exec(sql);
    this.markDirty();
    return { count: 1, duration: 0 };
  }
}
