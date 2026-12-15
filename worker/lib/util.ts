export const now = () => Date.now();
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const hourBucket = (t: number) => t - (t % HOUR);
export const dayNumber = (t: number) => Math.floor(t / DAY);

export function safeJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Short preview for lists – never used in technical logs. */
export const preview = (s: string | null | undefined, len = 80) =>
  s ? (s.length > len ? s.slice(0, len - 1) + "…" : s) : null;
