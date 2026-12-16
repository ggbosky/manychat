import type { ConditionRule, NodeDataMap } from "../../shared/flow";
import { matchKeywords } from "../../shared/triggers";

export interface ContactSnapshot {
  status: string;
  isNew: boolean;
  tagIds: Set<string>;
  /** field_id → raw value */
  fields: Map<string, string | null>;
  /** field_id → type */
  fieldTypes: Map<string, string>;
  lastMessage: string | null;
  /** Filled by the runner only when a condition needs it (extra API call). */
  follows?: boolean | null;
}

function compare(type: string | undefined, raw: string | null | undefined, op: string, expected: string): boolean {
  if (raw == null || raw === "") return op === "neq" ? expected !== "" : false;
  if (type === "number" || type === "date") {
    const a = type === "date" ? Date.parse(raw) : Number(raw);
    const b = type === "date" ? Date.parse(expected) : Number(expected);
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    if (op === "eq") return a === b;
    if (op === "neq") return a !== b;
    if (op === "gt") return a > b;
    if (op === "lt") return a < b;
    return false;
  }
  const A = raw.toLowerCase().trim();
  const B = expected.toLowerCase().trim();
  if (op === "eq") return A === B;
  if (op === "neq") return A !== B;
  if (op === "contains") return A.includes(B);
  if (op === "gt") return A > B;
  if (op === "lt") return A < B;
  return false;
}

export function evalRule(rule: ConditionRule, c: ContactSnapshot): boolean {
  switch (rule.type) {
    case "message_contains":
      return !!matchKeywords(c.lastMessage, {
        keywords: [rule.value],
        match: "contains",
        case_sensitive: !!rule.case_sensitive,
      });
    case "has_tag":
      return c.tagIds.has(rule.tag_id);
    case "not_has_tag":
      return !c.tagIds.has(rule.tag_id);
    case "field_is_set": {
      const v = c.fields.get(rule.field_id);
      return v != null && v !== "";
    }
    case "field_compare":
      return compare(c.fieldTypes.get(rule.field_id), c.fields.get(rule.field_id), rule.op, rule.value);
    case "contact_status":
      return c.status === rule.status;
    case "is_new_contact":
      return c.isNew;
    case "follows_account":
      return c.follows === true;
    default:
      return false;
  }
}

export function evalCondition(data: NodeDataMap["condition"], c: ContactSnapshot): boolean {
  if (!data.rules.length) return false;
  return data.match === "any" ? data.rules.some((r) => evalRule(r, c)) : data.rules.every((r) => evalRule(r, c));
}

/** Picks a branch index according to weights. `rnd` in [0,1). */
export function pickWeighted(weights: number[], rnd: number): number {
  const total = weights.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return 0;
  let x = rnd * total;
  for (let i = 0; i < weights.length; i++) {
    x -= Math.max(0, weights[i]);
    if (x < 0) return i;
  }
  return weights.length - 1;
}

/** Validates & normalizes a user answer for collect_input. Returns null when invalid. */
export function validateInput(kind: NodeDataMap["collect_input"]["validation"], raw: string | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  switch (kind) {
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) ? v.toLowerCase() : null;
    case "phone": {
      const digits = v.replace(/[\s()-]/g, "");
      return /^\+?\d{6,15}$/.test(digits) ? digits : null;
    }
    case "number": {
      const n = Number(v.replace(",", "."));
      return Number.isFinite(n) ? String(n) : null;
    }
    default:
      return v.slice(0, 1000);
  }
}

/** Normalizes a value for a typed custom field. Returns null when the value doesn't fit the type. */
export function coerceFieldValue(type: string, value: string, options: string[] = []): string | null {
  const v = value.trim();
  if (v === "") return "";
  switch (type) {
    case "number": {
      const n = Number(v.replace(",", "."));
      return Number.isFinite(n) ? String(n) : null;
    }
    case "date":
      return Number.isNaN(Date.parse(v)) ? null : new Date(v).toISOString().slice(0, 10);
    case "boolean":
      if (["1", "true", "ano", "yes"].includes(v.toLowerCase())) return "true";
      if (["0", "false", "ne", "no"].includes(v.toLowerCase())) return "false";
      return null;
    case "select":
      return options.includes(v) ? v : null;
    default:
      return v.slice(0, 2000);
  }
}
