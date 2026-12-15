/** JSON.parse that never throws (DB columns may hold null or legacy values). */
export function safeParse<T = any>(s: unknown, fallback: T | null = null): T | null {
  if (typeof s !== "string" || !s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}
