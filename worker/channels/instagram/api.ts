/**
 * Minimal client for the official Instagram API with Instagram Login (graph.instagram.com).
 * Only documented endpoints are used – see docs/ANALYZA.md.
 */
import type { Env } from "../../env";

export const IG_GRAPH = "https://graph.instagram.com";
export const FB_GRAPH = "https://graph.facebook.com";

/**
 * Newer Meta apps use Facebook Login for Business ("Unified login"): OAuth via facebook.com with a configuration id,
 * Page access tokens and graph.facebook.com. Enabled when META_APP_ID + META_CONFIG_ID are set.
 */
export const fbMode = (env: Env) => !!(env.META_APP_ID && env.META_CONFIG_ID);
export const IG_OAUTH_AUTHORIZE = "https://www.instagram.com/oauth/authorize";
export const IG_OAUTH_TOKEN = "https://api.instagram.com/oauth/access_token";

export const IG_SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
  "instagram_business_manage_comments",
];

export const DEFAULT_SUBSCRIBED_FIELDS = "messages,messaging_postbacks,messaging_seen,comments";

export class GraphError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: number,
    public subcode?: number,
    public type?: string,
  ) {
    super(message);
  }

  /** OAuthException 190 = invalid / expired token. */
  get tokenInvalid() {
    return this.code === 190 || this.code === 102 || (this.status === 401 && this.code !== 10);
  }
  /** Rate limits (4, 17, 32, 613) and server errors are worth retrying. */
  get retryable() {
    return this.status >= 500 || this.status === 0 || [1, 2, 4, 17, 32, 613].includes(this.code ?? -1);
  }
  /** Outside the messaging window / user cannot receive messages. */
  get outsideWindow() {
    return this.code === 10 || this.code === 551 || this.subcode === 2534022 || this.subcode === 2018278;
  }
}

export const graphVersion = (env: Env) => env.GRAPH_API_VERSION || "v25.0";

interface GraphOpts {
  method?: "GET" | "POST" | "DELETE";
  token?: string;
  query?: Record<string, string | undefined>;
  json?: unknown;
  form?: Record<string, string>;
  /** Use unversioned path (token endpoints). */
  unversioned?: boolean;
  base?: string;
}

export async function graph<T = unknown>(env: Env, path: string, opts: GraphOpts = {}): Promise<T> {
  const base = opts.base ?? (fbMode(env) ? FB_GRAPH : IG_GRAPH);
  const url = new URL(opts.unversioned || opts.base ? `${base}${path}` : `${base}/${graphVersion(env)}${path}`);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = fbMode(env) ? `OAuth ${opts.token}` : `Bearer ${opts.token}`;
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = new URLSearchParams(opts.form);
  }

  let res: Response;
  try {
    res = await fetch(url.toString(), { method: opts.method ?? "GET", headers, body });
  } catch (e) {
    throw new GraphError(`Síťová chyba při volání Instagram API: ${(e as Error).message}`, 0);
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    /* non-JSON response */
  }
  const err = data.error as
    | { message?: string; code?: number; error_subcode?: number; type?: string; error_user_msg?: string }
    | undefined;
  if (!res.ok || err) {
    const msg = err?.error_user_msg || err?.message || `HTTP ${res.status}`;
    throw new GraphError(msg, res.status, err?.code, err?.error_subcode, err?.type);
  }
  return data as T;
}

/** The authorize URL the user is redirected to (Business Login for Instagram). */
export function authorizeUrl(env: Env, redirectUri: string, state: string): string {
  const u = new URL(IG_OAUTH_AUTHORIZE);
  u.searchParams.set("client_id", env.IG_APP_ID ?? "");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", IG_SCOPES.join(","));
  u.searchParams.set("state", state);
  u.searchParams.set("enable_fb_login", "0");
  return u.toString();
}

export async function exchangeCode(env: Env, code: string, redirectUri: string) {
  // Instagram appends "#_" to the code in the redirect – strip it.
  const clean = code.replace(/#_$/, "");
  const res = await fetch(IG_OAUTH_TOKEN, {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.IG_APP_ID ?? "",
      client_secret: env.IG_APP_SECRET ?? "",
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code: clean,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    user_id?: string | number;
    permissions?: string[] | string;
    error_message?: string;
    error?: { message?: string };
    data?: { access_token: string; user_id: string | number; permissions: string | string[] }[];
  };
  // The endpoint has returned both flat and `data: [...]` shapes – accept both.
  const row = data.data?.[0] ?? data;
  if (!res.ok || !row.access_token) {
    throw new GraphError(data.error_message || data.error?.message || `HTTP ${res.status}`, res.status);
  }
  const perms = Array.isArray(row.permissions)
    ? row.permissions
    : String(row.permissions ?? "")
        .split(",")
        .filter(Boolean);
  return { shortToken: row.access_token, userId: String(row.user_id ?? ""), permissions: perms };
}

export async function exchangeLongLived(env: Env, shortToken: string) {
  return graph<{ access_token: string; token_type: string; expires_in: number }>(env, "/access_token", {
    unversioned: true,
    query: { grant_type: "ig_exchange_token", client_secret: env.IG_APP_SECRET, access_token: shortToken },
  });
}

export async function refreshLongLived(env: Env, token: string) {
  return graph<{ access_token: string; token_type: string; expires_in: number }>(env, "/refresh_access_token", {
    unversioned: true,
    query: { grant_type: "ig_refresh_token", access_token: token },
  });
}

export interface IgProfile {
  user_id: string;
  id: string;
  username?: string;
  name?: string;
  profile_picture_url?: string;
  account_type?: string;
}

/** `user_id` is the professional account id used in webhooks (entry.id); `id` is app-scoped. */
export async function getMe(env: Env, token: string) {
  return graph<IgProfile>(env, "/me", {
    token,
    query: { fields: "user_id,username,name,profile_picture_url,account_type" },
  });
}

export async function subscribeApp(env: Env, token: string) {
  return graph<{ success?: boolean }>(env, "/me/subscribed_apps", {
    method: "POST",
    token,
    query: { subscribed_fields: env.IG_SUBSCRIBED_FIELDS || DEFAULT_SUBSCRIBED_FIELDS },
  });
}

export async function getSubscriptions(env: Env, token: string) {
  return graph<{ data?: { subscribed_fields?: string[]; name?: string; id?: string }[] }>(env, "/me/subscribed_apps", {
    token,
  });
}


// ───────── Facebook Login for Business (Unified login) ─────────

export function fbAuthorizeUrl(env: Env, redirectUri: string, state: string): string {
  const u = new URL(`https://www.facebook.com/${graphVersion(env)}/dialog/oauth`);
  u.searchParams.set("client_id", env.META_APP_ID ?? "");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("config_id", env.META_CONFIG_ID ?? "");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("override_default_response_type", "true");
  u.searchParams.set("state", state);
  return u.toString();
}

export async function fbExchangeCode(env: Env, code: string, redirectUri: string) {
  return graph<{ access_token: string }>(env, "/oauth/access_token", {
    query: { client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, redirect_uri: redirectUri, code },
  });
}

export async function fbLongLived(env: Env, token: string) {
  return graph<{ access_token: string; expires_in?: number }>(env, "/oauth/access_token", {
    query: { grant_type: "fb_exchange_token", client_id: env.META_APP_ID, client_secret: env.META_APP_SECRET, fb_exchange_token: token },
  });
}

export interface FbPage {
  id: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string };
}

/** Pages the user granted, with their linked Instagram professional account and Page token. */
export async function fbListPages(env: Env, userToken: string) {
  const r = await graph<{ data?: FbPage[] }>(env, "/me/accounts", {
    token: userToken,
    query: { fields: "id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}", limit: "100" },
  });
  return r.data ?? [];
}

export async function fbSubscribePage(env: Env, pageId: string, pageToken: string) {
  return graph<{ success?: boolean }>(env, `/${encodeURIComponent(pageId)}/subscribed_apps`, {
    method: "POST",
    token: pageToken,
    query: { subscribed_fields: "messages,messaging_postbacks,messaging_seen" },
  });
}

export async function fbGetSubscriptions(env: Env, pageId: string, pageToken: string) {
  return graph<{ data?: { subscribed_fields?: string[] }[] }>(env, `/${encodeURIComponent(pageId)}/subscribed_apps`, { token: pageToken });
}

export async function fbGetIgProfile(env: Env, igId: string, token: string) {
  return graph<{ id: string; username?: string; name?: string; profile_picture_url?: string }>(env, `/${encodeURIComponent(igId)}`, {
    token,
    query: { fields: "username,name,profile_picture_url" },
  });
}

/** Instagram account ids the user granted (via granular scopes) – works without Page permissions. */
export async function fbGrantedInstagramIds(env: Env, userToken: string): Promise<string[]> {
  const r = await graph<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(env, "/debug_token", {
    unversioned: false,
    query: { input_token: userToken, access_token: `${env.META_APP_ID}|${env.META_APP_SECRET}` },
  });
  const ids = new Set<string>();
  for (const g of r.data?.granular_scopes ?? [])
    if (g.scope.startsWith("instagram_")) for (const id of g.target_ids ?? []) ids.add(String(id));
  return [...ids];
}

export async function fbSubscribeIg(env: Env, igId: string, token: string) {
  return graph<{ success?: boolean }>(env, `/${encodeURIComponent(igId)}/subscribed_apps`, {
    method: "POST",
    token,
    query: { subscribed_fields: "messages,messaging_postbacks,messaging_seen,comments" },
  });
}

export async function fbGetIgSubscriptions(env: Env, igId: string, token: string) {
  return graph<{ data?: { subscribed_fields?: string[] }[] }>(env, `/${encodeURIComponent(igId)}/subscribed_apps`, { token });
}

/** Non-secret summary of what a login token was granted (for diagnostics). */
export async function fbDescribeToken(env: Env, userToken: string): Promise<string> {
  try {
    const r = await graph<{ data?: { type?: string; scopes?: string[]; granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(env, "/debug_token", {
      query: { input_token: userToken, access_token: `${env.META_APP_ID}|${env.META_APP_SECRET}` },
    });
    const d = r.data ?? {};
    const g = (d.granular_scopes ?? []).map((x) => `${x.scope}:${x.target_ids?.length ?? 0}`).join(" ") || "žádné";
    return `typ tokenu ${d.type ?? "?"}; granulární oprávnění: ${g}`;
  } catch (e) {
    return `debug_token selhal: ${(e as Error).message}`;
  }
}
