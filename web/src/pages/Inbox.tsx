import { ArrowLeft, Bot, CheckCheck, Clock, Hand, Inbox as InboxIcon, RotateCcw, Search, Send, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { RequireAccount } from "@/components/RequireAccount";
import { Avatar, Badge, Button, EmptyState, ErrorState, IconButton, Input, Select, Spinner, TagChip, Textarea } from "@/components/ui";
import { Drawer } from "@/components/ui/overlay";
import { aApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import { contactLabel, fmtDateTime, fmtRelative, fmtTime } from "@/lib/format";
import { safeParse } from "@/lib/json";
import { useA, useAction, useDebounced, useMediaQuery } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { ContactDetail } from "./Contacts";
import { runStatus } from "@/lib/format";

const MSG_STATUS: Record<string, { label: string; cls: string }> = {
  sending: { label: "odesílá se", cls: "text-muted" },
  sent: { label: "odesláno", cls: "" },
  seen: { label: "přečteno", cls: "" },
  failed: { label: "chyba", cls: "text-danger" },
  simulated: { label: "test – neodesláno", cls: "text-warning" },
};
const SOURCE: Record<string, string> = { automation: "Automatizace", agent: "Agent", echo: "Odesláno z Instagramu" };

export function InboxPage() {
  return (
    <RequireAccount>
      <Inbox />
    </RequireAccount>
  );
}

function Inbox() {
  const { id } = useParams();
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 300);
  const [status, setStatus] = useState("open");
  const [mode, setMode] = useState("");
  const [unread, setUnread] = useState(false);
  const filter = new URLSearchParams({ ...(dq && { q: dq }), ...(status && { status }), ...(mode && { mode }), ...(unread && { unread: "1" }) }).toString();
  const list = useA<any>(`/conversations?${filter}`, { refetchInterval: 15_000, placeholderData: (p: any) => p });

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-surface">
      {/* List */}
      <div className={cn("flex w-full shrink-0 flex-col border-r border-line md:w-[340px]", id && "max-md:hidden")}>
        <div className="space-y-2 border-b border-line p-3">
          <h1 className="px-1 text-[15px] font-semibold">Inbox</h1>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
            <Input className="h-9 pl-9" placeholder="Hledat…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <Select className="h-8 flex-1" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="open">Otevřené</option>
              <option value="resolved">Vyřešené</option>
              <option value="">Všechny</option>
            </Select>
            <Select className="h-8 flex-1" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="">Bot i člověk</option>
              <option value="human">Převzaté</option>
              <option value="bot">Bot</option>
            </Select>
            <Button size="sm" variant={unread ? "primary" : "ghost"} onClick={() => setUnread(!unread)} title="Jen nepřečtené">Nové</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.isLoading ? (
            <div className="p-6 text-center"><Spinner /></div>
          ) : list.error ? (
            <div className="p-3"><ErrorState error={list.error} onRetry={() => list.refetch()} /></div>
          ) : !list.data.conversations.length ? (
            <EmptyState icon={InboxIcon} title="Žádné konverzace" description="Konverzace se objeví, jakmile vám někdo napíše na Instagramu." />
          ) : (
            list.data.conversations.map((c: any) => (
              <button
                key={c.id}
                onClick={() => nav(`/inbox/${c.id}`)}
                className={cn("flex w-full items-start gap-3 border-b border-line px-3 py-3 text-left transition-colors hover:bg-surface-2", c.id === id && "bg-accent-soft hover:bg-accent-soft")}
              >
                <Avatar src={c.avatar_url} name={contactLabel(c)} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cn("truncate text-[13px]", c.unread_count ? "font-semibold" : "font-medium")}>{contactLabel(c)}</span>
                    <span className="ml-auto shrink-0 text-[11px] text-muted">{fmtRelative(c.last_message_at)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span className="truncate text-xs text-muted">{c.last_preview || "…"}</span>
                    <div className="ml-auto flex shrink-0 items-center gap-1">
                      {c.mode === "human" && <Hand className="size-3.5 text-warning" aria-label="Převzato člověkem" />}
                      {c.unread_count > 0 && <span className="rounded-full bg-accent px-1.5 text-[10px] font-semibold text-white">{c.unread_count}</span>}
                    </div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
      {/* Conversation */}
      <div className={cn("min-w-0 flex-1", !id && "max-md:hidden")}>
        {id ? <Conversation key={id} id={id} onBack={() => nav("/inbox")} /> : <div className="flex h-full items-center justify-center"><EmptyState icon={InboxIcon} title="Vyberte konverzaci" description="Zde uvidíte historii zpráv, stav automatizací a můžete odpovídat ručně." /></div>}
      </div>
    </div>
  );
}

function Conversation({ id, onBack }: { id: string; onBack: () => void }) {
  const q = useA<any>(`/conversations/${id}`, { refetchInterval: 8_000 });
  const { can } = useSession();
  const canEdit = can("agent");
  const { run, pending } = useAction();
  const [text, setText] = useState("");
  const [showContact, setShowContact] = useState(false);
  const wide = useMediaQuery("(min-width: 1280px)");
  const end = useRef<HTMLDivElement>(null);
  const cv = q.data?.conversation;

  useEffect(() => {
    if (cv?.unread_count && canEdit) aApi(`/conversations/${id}/read`, { body: {} }).catch(() => {});
  }, [cv?.unread_count, id, canEdit]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [q.data?.messages?.length]);

  if (q.isLoading) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  if (q.error) return <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const { contact, messages, tags, runs, window: win } = q.data;
  const human = cv.mode === "human";
  const canSend = win.open || (win.humanAgentUntil && win.humanAgentUntil > Date.now());
  const pendingRuns = runs.filter((r: any) => ["waiting", "waiting_input", "retrying", "running"].includes(r.status));

  const send = async () => {
    if (!text.trim()) return;
    const ok = await run("send", () => aApi(`/conversations/${id}/messages`, { body: { text } }), { success: human ? undefined : "Odesláno – konverzace převzata, automatizace pozastaveny." });
    if (ok) setText("");
  };

  return (
    <div className="flex h-full min-w-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <IconButton icon={ArrowLeft} label="Zpět" onClick={onBack} className="md:hidden" />
          <button className="flex min-w-0 items-center gap-2.5 text-left" onClick={() => setShowContact(true)}>
            <Avatar src={contact.avatar_url} name={contactLabel(contact)} size={32} />
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold">{contactLabel(contact)}</div>
              <div className="flex items-center gap-1.5 text-[11px] text-muted">
                {human ? <><Hand className="size-3 text-warning" /> Převzato{cv.human_until ? ` do ${fmtDateTime(cv.human_until)}` : ""}</> : <><Bot className="size-3 text-success" /> Odpovídá bot</>}
                {cv.status === "resolved" && <Badge tone="success">vyřešeno</Badge>}
              </div>
            </div>
          </button>
          <div className="flex-1" />
          {canEdit && (
            <div className="flex flex-wrap justify-end gap-1.5">
              {human ? (
                <Button size="sm" variant="secondary" icon={Bot} loading={pending === "release"} onClick={() => run("release", () => aApi(`/conversations/${id}/release`, { body: {} }), { success: "Konverzace vrácena botovi." })}>Vrátit botovi</Button>
              ) : (
                <Button size="sm" variant="secondary" icon={Hand} loading={pending === "takeover"} onClick={() => run("takeover", () => aApi(`/conversations/${id}/takeover`, { body: {} }), { success: "Převzato – automatizace jsou pozastaveny." })}>Převzít</Button>
              )}
              {cv.status === "open" ? (
                <Button size="sm" variant="ghost" icon={CheckCheck} loading={pending === "resolve"} onClick={() => run("resolve", () => aApi(`/conversations/${id}/resolve`, { body: {} }), { success: "Označeno jako vyřešené." })}>Vyřešit</Button>
              ) : (
                <Button size="sm" variant="ghost" icon={RotateCcw} loading={pending === "reopen"} onClick={() => run("reopen", () => aApi(`/conversations/${id}/reopen`, { body: {} }))}>Znovu otevřít</Button>
              )}
              <IconButton icon={UserRound} label="Detail kontaktu" onClick={() => setShowContact(true)} className="xl:hidden" />
            </div>
          )}
        </header>

        {pendingRuns.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-surface-2 px-4 py-1.5 text-xs text-muted">
            Běžící automatizace:
            {pendingRuns.map((r: any) => <Badge key={r.id} tone={runStatus(r.status).tone}>{r.automation_name}: {runStatus(r.status).label}{r.resume_at ? ` (${fmtTime(r.resume_at)})` : ""}</Badge>)}
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-canvas/40 px-4 py-4">
          {messages.length === 100 && <p className="text-center text-[11px] text-muted">Zobrazeno posledních 100 zpráv.</p>}
          {messages.map((m: any, i: number) => {
            const out = m.direction === "out";
            const p = safeParse(m.payload);
            const prev = messages[i - 1];
            const showDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
            const st = MSG_STATUS[m.status];
            return (
              <div key={m.id}>
                {showDay && <div className="my-3 text-center text-[11px] text-muted">{new Date(m.created_at).toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" })}</div>}
                <div className={cn("flex", out ? "justify-end" : "justify-start")}>
                  <div className={cn("max-w-[78%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed", out ? (m.source === "agent" ? "rounded-br-md bg-accent text-white" : "rounded-br-md border border-accent/30 bg-accent-soft") : "rounded-bl-md border border-line bg-surface")}>
                    {m.kind === "template" && p?.title ? (
                      <div><div className="font-medium">{p.title}</div>{p.url && <div className="truncate text-xs opacity-80">{p.url}</div>}</div>
                    ) : m.kind === "image" || m.kind === "video" || m.kind === "audio" || m.kind === "story_mention" || m.kind === "story_reply" ? (
                      <div>
                        <Badge>{m.kind === "story_mention" ? "Zmínka ve Story" : m.kind === "story_reply" ? "Odpověď na Story" : m.kind}</Badge>
                        {m.text && <div className="mt-1 whitespace-pre-wrap break-words">{m.text}</div>}
                      </div>
                    ) : (
                      <span className="whitespace-pre-wrap break-words">{m.text || <i className="opacity-60">({m.kind})</i>}</span>
                    )}
                    {p?.quick_replies?.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{p.quick_replies.map((r: any) => <span key={r.payload ?? r.title} className="rounded-full border border-current/30 px-2 py-0.5 text-[11px] opacity-80">{r.title}</span>)}</div>}
                    <div className={cn("mt-1 flex flex-wrap items-center gap-1.5 text-[10px]", out && m.source === "agent" ? "text-white/75" : "text-muted")}>
                      {out && <span>{m.source === "agent" ? (m.sent_by ?? "Agent") : m.source === "automation" ? (m.automation_name ?? "Automatizace") : SOURCE[m.source] ?? ""}</span>}
                      <span>{fmtTime(m.created_at)}</span>
                      {out && st && <span className={st.cls}>· {st.label}</span>}
                    </div>
                    {m.status === "failed" && m.error && <div className="mt-1 text-[11px] text-danger">{m.error}</div>}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={end} />
        </div>

        {canEdit && (
          <div className="border-t border-line p-3">
            {!canSend ? (
              <div className="flex items-center gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
                <Clock className="size-4 shrink-0" />
                Od poslední zprávy uživatele uběhlo víc než 24 h. Instagram dovolí odpovědět až poté, co uživatel znovu napíše.
              </div>
            ) : (
              <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
                <Textarea
                  rows={1}
                  className="max-h-40 min-h-[40px] flex-1 resize-none"
                  placeholder={human ? "Napište odpověď…" : "Napište odpověď – odesláním konverzaci převezmete…"}
                  value={text}
                  maxLength={1000}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <Button type="submit" variant="primary" icon={Send} loading={pending === "send"} disabled={!text.trim()}>Odeslat</Button>
              </form>
            )}
            {canSend && win.closesAt && (
              <p className="mt-1.5 text-[11px] text-muted">
                {win.open ? `Okno pro odpověď se zavře ${fmtDateTime(win.closesAt)}.` : `Mimo 24h okno – odešle se se štítkem HUMAN_AGENT (do ${fmtDateTime(win.humanAgentUntil)}).`}
              </p>
            )}
          </div>
        )}
      </div>
      {/* Contact side panel */}
      <aside className="hidden w-[340px] shrink-0 border-l border-line xl:block">
        <div className="border-b border-line px-4 py-2 text-xs">
          <div className="flex flex-wrap gap-1">{tags.map((t: any) => <TagChip key={t.id} name={t.name} color={t.color} />)}</div>
        </div>
        <ContactDetail id={contact.id} onClose={() => {}} embedded />
      </aside>
      <div>
        <Drawer open={!wide && showContact} onClose={() => setShowContact(false)} width={460}>
          <div className="flex justify-end border-b border-line p-2"><IconButton icon={X} label="Zavřít" onClick={() => setShowContact(false)} /></div>
          <ContactDetail id={contact.id} onClose={() => setShowContact(false)} embedded />
        </Drawer>
      </div>
    </div>
  );
}
