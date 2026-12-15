/**
 * Minimal i18n layer. Czech is the default and only complete language in v1; the structure lets
 * an English dictionary be added later (see README). Missing keys fall back to Czech.
 */
const cs = {
  "nav.dashboard": "Přehled",
  "nav.inbox": "Inbox",
  "nav.automations": "Automatizace",
  "nav.keywords": "Klíčová slova",
  "nav.comments": "Komentáře",
  "nav.stories": "Stories",
  "nav.templates": "Šablony",
  "nav.contacts": "Kontakty",
  "nav.tags": "Štítky",
  "nav.fields": "Vlastní pole",
  "nav.analytics": "Analytika",
  "nav.logs": "Systémové logy",
  "nav.simulator": "Simulátor",
  "nav.accounts": "Připojené účty",
  "nav.integrations": "Integrace",
  "nav.settings": "Nastavení",
  "nav.group.automation": "Automatizace",
  "nav.group.crm": "CRM",
  "nav.group.insights": "Přehledy",
  "nav.group.system": "Systém",
  "common.save": "Uložit",
  "common.cancel": "Zrušit",
  "common.delete": "Smazat",
  "common.create": "Vytvořit",
  "common.edit": "Upravit",
  "common.search": "Hledat…",
  "common.loading": "Načítání…",
  "common.retry": "Zkusit znovu",
} as const;

export type I18nKey = keyof typeof cs;
export const LANGUAGES = [
  { code: "cs", label: "Čeština", available: true },
  { code: "en", label: "English (připravuje se)", available: false },
];

const dictionaries: Record<string, Partial<Record<I18nKey, string>>> = { cs };
let lang = "cs";
export const setLanguage = (l: string) => (lang = dictionaries[l] ? l : "cs");
export const t = (key: I18nKey): string => dictionaries[lang]?.[key] ?? cs[key];
