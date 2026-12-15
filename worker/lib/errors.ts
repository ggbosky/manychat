import type { ContentfulStatusCode } from "hono/utils/http-status";

/** Error with an HTTP status and a user-facing (Czech) message. */
export class ApiError extends Error {
  constructor(
    public status: ContentfulStatusCode,
    message: string,
    public code = "error",
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new ApiError(400, msg, "bad_request", details);
export const notFound = (msg = "Záznam nebyl nalezen.") => new ApiError(404, msg, "not_found");
export const forbidden = (msg = "K této akci nemáte oprávnění.") => new ApiError(403, msg, "forbidden");
export const conflict = (msg: string) => new ApiError(409, msg, "conflict");
