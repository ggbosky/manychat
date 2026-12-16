/** Builds the flow behind the "comment → DM" wizard (opening DM, optional follow gate, final DM with link). */
import type { Flow, FlowEdge, FlowNode } from "./flow";

export interface CommentDmConfig {
  openingText: string;
  openingButton: string;
  followGate: boolean;
  followText: string;
  followButton: string;
  retryText: string;
  finalText: string;
  finalButton: string;
  url: string;
}

export const DEFAULT_COMMENT_DM: CommentDmConfig = {
  openingText: "Ahoj {{first_name|}}, díky za komentář! 🎁 Máme pro tebe malou odměnu. Klikni na tlačítko níže pro další krok.",
  openingButton: "Klikni zde! ✅",
  followGate: true,
  followText: "Už to skoro máš! Než ti odměnu pošleme, nezapomeň nás prosím sledovat 😊 Pak klikni na tlačítko níže.",
  followButton: "Už sleduji ✅",
  retryText: "Zatím tě mezi sledujícími nevidím 🙈 Zkontroluj, že nás sleduješ, a zkus to znovu.",
  finalText: "Super, dostal ses až sem! 😎 Tady je tvůj odkaz.",
  finalButton: "Otevřít 🛒",
  url: "https://",
};

export function buildCommentDmFlow(c: CommentDmConfig): Flow {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  let n = 0;
  const node = (id: string, type: FlowNode["type"], x: number, y: number, data: any) => nodes.push({ id, type, position: { x, y }, data } as FlowNode);
  const edge = (source: string, target: string, sourceHandle: string = "out") => edges.push({ id: `e${++n}`, source, sourceHandle, target });
  const cond = { match: "all", rules: [{ type: "follows_account" }] };

  node("start", "start", 0, 120, {});
  node("open", "send_message", 260, 100, { text: c.openingText, quick_replies: [{ title: c.openingButton }] });
  edge("start", "open");
  if (c.followGate) {
    node("cond", "condition", 560, 100, cond);
    node("follow", "send_message", 840, 260, { text: c.followText, quick_replies: [{ title: c.followButton }] });
    node("cond2", "condition", 1140, 260, cond);
    node("retry", "send_message", 1420, 400, { text: c.retryText, quick_replies: [{ title: "Zkusit znovu" }] });
    node("cond3", "condition", 1700, 400, cond);
    node("final", "send_link", 1420, 100, { title: "", body: c.finalText, url: c.url.trim(), button_title: c.finalButton });
    node("end", "end", 1980, 240, {});
    edge("open", "cond", "qr0");
    edge("cond", "final", "true");
    edge("cond", "follow", "false");
    edge("follow", "cond2", "qr0");
    edge("cond2", "final", "true");
    edge("cond2", "retry", "false");
    edge("retry", "cond3", "qr0");
    edge("cond3", "final", "true");
    edge("cond3", "end", "false");
    edge("final", "end");
  } else {
    node("final", "send_link", 560, 100, { title: "", body: c.finalText, url: c.url.trim(), button_title: c.finalButton });
    node("end", "end", 840, 120, {});
    edge("open", "final", "qr0");
    edge("final", "end");
  }
  return { nodes, edges };
}
