import type { MiddlewareHandler } from "hono";
import type { AppEnv, Role } from "../env";
import { ApiError, forbidden, notFound } from "../lib/errors";
import type { AccountRow } from "../lib/types";
import { loadSession } from "./session";

const RANK: Record<Role, number> = { viewer: 0, agent: 1, admin: 2, owner: 3 };

/**
 * CSRF protection: state-changing requests must carry the custom `X-FlowDesk` header (cannot be
 * set cross-site without a CORS preflight, which we never allow) and, when present, a same-origin
 * `Origin` header. Combined with SameSite=Lax cookies.
 */
export const csrf: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    if (c.req.header("x-flowdesk") !== "1") throw new ApiError(403, "Chybí ochranná hlavička požadavku (CSRF).", "csrf");
    const origin = c.req.header("origin");
    if (origin && origin !== new URL(c.req.url).origin) throw new ApiError(403, "Požadavek z cizí domény byl zablokován.", "csrf");
  }
  await next();
};

/** Requires a logged-in user and resolves the active workspace + role. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const s = await loadSession(c);
  if (!s) throw new ApiError(401, "Nejste přihlášeni.", "unauthorized");
  const wanted = c.req.header("x-workspace-id");
  const member = await c.env.DB.prepare(
    `SELECT workspace_id, role FROM workspace_members WHERE user_id = ? ${wanted ? "AND workspace_id = ?" : ""} ORDER BY created_at ASC LIMIT 1`,
  )
    .bind(...(wanted ? [s.user.id, wanted] : [s.user.id]))
    .first<{ workspace_id: string; role: Role }>();
  if (!member) throw forbidden("Nemáte přístup k žádnému pracovnímu prostoru.");
  c.set("user", s.user);
  c.set("sessionId", s.sessionId);
  c.set("workspaceId", member.workspace_id);
  c.set("role", member.role);
  await next();
};

export const requireRole =
  (min: Role): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (RANK[c.get("role")] < RANK[min]) throw forbidden();
    await next();
  };

/** Write operations require at least the given role; reads are allowed to every member. */
export const writeRole =
  (min: Role): MiddlewareHandler<AppEnv> =>
  async (c, next) => {
    if (c.req.method !== "GET" && RANK[c.get("role")] < RANK[min]) throw forbidden();
    await next();
  };

/** Loads `:aid` and verifies it belongs to the current workspace (tenant isolation). */
export const requireAccount: MiddlewareHandler<AppEnv> = async (c, next) => {
  const aid = c.req.param("aid");
  const acc = await c.env.DB.prepare(`SELECT * FROM channel_accounts WHERE id = ? AND workspace_id = ?`)
    .bind(aid ?? "", c.get("workspaceId"))
    .first<AccountRow>();
  if (!acc) throw notFound("Účet nebyl nalezen.");
  c.set("account", acc);
  await next();
};

export const hasRole = (role: Role, min: Role) => RANK[role] >= RANK[min];
