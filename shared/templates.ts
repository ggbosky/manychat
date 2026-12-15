import type { Flow, FlowEdge, FlowNode } from "./flow";
import type { TriggerConfigMap, TriggerType } from "./triggers";

/**
 * Automation templates. Tag and field references use placeholders ("@tag:Name", "@field:key")
 * which the server resolves on install – missing tags/fields are created automatically.
 * Installed templates start as drafts so the user reviews texts/links before activation.
 */
export interface AutomationTemplate {
  id: string;
  name: string;
  description: string;
  category: "sales" | "engagement" | "support";
  flow: Flow;
  triggers: { type: TriggerType; name: string; config: TriggerConfigMap[TriggerType]; priority?: number }[];
  tags: { name: string; color: string }[];
  fields: { key: string; name: string; type: "text" | "number" | "date" | "boolean" | "select" }[];
}

let y = 0;
const n = (id: string, type: FlowNode["type"], data: object, x = 0): FlowNode => {
  y += 140;
  return { id, type, position: { x, y }, data } as FlowNode;
};
const e = (source: string, target: string, sourceHandle = "out"): FlowEdge => ({
  id: `${source}-${sourceHandle}-${target}`,
  source,
  sourceHandle,
  target,
});
const start = (): FlowNode => {
  y = 0;
  return { id: "start", type: "start", position: { x: 0, y: 0 }, data: {} };
};
const kw = (keywords: string[], match: "exact" | "word" = "word") => ({ keywords, match, case_sensitive: false });

export const TEMPLATES: AutomationTemplate[] = [
  {
    id: "pricing",
    name: "Automatické zaslání ceníku",
    description: "Na klíčové slovo CENÍK pošle odkaz na ceník a označí kontakt jako zájemce.",
    category: "sales",
    flow: {
      nodes: [
        start(),
        n("msg", "send_message", {
          text: "Ahoj {{first_name|}}! Děkujeme za zájem. Tady najdeš náš aktuální ceník 👇",
        }),
        n("link", "send_link", {
          title: "Aktuální ceník",
          subtitle: "Kompletní přehled služeb a cen",
          url: "https://example.com/cenik",
          button_title: "Zobrazit ceník",
        }),
        n("tag", "add_tag", { tag_id: "@tag:Zájemce" }),
        n("status", "set_status", { status: "lead" }),
      ],
      edges: [e("start", "msg"), e("msg", "link"), e("link", "tag"), e("tag", "status")],
    },
    triggers: [{ type: "keyword", name: "CENÍK", config: kw(["ceník", "ceny", "cenik"]) }],
    tags: [{ name: "Zájemce", color: "#8b5cf6" }],
    fields: [],
  },
  {
    id: "info",
    name: "Odpověď na klíčové slovo INFO",
    description: "Nabídne menu rychlých odpovědí a podle volby pokračuje.",
    category: "engagement",
    flow: {
      nodes: [
        start(),
        n("menu", "send_message", {
          text: "Ahoj! S čím ti můžu pomoct?",
          quick_replies: [{ title: "Ceník" }, { title: "Otevírací doba" }, { title: "Mluvit s člověkem" }],
        }),
        n("price", "send_message", { text: "Ceník najdeš tady: https://example.com/cenik" }, -320),
        n("hours", "send_message", { text: "Máme otevřeno Po–Pá 9:00–17:00." }, 0),
        n("human", "handoff", { message: "Dobře, předávám tě kolegovi. Ozveme se co nejdřív. 🙌" }, 320),
      ],
      edges: [e("start", "menu"), e("menu", "price", "qr0"), e("menu", "hours", "qr1"), e("menu", "human", "qr2")],
    },
    triggers: [{ type: "keyword", name: "INFO", config: kw(["info"], "exact") }],
    tags: [],
    fields: [],
  },
  {
    id: "comment",
    name: "Automatická reakce na komentář",
    description: "Na komentář „INFO“ odpoví veřejně a pošle soukromou zprávu s odkazem.",
    category: "engagement",
    flow: {
      nodes: [
        start(),
        n("dm", "send_message", {
          text: "Ahoj {{first_name|}}! Díky za komentář 🙏 Posílám slíbené info: https://example.com",
        }),
        n("tag", "add_tag", { tag_id: "@tag:Z komentáře" }),
      ],
      edges: [e("start", "dm"), e("dm", "tag")],
    },
    triggers: [
      {
        type: "comment",
        name: "Komentář INFO",
        config: {
          ...kw(["info"]),
          media_ids: [],
          public_replies: ["Posláno do zpráv! 📩", "Mrkni do DM 😉"],
          private_reply: true,
        },
      },
    ],
    tags: [{ name: "Z komentáře", color: "#06b6d4" }],
    fields: [],
  },
  {
    id: "welcome",
    name: "Uvítací zpráva",
    description: "Přivítá každého, kdo napíše poprvé.",
    category: "engagement",
    flow: {
      nodes: [
        start(),
        n("msg", "send_message", {
          text: "Ahoj {{first_name|}}, vítej! 👋 Díky za zprávu. Odpovíme co nejdřív – napiš INFO pro rychlé menu.",
        }),
        n("tag", "add_tag", { tag_id: "@tag:Nový zájemce" }),
      ],
      edges: [e("start", "msg"), e("msg", "tag")],
    },
    triggers: [{ type: "dm_any", name: "První zpráva", config: { only_first_message: true }, priority: 900 }],
    tags: [{ name: "Nový zájemce", color: "#22c55e" }],
    fields: [],
  },
  {
    id: "lead",
    name: "Získávání poptávek",
    description: "Zeptá se na e-mail a telefon, uloží je do polí a označí kontakt jako poptávku.",
    category: "sales",
    flow: {
      nodes: [
        start(),
        n("intro", "send_message", { text: "Super, rádi připravíme nabídku! Potřebujeme jen pár údajů." }),
        n("email", "collect_input", {
          question: "Jaký je tvůj e-mail?",
          field_id: "@field:email",
          validation: "email",
          retry_text: "Tohle nevypadá jako e-mail, zkus to prosím znovu.",
          max_retries: 2,
          timeout_hours: 12,
        }),
        n("phone", "collect_input", {
          question: "A telefon? (nepovinné – napiš „ne“, pokud nechceš)",
          field_id: "@field:phone",
          validation: "text",
          max_retries: 0,
          timeout_hours: 12,
        }),
        n("tag", "add_tag", { tag_id: "@tag:Poptávka" }),
        n("status", "set_status", { status: "lead" }),
        n("note", "add_note", { text: "Nová poptávka z Instagramu: {{field.email}}" }),
        n("thanks", "send_message", { text: "Děkujeme! Ozveme se ti do 24 hodin. 🙌" }),
      ],
      edges: [
        e("start", "intro"),
        e("intro", "email"),
        e("email", "phone"),
        e("phone", "tag"),
        e("tag", "status"),
        e("status", "note"),
        e("note", "thanks"),
      ],
    },
    triggers: [{ type: "keyword", name: "POPTÁVKA", config: kw(["poptávka", "nabídka", "objednat"]) }],
    tags: [{ name: "Poptávka", color: "#f59e0b" }],
    fields: [
      { key: "email", name: "E-mail", type: "text" },
      { key: "phone", name: "Telefon", type: "text" },
    ],
  },
  {
    id: "handoff",
    name: "Předání konverzace člověku",
    description: "Na slovo ČLOVĚK / OPERÁTOR pozastaví automatizace a předá konverzaci do Inboxu.",
    category: "support",
    flow: {
      nodes: [
        start(),
        n("tag", "add_tag", { tag_id: "@tag:Nezodpovězeno" }),
        n("handoff", "handoff", { message: "Rozumím, přepojuji tě na kolegu. Odpovíme co nejdřív. 🙂" }),
      ],
      edges: [e("start", "tag"), e("tag", "handoff")],
    },
    triggers: [{ type: "keyword", name: "Člověk", config: kw(["člověk", "operátor", "podpora"]), priority: 10 }],
    tags: [{ name: "Nezodpovězeno", color: "#ef4444" }],
    fields: [],
  },
  {
    id: "support",
    name: "Základní zákaznická podpora",
    description: "Menu podpory s odpověďmi na časté dotazy a předáním člověku.",
    category: "support",
    flow: {
      nodes: [
        start(),
        n("menu", "send_message", {
          text: "Ahoj {{first_name|}}! Jsem automatický asistent. Vyber téma:",
          quick_replies: [{ title: "Stav objednávky" }, { title: "Vrácení zboží" }, { title: "Jiný dotaz" }],
        }),
        n("order", "send_message", { text: "Stav objednávky ověříš zde: https://example.com/objednavky" }, -320),
        n("return", "send_message", { text: "Postup vrácení: https://example.com/vraceni" }, 0),
        n("other", "handoff", { message: "Předávám kolegovi z podpory, brzy se ozve." }, 320),
      ],
      edges: [e("start", "menu"), e("menu", "order", "qr0"), e("menu", "return", "qr1"), e("menu", "other", "qr2")],
    },
    triggers: [{ type: "keyword", name: "Podpora", config: kw(["pomoc", "help", "objednávka", "reklamace"]) }],
    tags: [],
    fields: [],
  },
];
