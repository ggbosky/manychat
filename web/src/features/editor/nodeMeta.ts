import {
  CircleStop, Clock, Flag, GitBranch, Hand, Image, Link2, MessageSquare, PenLine, Play, Shuffle, StickyNote, Tag, TagIcon, TextCursorInput, UserCog, type LucideIcon,
} from "lucide-react";
import type { FlowNode, NodeDataMap, NodeType } from "@shared/flow";
import { STATUS_LABELS } from "@/lib/format";

export interface NodeMeta {
  label: string;
  icon: LucideIcon;
  color: string;
  group: "trigger" | "action" | "condition" | "flow";
  description: string;
}

export const NODE_META: Record<NodeType, NodeMeta> = {
  start: { label: "Start", icon: Play, color: "#22c55e", group: "trigger", description: "Začátek scénáře – sem vedou spouštěče." },
  send_message: { label: "Odeslat zprávu", icon: MessageSquare, color: "#7c6cf6", group: "action", description: "Text, volitelně s rychlými odpověďmi." },
  send_link: { label: "Odeslat odkaz", icon: Link2, color: "#7c6cf6", group: "action", description: "Karta s nadpisem a tlačítkem." },
  send_media: { label: "Odeslat médium", icon: Image, color: "#7c6cf6", group: "action", description: "Obrázek, video nebo audio z URL." },
  collect_input: { label: "Zeptat se", icon: TextCursorInput, color: "#7c6cf6", group: "action", description: "Položí otázku a uloží odpověď do pole." },
  add_tag: { label: "Přidat štítek", icon: Tag, color: "#06b6d4", group: "action", description: "Označí kontakt štítkem." },
  remove_tag: { label: "Odebrat štítek", icon: TagIcon, color: "#06b6d4", group: "action", description: "Odebere štítek z kontaktu." },
  set_field: { label: "Uložit do pole", icon: PenLine, color: "#06b6d4", group: "action", description: "Nastaví hodnotu vlastního pole." },
  set_status: { label: "Změnit stav", icon: UserCog, color: "#06b6d4", group: "action", description: "Změní stav kontaktu (zájemce, zákazník…)." },
  add_note: { label: "Interní poznámka", icon: StickyNote, color: "#06b6d4", group: "action", description: "Přidá poznámku ke kontaktu." },
  handoff: { label: "Předat člověku", icon: Hand, color: "#f59e0b", group: "action", description: "Pozastaví automatizace a předá konverzaci do Inboxu." },
  start_automation: { label: "Spustit automatizaci", icon: Flag, color: "#f59e0b", group: "flow", description: "Pokračuje jinou automatizací." },
  condition: { label: "Podmínka (IF/ELSE)", icon: GitBranch, color: "#ec4899", group: "condition", description: "Větvení podle zprávy, štítků nebo polí." },
  wait: { label: "Čekání", icon: Clock, color: "#64748b", group: "flow", description: "Pozdrží pokračování o zvolený čas." },
  random_split: { label: "Náhodné rozdělení", icon: Shuffle, color: "#64748b", group: "flow", description: "A/B test – rozdělí kontakty podle vah." },
  end: { label: "Konec", icon: CircleStop, color: "#64748b", group: "flow", description: "Ukončí scénář." },
};

export const PALETTE: { title: string; types: NodeType[] }[] = [
  { title: "Zprávy", types: ["send_message", "send_link", "send_media", "collect_input"] },
  { title: "Kontakt", types: ["add_tag", "remove_tag", "set_field", "set_status", "add_note"] },
  { title: "Podmínky", types: ["condition"] },
  { title: "Řízení průběhu", types: ["wait", "random_split", "handoff", "start_automation", "end"] },
];

export interface Lookups {
  tags: Map<string, { name: string; color: string }>;
  fields: Map<string, { name: string; key: string; type: string; options: string[] }>;
  automations: Map<string, string>;
}

const UNITS = { minutes: "min", hours: "h", days: "dní" };

/** One-line human summary shown on the node card. */
export function nodeSummary(n: FlowNode, l: Lookups): string {
  const d = n.data as any;
  switch (n.type) {
    case "send_message":
      return d.text?.trim() || "Prázdná zpráva";
    case "send_link":
      return d.title ? `${d.title} → ${d.url || "?"}` : "Nevyplněný odkaz";
    case "send_media":
      return d.url ? `${d.media_type}: ${d.url}` : "Chybí URL";
    case "collect_input":
      return d.question ? `${d.question} → ${l.fields.get(d.field_id)?.name ?? "?"}` : "Nevyplněná otázka";
    case "add_tag":
    case "remove_tag":
      return l.tags.get(d.tag_id)?.name ?? "Vyberte štítek";
    case "set_field":
      return l.fields.get(d.field_id) ? `${l.fields.get(d.field_id)!.name} = ${d.value || "∅"}` : "Vyberte pole";
    case "set_status":
      return STATUS_LABELS[d.status] ?? d.status;
    case "add_note":
      return d.text || "Prázdná poznámka";
    case "condition":
      return `${(d as NodeDataMap["condition"]).rules.length} pravidel · ${d.match === "any" ? "kterékoli" : "všechna"}`;
    case "wait":
      return `${d.amount} ${UNITS[d.unit as keyof typeof UNITS]}`;
    case "random_split":
      return (d.weights as number[]).map((w, i) => `${String.fromCharCode(65 + i)} ${w}`).join(" · ");
    case "handoff":
      return d.message || "Bez zprávy";
    case "start_automation":
      return l.automations.get(d.automation_id) ?? "Vyberte automatizaci";
    case "start":
      return "Spouštěče nastavíte vpravo";
    default:
      return "";
  }
}

/** Labels for output handles. */
export function handleLabel(n: FlowNode, handle: string): string {
  if (handle === "true") return "Ano";
  if (handle === "false") return "Ne";
  if (handle === "invalid") return "Neplatná";
  if (handle === "timeout") return "Bez odpovědi";
  if (handle.startsWith("b")) {
    const i = Number(handle.slice(1));
    return `${String.fromCharCode(65 + i)} (${(n.data as any).weights?.[i] ?? 0})`;
  }
  if (handle.startsWith("qr")) return (n.data as any).quick_replies?.[Number(handle.slice(2))]?.title || `Tlačítko ${Number(handle.slice(2)) + 1}`;
  return "";
}
