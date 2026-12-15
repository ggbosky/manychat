import { ApiError } from "./errors";
import { now } from "./util";

/**
 * Fixed-window rate limiter stored in D1. Used only for sensitive endpoints (login, signup,
 * manual sends) to keep D1 write usage low.
 */
export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number): Promise<void> {
  const t = now();
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, window_end) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_end < ?3 THEN 1 ELSE count + 1 END,
         window_end = CASE WHEN window_end < ?3 THEN ?2 ELSE window_end END
       RETURNING count, window_end`,
    )
    .bind(key, t + windowMs, t)
    .first<{ count: number; window_end: number }>();
  if (row && row.count > limit) {
    const secs = Math.ceil((row.window_end - t) / 1000);
    throw new ApiError(429, `Příliš mnoho pokusů. Zkuste to znovu za ${secs} s.`, "rate_limited");
  }
}
