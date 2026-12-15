const tz = () => {
  try {
    return localStorage.getItem("fd-tz") || Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
};

export const fmtNumber = (n: number | null | undefined) => (n == null ? "–" : new Intl.NumberFormat("cs-CZ").format(n));
export const fmtPercent = (n: number | null | undefined) => (n == null ? "–" : `${(n * 100).toLocaleString("cs-CZ", { maximumFractionDigits: 1 })} %`);

export function fmtDateTime(t: number | null | undefined) {
  if (!t) return "–";
  return new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeStyle: "short", timeZone: tz() }).format(t);
}
export function fmtDate(t: number | null | undefined) {
  if (!t) return "–";
  return new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeZone: tz() }).format(t);
}
export function fmtTime(t: number) {
  return new Intl.DateTimeFormat("cs-CZ", { timeStyle: "short", timeZone: tz() }).format(t);
}

export function fmtRelative(t: number | null | undefined) {
  if (!t) return "–";
  const diff = Date.now() - t;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("cs", { numeric: "auto" });
  const sign = diff > 0 ? -1 : 1;
  if (abs < 60_000) return diff > 0 ? "právě teď" : "za chvíli";
  if (abs < 3_600_000) return rtf.format(sign * Math.round(abs / 60_000), "minute");
  if (abs < 86_400_000) return rtf.format(sign * Math.round(abs / 3_600_000), "hour");
  if (abs < 7 * 86_400_000) return rtf.format(sign * Math.round(abs / 86_400_000), "day");
  return fmtDate(t);
}

export const contactLabel = (c: { username?: string | null; name?: string | null; external_id?: string }) =>
  c.username ? `@${c.username}` : c.name || (c.external_id ? `ID ${c.external_id.slice(-6)}` : "Neznámý kontakt");

export const STATUS_LABELS: Record<string, string> = { new: "Nový", lead: "Zájemce", customer: "Zákazník", inactive: "Neaktivní" };

/** Labels and badge tones for automation run states. */
const RUN_STATUS: Record<string, { label: string; tone: "success" | "danger" | "warning" | "accent" | "neutral" }> = {
  completed: { label: "Dokončeno", tone: "success" },
  failed: { label: "Chyba", tone: "danger" },
  running: { label: "Běží", tone: "accent" },
  waiting: { label: "Čeká", tone: "warning" },
  waiting_input: { label: "Čeká na odpověď", tone: "warning" },
  retrying: { label: "Opakuje se", tone: "warning" },
  cancelled: { label: "Zrušeno", tone: "neutral" },
};
export const runStatus = (s: string) => RUN_STATUS[s] ?? { label: s, tone: "neutral" as const };
