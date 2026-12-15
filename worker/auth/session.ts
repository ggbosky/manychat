import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppEnv, SessionUser } from "../env";
import { randomToken, sha256Hex } from "../lib/crypto";
import { DAY, HOUR, now } from "../lib/util";

export const SESSION_COOKIE = "fd_session";
/** Demo build only (see Env.DEMO_MODE). */
export const DEMO_SESSION_HEADER = "x-fd-demo-session";
const sessionToken = (c: Context<AppEnv>) =>
  getCookie(c, SESSION_COOKIE) ?? (c.env.DEMO_MODE === "true" ? c.req.header(DEMO_SESSION_HEADER) : undefined);
const SESSION_TTL = 30 * DAY;

const isSecure = (c: Context) => new URL(c.req.url).protocol === "https:";

/** Creates a session. Only the SHA-256 of the token is stored, so a DB leak doesn't leak sessions. */
export async function createSession(c: Context<AppEnv>, userId: string): Promise<void> {
  const token = randomToken(32);
  const t = now();
  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, user_agent, ip) VALUES (?,?,?,?,?,?,?)`,
  )
    .bind(await sha256Hex(token), userId, t, t + SESSION_TTL, t, c.req.header("user-agent")?.slice(0, 200) ?? null, clientIp(c))
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecure(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL / 1000,
  });
  if (c.env.DEMO_MODE === "true") c.header(DEMO_SESSION_HEADER, token);
}

export async function loadSession(c: Context<AppEnv>): Promise<{ user: SessionUser; sessionId: string } | null> {
  const token = sessionToken(c);
  if (!token || token.length > 100) return null;
  const id = await sha256Hex(token);
  const t = now();
  const row = await c.env.DB.prepare(
    `SELECT s.id AS sid, s.expires_at, s.last_seen_at, u.id, u.email, u.name, u.locale, u.timezone, u.theme, u.notify_prefs
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
  )
    .bind(id)
    .first<SessionUser & { sid: string; expires_at: number; last_seen_at: number }>();
  if (!row || row.expires_at < t) return null;
  if (t - row.last_seen_at > HOUR) {
    // Sliding expiration, written at most once per hour to save D1 writes.
    await c.env.DB.prepare(`UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?`).bind(t, t + SESSION_TTL, id).run();
  }
  const { sid, expires_at: _e, last_seen_at: _l, ...user } = row;
  return { user, sessionId: sid };
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const token = sessionToken(c);
  if (token) await c.env.DB.prepare(`DELETE FROM sessions WHERE id = ?`).bind(await sha256Hex(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function clientIp(c: Context): string | null {
  return c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}
