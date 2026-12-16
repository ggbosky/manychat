export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** base64 32-byte key for AES-GCM token encryption (secret). */
  ENCRYPTION_KEY?: string;
  /** Facebook Login ("Unified login") mode – used by newer Meta apps without Instagram App ID. */
  META_APP_ID?: string;
  META_CONFIG_ID?: string;
  IG_APP_ID?: string;
  IG_APP_SECRET?: string;
  META_APP_SECRET?: string;
  WEBHOOK_VERIFY_TOKEN?: string;
  APP_URL?: string;
  GRAPH_API_VERSION: string;
  PBKDF2_ITERATIONS: string;
  ALLOW_SIGNUP: string;
  /**
   * Only for the static in-browser demo (GitHub Pages build). Browsers drop Set-Cookie from
   * Responses created in JS, so the demo passes the session token in a header instead.
   * Never set this on a real deployment.
   */
  DEMO_MODE?: string;
  /** Comma separated webhook fields subscribed per account. */
  IG_SUBSCRIBED_FIELDS?: string;
}

export type Role = "owner" | "admin" | "agent" | "viewer";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  locale: string;
  timezone: string;
  theme: string;
  notify_prefs: string;
}

export interface AppVariables {
  user: SessionUser;
  sessionId: string;
  workspaceId: string;
  role: Role;
  account: import("./lib/types").AccountRow;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };
