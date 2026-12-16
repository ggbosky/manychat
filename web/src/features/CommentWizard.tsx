import { useQuery } from "@tanstack/react-query";
import { Heart, MessageCircle, Plus, Send, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { buildCommentDmFlow, DEFAULT_COMMENT_DM, type CommentDmConfig } from "@shared/commentFlow";
import { Badge, Button, Field, Input, Select, Switch, Tabs, Textarea } from "@/components/ui";
import { Drawer } from "@/components/ui/overlay";
import { aApi } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { KeywordInput, MediaPicker } from "./TriggerEditor";

const DEFAULT_REPLIES = ["Dobře ty! Ve zprávách máš malou odměnu 🎁", "Ano správně! Mrkni do zpráv! 😎", "Přesně tak! Mrkni do zpráv, něco tam na tebe čeká 👀"];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold">{title}</h3>
      <div className="space-y-3 rounded-xl bg-surface-2 p-4">{children}</div>
    </section>
  );
}

function Counter({ value, max }: { value: string; max: number }) {
  return <div className={`text-right text-[11px] ${value.length > max ? "text-danger" : "text-muted"}`}>{value.length}/{max}</div>;
}

function Phone({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-[300px] rounded-[2.2rem] border-[6px] border-[#1c2233] bg-[#0b0f1a] p-2 shadow-xl">
      <div className="mx-auto mb-2 h-1.5 w-16 rounded-full bg-[#1c2233]" />
      <div className="h-[520px] overflow-y-auto rounded-2xl bg-black text-white [scrollbar-width:thin]">{children}</div>
    </div>
  );
}

function Bubble({ children, mine, button }: { children: React.ReactNode; mine?: boolean; button?: string }) {
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className="max-w-[85%] space-y-1">
        <div className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-[12px] leading-snug ${mine ? "bg-[#3797f0]" : "bg-[#262626]"}`}>{children}</div>
        {button && <div className="rounded-full border border-[#3797f0] px-3 py-1 text-center text-[12px] font-medium text-[#3797f0]">{button}</div>}
      </div>
    </div>
  );
}

export function CommentWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { account } = useSession();
  const nav = useNavigate();
  const { run, pending } = useAction();
  const [name, setName] = useState("Automatické DM z komentářů");
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [replies, setReplies] = useState<string[]>(DEFAULT_REPLIES);
  const [dm, setDm] = useState<CommentDmConfig>(DEFAULT_COMMENT_DM);
  const [tab, setTab] = useState<"post" | "comments" | "dm">("post");
  const [scope, setScope] = useState<"all" | "one">("one");
  const set = (p: Partial<CommentDmConfig>) => setDm((d) => ({ ...d, ...p }));

  const media = useQuery({ queryKey: ["a", account?.id, "/media"], queryFn: () => aApi<any>("/media"), enabled: open, retry: false });
  const picked = (media.data?.media ?? []).find((m: any) => m.id === mediaIds[0]);

  const urlOk = /^https:\/\/[^\s]+\.[^\s]+$/i.test(dm.url.trim());
  const tooLong = [dm.openingText, dm.followText, dm.retryText, dm.finalText].some((t) => t.length > 640);
  const btnTooLong = [dm.openingButton, dm.followButton, dm.finalButton].some((t) => t.length > 20 || !t.trim());
  const problem = !name.trim()
    ? "Zadejte název."
    : scope === "one" && !mediaIds.length
      ? "Vyberte příspěvek (nebo zvolte všechny příspěvky)."
      : !urlOk
        ? "Odkaz musí začínat https://."
        : tooLong
          ? "Některá zpráva je delší než 640 znaků."
          : btnTooLong
            ? "Text tlačítka musí být vyplněný a může mít nejvýše 20 znaků."
            : !dm.openingText.trim() || !dm.finalText.trim() || (dm.followGate && !dm.followText.trim())
              ? "Vyplňte texty zpráv."
              : "";

  const save = async (activate: boolean) => {
    const id = await run(
      "wizard",
      async () => {
        const { id } = await aApi<{ id: string }>("/automations", { body: { name: name.trim(), description: "Komentář → DM (průvodce)", flow: buildCommentDmFlow(dm) } });
        await aApi("/triggers", {
          body: {
            automation_id: id,
            type: "comment",
            name: name.trim(),
            config: {
              keywords,
              match: "word",
              case_sensitive: false,
              media_ids: scope === "one" ? mediaIds : [],
              public_replies: replies.map((r) => r.trim()).filter(Boolean),
              private_reply: true,
            },
          },
        });
        if (activate) await aApi(`/automations/${id}/activate`, { body: {} });
        return id;
      },
      { success: activate ? "Automatizace je zapnutá." : "Uloženo jako koncept." },
    );
    if (id) {
      onClose();
      nav(`/automations/${id}`);
    }
  };

  const sampleComment = keywords[0] ?? "chci";
  return (
    <Drawer open={open} onClose={onClose} width={1180}>
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <div>
          <div className="text-sm font-semibold">Nové DM z komentářů</div>
          <div className="text-xs text-muted">Průvodce vytvoří automatizaci i spouštěč. Vše půjde dál upravit ve vizuálním editoru.</div>
        </div>
        <button onClick={onClose} aria-label="Zavřít" className="rounded-md p-1.5 hover:bg-surface-2"><X className="size-4" /></button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,480px)_1fr]">
        <div className="space-y-6 overflow-y-auto border-r border-line p-5">
          <Field label="Název automatizace"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></Field>

          <Section title="Když někdo okomentuje">
            <Select value={scope} onChange={(e) => setScope(e.target.value as any)}>
              <option value="one">konkrétní příspěvek nebo reel</option>
              <option value="all">kterýkoli příspěvek</option>
            </Select>
            {scope === "one" && <MediaPicker value={mediaIds.slice(0, 1)} onChange={(v) => setMediaIds(v.slice(-1))} />}
          </Section>

          <Section title="A komentář obsahuje">
            <KeywordInput value={keywords} onChange={setKeywords} placeholder="konkrétní slova (nebo nechte prázdné = jakýkoli komentář)" />
            <p className="text-xs text-muted">Hledá se celé slovo bez ohledu na velikost písmen a diakritiku. Prázdné = reaguje na každý komentář.</p>
          </Section>

          <Section title="Odpovědět veřejně pod komentářem">
            {replies.map((r, i) => (
              <div key={i} className="flex gap-2">
                <Input value={r} maxLength={300} onChange={(e) => setReplies(replies.map((x, j) => (j === i ? e.target.value : x)))} />
                <button className="text-muted hover:text-danger" aria-label="Odebrat" onClick={() => setReplies(replies.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>
              </div>
            ))}
            {replies.length < 10 && <Button size="sm" variant="ghost" onClick={() => setReplies([...replies, ""])}><Plus className="size-4" />Přidat variantu</Button>}
            <p className="text-xs text-muted">Pod komentář se vždy napíše jedna náhodně vybraná varianta. Více variant = méně „spamové“ chování. Prázdný seznam = bez veřejné odpovědi.</p>
          </Section>

          <Section title="Uživatel dostane úvodní DM">
            <Textarea rows={5} value={dm.openingText} onChange={(e) => set({ openingText: e.target.value })} />
            <Counter value={dm.openingText} max={640} />
            <Field label="Text tlačítka"><Input value={dm.openingButton} maxLength={20} onChange={(e) => set({ openingButton: e.target.value })} /></Field>
            <p className="text-xs text-muted">Proměnné: <code>{"{{first_name|}}"}</code>, <code>{"{{username}}"}</code>.</p>
          </Section>

          <Section title="Požádat o sledování před odkazem">
            <div className="flex items-center gap-3 text-sm"><Switch checked={dm.followGate} onChange={(v) => set({ followGate: v })} label="Zapnout kontrolu sledování" />Zapnout kontrolu sledování</div>
            {dm.followGate && (
              <>
                <Textarea rows={3} value={dm.followText} onChange={(e) => set({ followText: e.target.value })} />
                <Counter value={dm.followText} max={640} />
                <Field label="Tlačítko „už sleduji“"><Input value={dm.followButton} maxLength={20} onChange={(e) => set({ followButton: e.target.value })} /></Field>
                <Field label="Když stále nesleduje"><Textarea rows={2} value={dm.retryText} onChange={(e) => set({ retryText: e.target.value })} /></Field>
                <p className="text-xs text-muted">Sledování se ověřuje přímo přes Instagram API (<code>is_user_follow_business</code>). Po druhém neúspěchu se konverzace ukončí.</p>
              </>
            )}
          </Section>

          <Section title="A potom dostane DM s odkazem">
            <Textarea rows={5} value={dm.finalText} onChange={(e) => set({ finalText: e.target.value })} />
            <Counter value={dm.finalText} max={640} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="Text tlačítka"><Input value={dm.finalButton} maxLength={20} onChange={(e) => set({ finalButton: e.target.value })} /></Field>
              <Field label="Odkaz (https://)" error={dm.url.length > 8 && !urlOk ? "Neplatná adresa" : undefined}><Input value={dm.url} onChange={(e) => set({ url: e.target.value })} /></Field>
            </div>
          </Section>
        </div>

        <div className="hidden flex-col items-center gap-4 overflow-y-auto bg-surface-2/40 p-6 lg:flex">
          <Tabs value={tab} onChange={setTab} items={[{ value: "post", label: "Příspěvek" }, { value: "comments", label: "Komentáře" }, { value: "dm", label: "DM" }]} />
          <Phone>
            {tab === "post" && (
              <div>
                <div className="flex items-center gap-2 p-3 text-[12px] font-semibold"><span className="size-6 rounded-full bg-[#333]" />{account?.username ?? "váš_účet"}</div>
                {picked?.thumbnail_url || picked?.media_url ? (
                  <img src={picked.thumbnail_url ?? picked.media_url} alt="" className="aspect-square w-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <div className="flex aspect-square w-full items-center justify-center bg-[#1a1a1a] px-6 text-center text-[12px] text-[#8e8e8e]">{scope === "all" ? "Reaguje na všechny příspěvky" : "Vyberte příspěvek vlevo"}</div>
                )}
                <div className="flex gap-3 p-3"><Heart className="size-5" /><MessageCircle className="size-5" /><Send className="size-5" /></div>
                {picked?.caption && <p className="px-3 pb-3 text-[11px] leading-snug text-[#d0d0d0]">{String(picked.caption).slice(0, 220)}</p>}
              </div>
            )}
            {tab === "comments" && (
              <div className="space-y-3 p-3 text-[12px]">
                <div className="font-semibold">Komentáře</div>
                <div><b>zákazník</b> {sampleComment}</div>
                {replies.filter((r) => r.trim()).length ? (
                  <div className="ml-5 border-l border-[#333] pl-3">
                    <b>{account?.username ?? "váš_účet"}</b> {replies.find((r) => r.trim())}
                    {replies.filter((r) => r.trim()).length > 1 && <div className="mt-1 text-[10px] text-[#8e8e8e]">(náhodně z {replies.filter((r) => r.trim()).length} variant)</div>}
                  </div>
                ) : (
                  <div className="text-[#8e8e8e]">Bez veřejné odpovědi.</div>
                )}
              </div>
            )}
            {tab === "dm" && (
              <div className="space-y-2 p-3">
                <Bubble button={dm.openingButton}>{dm.openingText.replace(/\{\{\s*first_name\s*\|?\s*\}\}/g, "Petře").replace(/ ,/g, ",")}</Bubble>
                <Bubble mine>{dm.openingButton}</Bubble>
                {dm.followGate && (
                  <>
                    <Bubble button={dm.followButton}>{dm.followText}</Bubble>
                    <Bubble mine>{dm.followButton}</Bubble>
                  </>
                )}
                <Bubble button={dm.finalButton}>{dm.finalText}</Bubble>
              </div>
            )}
          </Phone>
          <Badge tone="warning">Náhled je orientační – vzhled zpráv určuje Instagram.</Badge>
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
        <span className="text-xs text-danger">{problem}</span>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={!!problem || pending === "wizard"} onClick={() => save(false)}>Uložit jako koncept</Button>
          <Button disabled={!!problem || pending === "wizard"} onClick={() => save(true)}>Uložit a zapnout</Button>
        </div>
      </div>
    </Drawer>
  );
}
