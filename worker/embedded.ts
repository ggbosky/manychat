// Alternative entry: the same app, with the SPA bundled into the script instead of Workers Static Assets.
import base from "./index";
import { FILES } from "./embedded-assets.gen";
import type { Env } from "./env";

const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://www.instagram.com",
};

const cache = new Map<string, Uint8Array>();
function bytes(path: string): Uint8Array {
  let b = cache.get(path);
  if (!b) {
    const bin = atob(FILES[path].b64);
    b = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    cache.set(path, b);
  }
  return b;
}

const assets = {
  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    const hit = FILES[path] ? path : "/index.html"; // SPA fallback
    const h = new Headers(SECURITY);
    h.set("Content-Type", FILES[hit].type);
    h.set("Cache-Control", hit.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
    return new Response(req.method === "HEAD" ? null : bytes(hit), { headers: h });
  },
} as unknown as Fetcher;

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => base.fetch(req, { ...env, ASSETS: assets }, ctx),
  scheduled: base.scheduled,
} satisfies ExportedHandler<Env>;
