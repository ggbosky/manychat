/**
 * Flow definition shared by the automation engine (worker) and the visual editor (web).
 * A flow is a directed graph: one `start` node, action/condition nodes, and edges.
 * Edges leave a node through a named handle (`out`, `true`, `false`, `b0`, `qr1`, …).
 */

export type NodeType =
  | "start"
  | "send_message"
  | "send_media"
  | "send_link"
  | "add_tag"
  | "remove_tag"
  | "set_field"
  | "set_status"
  | "add_note"
  | "condition"
  | "wait"
  | "random_split"
  | "collect_input"
  | "handoff"
  | "start_automation"
  | "end";

export interface QuickReply {
  title: string;
}

export type ContactStatus = "new" | "lead" | "customer" | "inactive";
export const CONTACT_STATUSES: ContactStatus[] = ["new", "lead", "customer", "inactive"];

export type ConditionRule =
  | { type: "message_contains"; value: string; case_sensitive?: boolean }
  | { type: "has_tag"; tag_id: string }
  | { type: "not_has_tag"; tag_id: string }
  | { type: "field_is_set"; field_id: string }
  | { type: "field_compare"; field_id: string; op: "eq" | "neq" | "gt" | "lt" | "contains"; value: string }
  | { type: "contact_status"; status: ContactStatus }
  | { type: "is_new_contact" }
  /** Instagram: does the contact follow the business account (is_user_follow_business). */
  | { type: "follows_account" };

export interface NodeDataMap {
  start: Record<string, never>;
  send_message: { text: string; quick_replies?: QuickReply[] };
  send_media: { media_type: "image" | "video" | "audio"; url: string };
  /** `body` (long text, ≤640) switches to a text+button message; `title` is then optional. */
  send_link: { title: string; subtitle?: string; body?: string; url: string; button_title: string; image_url?: string };
  add_tag: { tag_id: string };
  remove_tag: { tag_id: string };
  set_field: { field_id: string; value: string };
  set_status: { status: ContactStatus };
  add_note: { text: string };
  condition: { match: "all" | "any"; rules: ConditionRule[] };
  wait: { amount: number; unit: "minutes" | "hours" | "days" };
  random_split: { weights: number[] };
  collect_input: {
    question: string;
    field_id: string;
    validation: "text" | "email" | "phone" | "number";
    retry_text?: string;
    max_retries?: number;
    timeout_hours?: number;
  };
  handoff: { message?: string };
  start_automation: { automation_id: string };
  end: Record<string, never>;
}

export interface FlowNode<T extends NodeType = NodeType> {
  id: string;
  type: T;
  position: { x: number; y: number };
  data: NodeDataMap[T];
}

export interface FlowEdge {
  id: string;
  source: string;
  sourceHandle?: string | null;
  target: string;
}

export interface Flow {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export const LIMITS = {
  /** Max nodes executed in a single run (loop guard). */
  maxStepsPerRun: 50,
  /** Max nesting of start_automation. */
  maxDepth: 3,
  /** Max runs started for one contact per minute (loop / spam guard). */
  maxRunsPerContactPerMinute: 10,
  /** Instagram text message limit (bytes in practice ~1000 chars). */
  maxTextLength: 1000,
  maxQuickReplies: 13,
  maxQuickReplyTitle: 20,
  maxWaitMs: 30 * 24 * 3600 * 1000,
  messagingWindowMs: 24 * 3600 * 1000,
} as const;

/** Output handles a node exposes; the editor renders exactly these. */
export function nodeOutputs(node: FlowNode): string[] {
  switch (node.type) {
    case "end":
    case "handoff":
    case "start_automation":
      return [];
    case "condition":
      return ["true", "false"];
    case "random_split":
      return (node.data as NodeDataMap["random_split"]).weights.map((_, i) => `b${i}`);
    case "send_message": {
      const qrs = (node.data as NodeDataMap["send_message"]).quick_replies ?? [];
      return ["out", ...qrs.map((_, i) => `qr${i}`)];
    }
    case "collect_input": {
      const d = node.data as NodeDataMap["collect_input"];
      return d.timeout_hours ? ["out", "invalid", "timeout"] : ["out", "invalid"];
    }
    default:
      return ["out"];
  }
}

export function defaultNodeData<T extends NodeType>(type: T): NodeDataMap[T] {
  const d: { [K in NodeType]: NodeDataMap[K] } = {
    start: {},
    send_message: { text: "" },
    send_media: { media_type: "image", url: "" },
    send_link: { title: "", url: "", button_title: "Otevřít" },
    add_tag: { tag_id: "" },
    remove_tag: { tag_id: "" },
    set_field: { field_id: "", value: "" },
    set_status: { status: "lead" },
    add_note: { text: "" },
    condition: { match: "all", rules: [] },
    wait: { amount: 10, unit: "minutes" },
    random_split: { weights: [50, 50] },
    collect_input: { question: "", field_id: "", validation: "text", max_retries: 1 },
    handoff: { message: "" },
    start_automation: { automation_id: "" },
    end: {},
  };
  return structuredClone(d[type]);
}

export function waitMs(data: NodeDataMap["wait"]): number {
  const mult = data.unit === "days" ? 86_400_000 : data.unit === "hours" ? 3_600_000 : 60_000;
  return Math.round(data.amount * mult);
}

export interface FlowIssue {
  nodeId?: string;
  severity: "error" | "warning";
  message: string;
}

export interface ValidationRefs {
  tagIds?: Set<string>;
  fieldIds?: Set<string>;
  automationIds?: Set<string>;
  selfId?: string;
}

const isHttpsUrl = (s: string) => /^https:\/\/[^\s]+$/i.test(s.trim());

/**
 * Validates a flow. Errors block activation; warnings are shown in the editor only.
 * Pure function – used by the editor (live feedback) and by the API (activation gate).
 */
export function validateFlow(flow: Flow, refs: ValidationRefs = {}): FlowIssue[] {
  const issues: FlowIssue[] = [];
  const err = (message: string, nodeId?: string) => issues.push({ severity: "error", message, nodeId });
  const warn = (message: string, nodeId?: string) => issues.push({ severity: "warning", message, nodeId });

  if (!Array.isArray(flow?.nodes) || !Array.isArray(flow?.edges)) {
    err("Neplatná struktura scénáře.");
    return issues;
  }
  const starts = flow.nodes.filter((n) => n.type === "start");
  if (starts.length !== 1) err("Scénář musí mít právě jeden startovní blok.");

  const ids = new Set<string>();
  for (const n of flow.nodes) {
    if (ids.has(n.id)) err(`Duplicitní ID bloku ${n.id}.`, n.id);
    ids.add(n.id);
  }

  const outgoing = new Map<string, FlowEdge[]>();
  for (const e of flow.edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) {
      err("Spojení vede na neexistující blok.");
      continue;
    }
    if (e.source === e.target) err("Blok nemůže být propojen sám se sebou.", e.source);
    const list = outgoing.get(e.source) ?? [];
    list.push(e);
    outgoing.set(e.source, list);
  }

  for (const n of flow.nodes) {
    const outs = nodeOutputs(n);
    const edges = outgoing.get(n.id) ?? [];
    const handles = new Map<string, number>();
    for (const e of edges) {
      const h = e.sourceHandle || "out";
      if (!outs.includes(h)) err("Spojení z neexistujícího výstupu bloku.", n.id);
      handles.set(h, (handles.get(h) ?? 0) + 1);
    }
    for (const [h, c] of handles) if (c > 1) err(`Výstup „${h}“ může mít jen jedno spojení.`, n.id);

    const d = n.data as never as Record<string, unknown>;
    switch (n.type) {
      case "start":
        if (!edges.length) err("Startovní blok není s ničím propojen.", n.id);
        break;
      case "send_message": {
        const data = n.data as NodeDataMap["send_message"];
        if (!data.text?.trim()) err("Zpráva nesmí být prázdná.", n.id);
        else if (data.text.length > LIMITS.maxTextLength) err(`Zpráva je delší než ${LIMITS.maxTextLength} znaků.`, n.id);
        const qrs = data.quick_replies ?? [];
        if (qrs.length > LIMITS.maxQuickReplies) err(`Maximálně ${LIMITS.maxQuickReplies} rychlých odpovědí.`, n.id);
        qrs.forEach((q, i) => {
          if (!q.title?.trim()) err(`Rychlá odpověď ${i + 1} nemá text.`, n.id);
          else if (q.title.length > LIMITS.maxQuickReplyTitle)
            err(`Rychlá odpověď „${q.title}“ je delší než ${LIMITS.maxQuickReplyTitle} znaků.`, n.id);
        });
        break;
      }
      case "send_media":
        if (!isHttpsUrl(String(d.url ?? ""))) err("Média musí mít veřejnou HTTPS adresu.", n.id);
        break;
      case "send_link": {
        const data = n.data as NodeDataMap["send_link"];
        if (data.body?.trim()) {
          if (data.body.length > 640) err("Text zprávy s tlačítkem může mít nejvýše 640 znaků.", n.id);
        } else if (!data.title?.trim()) err("Odkaz musí mít nadpis.", n.id);
        if (!isHttpsUrl(data.url ?? "")) err("Odkaz musí začínat https://.", n.id);
        if (!data.button_title?.trim()) err("Tlačítko odkazu musí mít text.", n.id);
        if (data.image_url && !isHttpsUrl(data.image_url)) err("Obrázek odkazu musí mít HTTPS adresu.", n.id);
        break;
      }
      case "add_tag":
      case "remove_tag": {
        const tagId = String(d.tag_id ?? "");
        if (!tagId) err("Vyberte štítek.", n.id);
        else if (refs.tagIds && !refs.tagIds.has(tagId)) err("Vybraný štítek už neexistuje.", n.id);
        break;
      }
      case "set_field": {
        const fieldId = String(d.field_id ?? "");
        if (!fieldId) err("Vyberte vlastní pole.", n.id);
        else if (refs.fieldIds && !refs.fieldIds.has(fieldId)) err("Vybrané pole už neexistuje.", n.id);
        break;
      }
      case "add_note":
        if (!String(d.text ?? "").trim()) err("Poznámka nesmí být prázdná.", n.id);
        break;
      case "condition": {
        const data = n.data as NodeDataMap["condition"];
        if (!data.rules?.length) err("Podmínka nemá žádné pravidlo.", n.id);
        for (const r of data.rules ?? []) {
          if ((r.type === "has_tag" || r.type === "not_has_tag") && refs.tagIds && !refs.tagIds.has(r.tag_id))
            err("Podmínka odkazuje na neexistující štítek.", n.id);
          if ((r.type === "field_is_set" || r.type === "field_compare") && refs.fieldIds && !refs.fieldIds.has(r.field_id))
            err("Podmínka odkazuje na neexistující pole.", n.id);
          if (r.type === "message_contains" && !r.value.trim()) err("Podmínka „zpráva obsahuje“ je prázdná.", n.id);
        }
        if (!edges.length) warn("Podmínka nemá napojenou žádnou větev.", n.id);
        break;
      }
      case "wait": {
        const data = n.data as NodeDataMap["wait"];
        const ms = waitMs(data);
        if (!(data.amount > 0)) err("Čekání musí být delší než 0.", n.id);
        else if (ms > LIMITS.maxWaitMs) err("Čekání může být maximálně 30 dní.", n.id);
        else if (ms >= LIMITS.messagingWindowMs)
          warn("Čekání ≥ 24 h: Instagram po 24 h od poslední zprávy uživatele nedovolí automatickou zprávu.", n.id);
        break;
      }
      case "random_split": {
        const data = n.data as NodeDataMap["random_split"];
        if (data.weights.length < 2 || data.weights.length > 5) err("Náhodné rozdělení potřebuje 2–5 větví.", n.id);
        if (data.weights.some((w) => !(w > 0))) err("Váhy větví musí být kladné.", n.id);
        break;
      }
      case "collect_input": {
        const data = n.data as NodeDataMap["collect_input"];
        if (!data.question?.trim()) err("Otázka nesmí být prázdná.", n.id);
        if (!data.field_id) err("Vyberte pole, kam se odpověď uloží.", n.id);
        else if (refs.fieldIds && !refs.fieldIds.has(data.field_id)) err("Vybrané pole už neexistuje.", n.id);
        if (data.timeout_hours !== undefined && data.timeout_hours > 23)
          warn("Časový limit nad 23 h: po vypršení už nemusí být možné uživateli napsat.", n.id);
        break;
      }
      case "start_automation": {
        const target = String(d.automation_id ?? "");
        if (!target) err("Vyberte automatizaci, která se má spustit.", n.id);
        else if (refs.selfId && target === refs.selfId) err("Automatizace nemůže spustit sama sebe.", n.id);
        else if (refs.automationIds && !refs.automationIds.has(target)) err("Cílová automatizace neexistuje.", n.id);
        break;
      }
    }
  }

  // Cycle detection: cycles without a wait/collect_input are infinite loops.
  const byId = new Map(flow.nodes.map((n) => [n.id, n]));
  const state = new Map<string, 1 | 2>();
  let cycle = false;
  const visit = (id: string) => {
    if (cycle) return;
    state.set(id, 1);
    for (const e of outgoing.get(id) ?? []) {
      const t = byId.get(e.target);
      if (!t || t.type === "wait" || t.type === "collect_input") continue;
      const s = state.get(e.target);
      if (s === 1) {
        cycle = true;
        return;
      }
      if (!s) visit(e.target);
    }
    state.set(id, 2);
  };
  for (const n of flow.nodes) if (!state.has(n.id)) visit(n.id);
  if (cycle) err("Scénář obsahuje smyčku bez čekání – hrozí nekonečné opakování.");

  // Unreachable nodes
  if (starts.length === 1) {
    const reach = new Set<string>([starts[0].id]);
    const stack = [starts[0].id];
    while (stack.length) {
      const id = stack.pop()!;
      for (const e of outgoing.get(id) ?? []) if (!reach.has(e.target)) (reach.add(e.target), stack.push(e.target));
    }
    for (const n of flow.nodes) if (!reach.has(n.id)) warn("Blok není dosažitelný ze startu.", n.id);
  }
  return issues;
}

export const hasErrors = (issues: FlowIssue[]) => issues.some((i) => i.severity === "error");

export function emptyFlow(): Flow {
  return { nodes: [{ id: "start", type: "start", position: { x: 0, y: 0 }, data: {} }], edges: [] };
}
