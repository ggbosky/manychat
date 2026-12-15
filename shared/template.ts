/**
 * Message variables: {{name}}, {{first_name}}, {{username}}, {{message}}, {{field.<key>}}.
 * Unknown variables render as empty string; `{{name|fallback}}` provides a default.
 */
export interface TemplateVars {
  name?: string | null;
  username?: string | null;
  message?: string | null;
  fields?: Record<string, string | null | undefined>;
}

export const TEMPLATE_VARIABLES = [
  { token: "{{first_name|}}", label: "Křestní jméno" },
  { token: "{{name|}}", label: "Celé jméno" },
  { token: "{{username}}", label: "Uživatelské jméno" },
  { token: "{{message}}", label: "Poslední zpráva" },
];

const EMPTY = "\u0000";

export function renderTemplate(text: string, vars: TemplateVars): string {
  const out = text.replace(/\{\{\s*([a-zA-Z_][\w.]*)\s*(?:\|([^}]*))?\}\}/g, (_m, key: string, fallback?: string) => {
    let v: string | null | undefined;
    if (key === "name") v = vars.name;
    else if (key === "first_name") v = vars.name?.trim().split(/\s+/)[0];
    else if (key === "username") v = vars.username;
    else if (key === "message") v = vars.message;
    else if (key.startsWith("field.")) v = vars.fields?.[key.slice(6)];
    const s = v == null ? "" : String(v);
    return s || (fallback ?? "").trim() || EMPTY;
  });
  // An empty variable must not leave a gap before punctuation ("Ahoj {{first_name|}}!" → "Ahoj!").
  return out.replace(/ \u0000+(?=[!?.,:;])/g, "").replace(/\u0000/g, "");
}
