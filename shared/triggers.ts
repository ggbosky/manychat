/** Trigger definitions and keyword matching – shared by engine and UI. */

export type TriggerType = "keyword" | "dm_any" | "comment" | "story_reply" | "story_mention";
export type MatchMode = "exact" | "contains" | "starts_with" | "word";

export interface KeywordMatchConfig {
  keywords: string[];
  match: MatchMode;
  case_sensitive: boolean;
}

export interface TriggerConfigMap {
  keyword: KeywordMatchConfig;
  dm_any: { only_first_message: boolean };
  comment: KeywordMatchConfig & {
    /** Empty = all posts. */
    media_ids: string[];
    /** Public replies under the comment (one is picked at random). Empty = no public reply. */
    public_replies: string[];
    /** First message of the flow is delivered as a private reply to the comment. */
    private_reply: boolean;
  };
  story_reply: KeywordMatchConfig;
  story_mention: Record<string, never>;
}

export interface TriggerInfo {
  type: TriggerType;
  label: string;
  description: string;
  api: "supported" | "limited";
  apiNote: string;
}

/** What the official Instagram API actually supports (see docs/ANALYZA.md). */
export const TRIGGER_CATALOG: TriggerInfo[] = [
  {
    type: "keyword",
    label: "Klíčové slovo v DM",
    description: "Uživatel napíše zprávu s klíčovým slovem nebo frází.",
    api: "supported",
    apiNote: "Webhook messages – oficiálně podporováno.",
  },
  {
    type: "dm_any",
    label: "Jakákoli DM",
    description: "Výchozí odpověď, když žádné jiné pravidlo nesedí (nebo jen první zpráva).",
    api: "supported",
    apiNote: "Webhook messages – oficiálně podporováno.",
  },
  {
    type: "comment",
    label: "Komentář pod příspěvkem",
    description: "Uživatel okomentuje příspěvek nebo reel.",
    api: "limited",
    apiNote:
      "Vyžaduje Advanced Access (App Review). Soukromá odpověď: jen 1 zpráva na komentář do 7 dnů; další až po reakci uživatele.",
  },
  {
    type: "story_reply",
    label: "Odpověď na Story",
    description: "Uživatel odpoví na vaši Story zprávou.",
    api: "supported",
    apiNote: "DM s reply_to.story. GIFy a nálepky webhook nepodporuje.",
  },
  {
    type: "story_mention",
    label: "Zmínka ve Story",
    description: "Uživatel vás označí ve své Story.",
    api: "limited",
    apiNote: "Soukromé účty pošlou událost jen pokud je sledujete.",
  },
];

export function defaultTriggerConfig<T extends TriggerType>(type: T): TriggerConfigMap[T] {
  const kw: KeywordMatchConfig = { keywords: [], match: "word", case_sensitive: false };
  const d: { [K in TriggerType]: TriggerConfigMap[K] } = {
    keyword: kw,
    dm_any: { only_first_message: false },
    comment: { ...kw, media_ids: [], public_replies: [], private_reply: true },
    story_reply: kw,
    story_mention: {},
  };
  return structuredClone(d[type]);
}

/** Removes diacritics so "ceník" matches "CENIK" when case-insensitive. */
function fold(s: string, caseSensitive: boolean): string {
  const base = s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  return caseSensitive ? base : base.toLowerCase();
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Returns the keyword that matched, or null. Empty keyword list matches everything. */
export function matchKeywords(text: string | undefined | null, cfg: KeywordMatchConfig): string | null | true {
  const keywords = (cfg.keywords ?? []).map((k) => k.trim()).filter(Boolean);
  if (!keywords.length) return true;
  if (!text) return null;
  const t = fold(text, cfg.case_sensitive);
  for (const raw of keywords) {
    const k = fold(raw, cfg.case_sensitive);
    if (!k) continue;
    switch (cfg.match) {
      case "exact":
        if (t === k || t.replace(/[!?.,]+$/u, "") === k) return raw;
        break;
      case "contains":
        if (t.includes(k)) return raw;
        break;
      case "starts_with":
        if (t.startsWith(k)) return raw;
        break;
      case "word": {
        // Whole-word / whole-phrase match using unicode-aware boundaries.
        const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegex(k)}($|[^\\p{L}\\p{N}])`, cfg.case_sensitive ? "u" : "iu");
        if (re.test(t)) return raw;
        break;
      }
    }
  }
  return null;
}

export const MATCH_MODE_LABELS: Record<MatchMode, string> = {
  exact: "Přesná shoda",
  word: "Obsahuje slovo / frázi",
  contains: "Částečná shoda (kdekoli)",
  starts_with: "Začíná na",
};
