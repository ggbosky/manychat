/** Fetch wrapper for the FlowDesk API: JSON, CSRF header, typed errors. */

/** Static demo build (GitHub Pages): requests are served by the in-browser server, see src/demo. */
export const DEMO = import.meta.env.VITE_DEMO === "1";
const send = (path: string, init: RequestInit): Promise<Response> =>
  DEMO ? import("@demo/runtime").then((m) => m.demoFetch(path, init)) : fetch(path, init);
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: any,
  ) {
    super(message);
  }
}

let currentAccountId: string | null = null;
export const setApiAccount = (id: string | null) => (currentAccountId = id);
export const getApiAccount = () => currentAccountId;

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = { "x-flowdesk": "1" };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await send(`/api${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, credentials: "same-origin", signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Nelze se spojit se serverem. Zkontrolujte připojení k internetu.", 0, "network");
  }
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("fd:unauthorized"));
    throw new ApiError(data?.error ?? `Chyba ${res.status}`, res.status, data?.code, data?.details);
  }
  return data as T;
}

/** Account-scoped endpoint helper: /api/a/<current account>/... */
export function aApi<T = any>(path: string, opts?: Parameters<typeof api>[1]): Promise<T> {
  if (!currentAccountId) return Promise.reject(new ApiError("Není vybraný žádný účet.", 0, "no_account"));
  return api<T>(`/a/${currentAccountId}${path}`, opts);
}

/** Triggers a file download from an authenticated GET endpoint. */
export async function download(path: string, filename: string) {
  const res = await send(`/api${path}`, { credentials: "same-origin" });
  if (!res.ok) {
    const d = await res.json().catch(() => null);
    throw new ApiError(d?.error ?? `Chyba ${res.status}`, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
