import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import { defaultTriggerConfig, MATCH_MODE_LABELS, TRIGGER_CATALOG, type TriggerType } from "@shared/triggers";
import { Badge, Button, Field, Input, Select, Switch, Textarea } from "@/components/ui";
import { Modal } from "@/components/ui/overlay";
import { aApi } from "@/lib/api";
import { useA, useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";

export interface TriggerDraft {
  id?: string;
  automation_id: string;
  type: TriggerType;
  name: string;
  config: any;
  priority: number;
  active: boolean;
}

export function newTrigger(type: TriggerType, automationId = ""): TriggerDraft {
  return { automation_id: automationId, type, name: "", config: defaultTriggerConfig(type), priority: type === "dm_any" ? 900 : 100, active: true };
}

/** Chip input for keyword variants. Enter / comma adds a keyword. */
export function KeywordInput({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = () => {
    const parts = text.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])].slice(0, 50));
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add();
    } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
  };
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2 py-1.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/25">
      {value.map((k) => (
        <span key={k} className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
          {k}
          <button type="button" onClick={() => onChange(value.filter((x) => x !== k))} aria-label={`Odebrat ${k}`}>
            <X className="size-3" />
          </button>
        </span>
      ))}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKey}
        onBlur={add}
        placeholder={value.length ? "" : (placeholder ?? "Napište slovo a stiskněte Enter")}
        className="min-w-[120px] flex-1 bg-transparent text-sm outline-none placeholder:text-muted/70"
      />
    </div>
  );
}

export function ApiSupportNote({ type }: { type: TriggerType }) {
  const info = TRIGGER_CATALOG.find((t) => t.type === type);
  if (!info) return null;
  const ok = info.api === "supported";
  return (
    <div className={`flex gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed ${ok ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
      {ok ? <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />}
      <span>
        <b>{ok ? "Podporováno Meta API" : "Podporováno s omezením"}:</b> {info.apiNote}
      </span>
    </div>
  );
}

export function MediaPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { account } = useSession();
  const [open, setOpen] = useState(false);
  const media = useQuery({ queryKey: ["a", account?.id, "/media"], queryFn: () => aApi<any>("/media"), enabled: open, retry: false });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {value.length === 0 ? <Badge tone="accent">Všechny příspěvky</Badge> : value.map((id) => (
          <Badge key={id}>
            {id}
            <button onClick={() => onChange(value.filter((x) => x !== id))} aria-label="Odebrat">×</button>
          </Badge>
        ))}
        <Button size="sm" variant="ghost" onClick={() => setOpen((o) => !o)}>
          {open ? "Skrýt příspěvky" : "Vybrat konkrétní příspěvky"}
        </Button>
      </div>
      {open && (
        <div className="rounded-lg border border-line p-2">
          {media.isLoading && <p className="p-2 text-xs text-muted">Načítám příspěvky z Instagramu…</p>}
          {media.error && <p className="p-2 text-xs text-danger">{(media.error as Error).message}</p>}
          {media.data?.note && <p className="p-2 text-xs text-muted">{media.data.note}</p>}
          <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
            {(media.data?.media ?? []).map((m: any) => {
              const sel = value.includes(m.id);
              return (
                <button
                  key={m.id}
                  onClick={() => onChange(sel ? value.filter((x) => x !== m.id) : [...value, m.id])}
                  className={`relative aspect-square overflow-hidden rounded-md border-2 ${sel ? "border-accent" : "border-transparent"}`}
                  title={m.caption ?? m.id}
                >
                  {m.thumbnail_url || m.media_url ? <img src={m.thumbnail_url ?? m.media_url} alt="" className="size-full object-cover" referrerPolicy="no-referrer" /> : <div className="flex size-full items-center justify-center bg-surface-3 text-[10px] text-muted">{m.media_type}</div>}
                  {sel && <CheckCircle2 className="absolute right-1 top-1 size-4 rounded-full bg-white text-accent" />}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex gap-2">
            <Input placeholder="…nebo vložte ID příspěvku" className="h-8" onKeyDown={(e) => {
              if (e.key === "Enter" && e.currentTarget.value.trim()) {
                e.preventDefault();
                onChange([...new Set([...value, e.currentTarget.value.trim()])]);
                e.currentTarget.value = "";
              }
            }} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Form for any trigger type. `lockType` hides the type picker (used by dedicated sections). */
export function TriggerForm({ draft, onChange, lockType, showAutomation }: { draft: TriggerDraft; onChange: (d: TriggerDraft) => void; lockType?: boolean; showAutomation?: boolean }) {
  const automations = useA<any>("/automations", { enabled: !!showAutomation });
  const c = draft.config;
  const set = (patch: any) => onChange({ ...draft, config: { ...c, ...patch } });
  const kw = draft.type === "keyword" || draft.type === "comment" || draft.type === "story_reply";
  return (
    <div className="space-y-4">
      {!lockType && (
        <Field label="Typ spouštěče">
          <Select value={draft.type} onChange={(e) => onChange({ ...draft, type: e.target.value as TriggerType, config: defaultTriggerConfig(e.target.value as TriggerType) })}>
            {TRIGGER_CATALOG.map((t) => (
              <option key={t.type} value={t.type}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <ApiSupportNote type={draft.type} />
      {showAutomation && (
        <Field label="Spustí automatizaci">
          <Select value={draft.automation_id} onChange={(e) => onChange({ ...draft, automation_id: e.target.value })}>
            <option value="">— vyberte —</option>
            {(automations.data?.automations ?? []).map((a: any) => (
              <option key={a.id} value={a.id}>
                {a.name} {a.status !== "active" ? "(neaktivní)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="Název (pro přehled)">
        <Input value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} placeholder="Např. CENÍK" maxLength={120} />
      </Field>
      {kw && (
        <>
          <Field
            label={draft.type === "keyword" ? "Klíčová slova a varianty" : "Klíčová slova (prázdné = reagovat na vše)"}
            hint="Diakritika se při vypnuté citlivosti na velikost písmen ignoruje (ceník = CENIK)."
          >
            <KeywordInput value={c.keywords ?? []} onChange={(keywords) => set({ keywords })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Způsob shody">
              <Select value={c.match} onChange={(e) => set({ match: e.target.value })}>
                {Object.entries(MATCH_MODE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Velikost písmen">
              <div className="flex h-9 items-center gap-2.5">
                <Switch checked={!c.case_sensitive} onChange={(v) => set({ case_sensitive: !v })} />
                <span className="text-[13px] text-fg-2">{c.case_sensitive ? "Rozlišovat" : "Ignorovat"}</span>
              </div>
            </Field>
          </div>
        </>
      )}
      {draft.type === "dm_any" && (
        <label className="flex items-center gap-3 text-[13px]">
          <Switch checked={!!c.only_first_message} onChange={(v) => set({ only_first_message: v })} />
          Jen první zpráva nového kontaktu (uvítací zpráva)
        </label>
      )}
      {draft.type === "comment" && (
        <>
          <Field label="Příspěvky">
            <MediaPicker value={c.media_ids ?? []} onChange={(media_ids) => set({ media_ids })} />
          </Field>
          <Field label="Veřejné odpovědi pod komentář" hint="Jedna se vybere náhodně (méně spamové). Jeden řádek = jedna varianta. Prázdné = bez veřejné odpovědi.">
            <Textarea
              value={(c.public_replies ?? []).join("\n")}
              onChange={(e) => set({ public_replies: e.target.value.split("\n").slice(0, 10) })}
              placeholder={"Posláno do zpráv! 📩\nMrkni do DM 😉"}
            />
          </Field>
          <label className="flex items-start gap-3 text-[13px]">
            <Switch checked={!!c.private_reply} onChange={(v) => set({ private_reply: v })} />
            <span>
              První zprávu automatizace poslat jako <b>soukromou odpověď</b> na komentář
              <span className="block text-xs text-muted">Meta povoluje jen 1 soukromou zprávu na komentář do 7 dnů. Další zprávy až poté, co uživatel odpoví.</span>
            </span>
          </label>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Priorita" hint="Nižší číslo = vyhodnotí se dřív.">
          <Input type="number" min={0} max={10000} value={draft.priority} onChange={(e) => onChange({ ...draft, priority: Number(e.target.value) })} />
        </Field>
        <Field label="Stav pravidla">
          <div className="flex h-9 items-center gap-2.5">
            <Switch checked={draft.active} onChange={(active) => onChange({ ...draft, active })} />
            <span className="text-[13px] text-fg-2">{draft.active ? "Aktivní" : "Vypnuté"}</span>
          </div>
        </Field>
      </div>
    </div>
  );
}

/** Modal that creates or updates a trigger via the API. */
export function TriggerModal({
  open,
  onClose,
  initial,
  lockType,
  showAutomation,
  title,
}: {
  open: boolean;
  onClose: () => void;
  initial: TriggerDraft;
  lockType?: boolean;
  showAutomation?: boolean;
  title?: string;
}) {
  const [draft, setDraft] = useState(initial);
  const { run, pending } = useAction();
  const [lastInitial, setLastInitial] = useState(initial);
  if (initial !== lastInitial) {
    setLastInitial(initial);
    setDraft(initial);
  }
  const save = async () => {
    const body = { automation_id: draft.automation_id, name: draft.name, config: { ...draft.config, keywords: (draft.config.keywords ?? []).filter(Boolean), public_replies: (draft.config.public_replies ?? []).map((s: string) => s.trim()).filter(Boolean) }, priority: draft.priority, active: draft.active };
    const ok = await run("save-trigger", () => (draft.id ? aApi(`/triggers/${draft.id}`, { method: "PATCH", body }) : aApi("/triggers", { body: { ...body, type: draft.type } })), {
      success: draft.id ? "Spouštěč uložen." : "Spouštěč vytvořen.",
    });
    if (ok) onClose();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={title ?? (draft.id ? "Upravit spouštěč" : "Nový spouštěč")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Zrušit</Button>
          <Button variant="primary" loading={pending === "save-trigger"} disabled={!draft.automation_id} onClick={save}>
            Uložit
          </Button>
        </>
      }
    >
      <TriggerForm draft={draft} onChange={setDraft} lockType={lockType || !!draft.id} showAutomation={showAutomation} />
    </Modal>
  );
}
