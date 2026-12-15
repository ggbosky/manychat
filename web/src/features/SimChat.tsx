import { FlaskConical, RotateCcw, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { runStatus } from "@/lib/format";
import { Badge, Button, Input, Select, TagChip } from "@/components/ui";
import { useToast } from "@/components/ui/overlay";
import { aApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtTime } from "@/lib/format";
import { useA, useInterval } from "@/lib/hooks";
import { safeParse } from "@/lib/json";

/** Human-readable form of the engine's processing note. */
function describeResult(r: string) {
  if (r.startsWith("trigger") || r.startsWith("comment trigger")) return "zachyceno spouštěčem, automatizace spuštěna";
  const map: Record<string, string> = {
    "no matching trigger": "žádný aktivní spouštěč neodpovídá",
    "human mode – automations paused": "konverzace je převzatá člověkem – automatizace pozastaveny",
    "quick reply branch": "rychlá odpověď – pokračuje zvolená větev",
    "quick reply without connected branch": "rychlá odpověď nemá připojenou větev",
    "input captured": "odpověď uložena do pole",
    "automation missing": "automatizace spouštěče neexistuje",
    "conversation busy": "konverzace se právě zpracovává, zkuste to znovu",
  };
  return map[r] ?? r;
}

type SimType = "dm" | "story_reply" | "story_mention" | "comment";
const TYPE_LABEL: Record<SimType, string> = { dm: "DM zpráva", story_reply: "Odpověď na Story", story_mention: "Zmínka ve Story", comment: "Komentář" };

/**
 * Chat simulator. Events go through the real engine on the server, but the contact is a
 * TEST contact: nothing is sent to Instagram and nothing counts in statistics.
 */
export function SimChat({ automationId, compact }: { automationId?: string; compact?: boolean }) {
  const [username, setUsername] = useState("tester");
  const [type, setType] = useState<SimType>("dm");
  const [text, setText] = useState("");
  const [mediaId, setMediaId] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const toast = useToast();
  const view = useA<any>(`/simulate?username=${encodeURIComponent(username)}`);
  const end = useRef<HTMLDivElement>(null);
  const data = view.data;
  const hasPending = (data?.runs ?? []).some((r: any) => ["waiting", "waiting_input", "retrying"].includes(r.status));
  useInterval(() => view.refetch(), hasPending ? 10_000 : null);
  useEffect(() => {
    // Scroll only the chat pane, never the whole page.
    end.current?.scrollTo({ top: end.current.scrollHeight, behavior: "smooth" });
  }, [data?.messages?.length]);

  const send = async (override?: { type: "quick_reply"; text: string; payload: string }) => {
    if (busy) return;
    if (!override && type !== "story_mention" && !text.trim()) return;
    setBusy(true);
    try {
      const body = override
        ? { ...override, username }
        : { type, username, text, media_id: mediaId || undefined, automation_id: automationId && !data?.messages?.length ? automationId : undefined };
      const r = await aApi<any>("/simulate", { body });
      setResult(r.result);
      view.refetch();
      if (!override) setText("");
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    await aApi("/simulate/reset", { body: {} }).catch(toast.error);
    setResult(null);
    view.refetch();
  };

  const messages: any[] = data?.messages ?? [];
  const lastOut = [...messages].reverse().find((m) => m.direction === "out");
  const quick = lastOut ? (safeParse(lastOut.payload)?.quick_replies ?? []) : [];

  return (
    <div className={cn("flex min-h-0 flex-col", compact ? "h-full" : "h-[640px]")}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <Badge tone="warning">
          <FlaskConical className="size-3" /> Testovací režim – nic se neodesílá
        </Badge>
        <div className="flex-1" />
        <Input className="h-8 w-32" value={username} onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9._]/g, "").slice(0, 30) || "tester")} title="Uživatelské jméno testovacího kontaktu" />
        <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset}>
          Vymazat
        </Button>
      </div>
      <div ref={end} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-canvas/50 px-4 py-4">
        {messages.length === 0 && (
          <p className="py-10 text-center text-[13px] text-muted">
            {automationId ? "Napište zprávu – spustí se tato automatizace (i neuložený koncept)." : "Napište zprávu jako uživatel Instagramu. Vyhodnotí se aktivní spouštěče."}
          </p>
        )}
        {messages.map((m) => {
          const out = m.direction === "out";
          const payload = safeParse(m.payload);
          return (
            <div key={m.id} className={cn("flex", out ? "justify-start" : "justify-end")}>
              <div className={cn("max-w-[80%] rounded-2xl px-3.5 py-2 text-[13px] leading-relaxed", out ? "rounded-bl-md border border-line bg-surface" : "rounded-br-md bg-accent text-white")}>
                {m.kind === "template" && payload?.title ? (
                  <div>
                    <div className="font-medium">{payload.title}</div>
                    {payload.subtitle && <div className="text-xs text-muted">{payload.subtitle}</div>}
                    <div className="mt-2 rounded-lg border border-line px-2 py-1 text-center text-xs text-accent">{payload.buttonTitle}</div>
                  </div>
                ) : (
                  <span className="whitespace-pre-wrap break-words">{m.text}</span>
                )}
                <div className={cn("mt-1 flex items-center gap-1.5 text-[10px]", out ? "text-muted" : "text-white/70")}>
                  {m.kind !== "text" && m.kind !== "template" && <span>{m.kind}</span>}
                  {fmtTime(m.created_at)}
                  {m.status === "failed" && <span className="text-danger">· chyba: {m.error}</span>}
                </div>
              </div>
            </div>
          );
        })}
        {quick.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {quick.map((q: any) => (
              <button key={q.payload} disabled={busy} onClick={() => send({ type: "quick_reply", text: q.title, payload: q.payload })} className="rounded-full border border-accent/60 px-3 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent-soft">
                {q.title}
              </button>
            ))}
          </div>
        )}
      </div>
      {(data?.tags?.length > 0 || data?.fields?.length > 0 || data?.runs?.length > 0 || result) && (
        <div className="space-y-2 border-t border-line px-4 py-2.5 text-xs">
          {result && <div className="text-muted">Výsledek: {describeResult(result)}</div>}
          {data?.runs?.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {data.runs.slice(0, 4).map((r: any) => {
                const s = runStatus(r.status);
                return (
                  <Badge key={r.id} tone={s.tone}>
                    {r.automation_name}: {s.label}
                    {r.error ? ` – ${r.error}` : ""}
                  </Badge>
                );
              })}
            </div>
          )}
          {data?.tags?.length > 0 && <div className="flex flex-wrap gap-1.5">{data.tags.map((t: any) => <TagChip key={t.name} name={t.name} color={t.color} />)}</div>}
          {data?.fields?.length > 0 && <div className="text-muted">{data.fields.map((f: any) => `${f.name}: ${f.value}`).join(" · ")}</div>}
        </div>
      )}
      <form
        className="flex flex-wrap gap-2 border-t border-line p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <Select className="h-9 w-auto" value={type} onChange={(e) => setType(e.target.value as SimType)}>
          {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        {type === "comment" && <Input className="w-36" placeholder="ID příspěvku" value={mediaId} onChange={(e) => setMediaId(e.target.value)} />}
        <Input className="min-w-[160px] flex-1" placeholder={type === "story_mention" ? "(zmínka nemá text)" : "Napište zprávu…"} disabled={type === "story_mention"} value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="primary" icon={Send} loading={busy}>
          Odeslat
        </Button>
      </form>
    </div>
  );
}
