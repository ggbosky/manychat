import type { Context } from "hono";
import { z } from "zod";
import { badRequest } from "./errors";

/** Parses and validates a JSON body. All API input goes through zod schemas. */
export async function body<T extends z.ZodTypeAny>(c: Context, schema: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw badRequest("Neplatné tělo požadavku (očekáván JSON).");
  }
  const r = schema.safeParse(json);
  if (!r.success) {
    const i = r.error.issues[0];
    throw badRequest(`Neplatný vstup${i?.path.length ? ` (${i.path.join(".")})` : ""}: ${i?.message ?? ""}`, r.error.flatten());
  }
  return r.data;
}

export function query<T extends z.ZodTypeAny>(c: Context, schema: T): z.infer<T> {
  const r = schema.safeParse(c.req.query());
  if (!r.success) throw badRequest(`Neplatné parametry: ${r.error.issues[0]?.message ?? ""}`);
  return r.data;
}

export const zEmail = z.string().trim().toLowerCase().email("Neplatný e-mail").max(200);
export const zPassword = z.string().min(10, "Heslo musí mít alespoň 10 znaků").max(200);
export const zName = z.string().trim().min(1, "Povinné pole").max(120);
export const zColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Barva musí být ve formátu #RRGGBB");
