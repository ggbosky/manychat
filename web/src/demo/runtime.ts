/**
 * DEMO MODE (GitHub Pages build only).
 * The real FlowDesk server (Hono app, automation engine, cron) runs inside the browser on top of
 * SQLite/WebAssembly. Data stays in this browser (IndexedDB). There is no Meta app behind it, so
 * Instagram cannot be connected – only the sandbox account and simulator work. Nothing is ever
 * sent to Instagram.
 */
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { app } from "@worker/index";
import { runCron } from "@worker/jobs/cron";
import { D1Shim } from "./d1";

const migrations = import.meta.glob("../../../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const IDB = "flowdesk-demo";
const TOKEN_KEY = "fd-demo-session";
const ENC_KEY = "fd-demo-enc-key";
const SESSION_HEADER = "x-fd-demo-session";

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(IDB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error);
    };
  });
}

function encryptionKey() {
  let k = localStorage.getItem(ENC_KEY);
  if (!k) {
    k = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    localStorage.setItem(ENC_KEY, k);
  }
  return k;
}

async function boot() {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const saved = await idb<Uint8Array | undefined>("readonly", (s) => s.get("db")).catch(() => undefined);
  const raw = saved ? new SQL.Database(saved) : new SQL.Database();
  raw.exec("PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS _demo_migrations (name TEXT PRIMARY KEY)");
  const applied = new Set((raw.exec("SELECT name FROM _demo_migrations")[0]?.values ?? []).map((v) => String(v[0])));
  for (const [path, sql] of Object.entries(migrations).sort(([a], [b]) => a.localeCompare(b))) {
    const name = path.split("/").pop()!;
    if (applied.has(name)) continue;
    raw.exec(sql);
    raw.run("INSERT INTO _demo_migrations (name) VALUES (?)", [name]);
  }
  const db = new D1Shim(raw);
  db.dirty = !saved;
  const env = {
    DB: db,
    DEMO_MODE: "true",
    ENCRYPTION_KEY: encryptionKey(),
    WEBHOOK_VERIFY_TOKEN: "demo",
    APP_URL: location.origin + import.meta.env.BASE_URL.replace(/\/$/, ""),
    GRAPH_API_VERSION: "v25.0",
    PBKDF2_ITERATIONS: "50000",
    ALLOW_SIGNUP: "true",
  };
  let saving: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (!db.dirty || saving) return;
    saving = setTimeout(async () => {
      saving = null;
      db.dirty = false;
      await idb("readwrite", (s) => s.put(raw.export(), "db")).catch(() => (db.dirty = true));
    }, 400);
  };
  // The cron job (waits, retries, timeouts) runs while the tab is open.
  const tick = () => runCron(env, Date.now()).catch(() => {}).finally(save);
  tick();
  setInterval(tick, 60_000);
  return { env, save };
}

let ready: ReturnType<typeof boot> | null = null;

/** Drop-in replacement for fetch("/api/…") that executes the request in the in-browser server. */
export async function demoFetch(path: string, init: RequestInit = {}): Promise<Response> {
  ready ??= boot();
  const { env, save } = await ready;
  const headers = new Headers(init.headers);
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) headers.set(SESSION_HEADER, token);
  const req = new Request(`https://flowdesk.demo${path}`, { method: init.method, headers, body: init.body });
  const pending: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} };
  const res = await app.fetch(req, env, ctx);
  await Promise.allSettled(pending);
  const issued = res.headers.get(SESSION_HEADER);
  if (issued) localStorage.setItem(TOKEN_KEY, issued);
  if (res.ok && /\/auth\/(logout|me\/delete)$/.test(path)) localStorage.removeItem(TOKEN_KEY);
  save();
  return res;
}

/** Deletes all demo data stored in this browser. */
export async function resetDemo() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(ENC_KEY);
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(IDB);
    req.onsuccess = req.onerror = req.onblocked = r;
  });
}
