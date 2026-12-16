import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { CONTACT_STATUSES, LIMITS, type ConditionRule, type FlowNode, type NodeDataMap } from "@shared/flow";
import { TEMPLATE_VARIABLES } from "@shared/template";
import { Button, Field, IconButton, Input, Select, Switch, Textarea } from "@/components/ui";
import { aApi } from "@/lib/api";
import { STATUS_LABELS } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import type { Lookups } from "./nodeMeta";

function VarHints({ onInsert }: { onInsert: (token: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {TEMPLATE_VARIABLES.map((v) => (
        <button key={v.token} type="button" onClick={() => onInsert(v.token)} className="rounded-md border border-line px-1.5 py-0.5 text-[11px] text-muted hover:border-accent hover:text-accent">
          + {v.label}
        </button>
      ))}
    </div>
  );
}

function TagSelect({ value, onChange, lookups }: { value: string; onChange: (v: string) => void; lookups: Lookups }) {
  const [name, setName] = useState("");
  const { run, pending } = useAction();
  const create = async () => {
    const r = await run("tag", () => aApi<{ id: string }>("/tags", { body: { name: name.trim(), color: "#7c6cf6" } }), { success: "Štítek vytvořen." });
    if (r) {
      onChange(r.id);
      setName("");
    }
  };
  return (
    <div className="space-y-2">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— vyberte štítek —</option>
        {[...lookups.tags].map(([id, t]) => (
          <option key={id} value={id}>
            {t.name}
          </option>
        ))}
      </Select>
      <div className="flex gap-2">
        <Input className="h-8" placeholder="Nový štítek…" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
        <Button size="sm" disabled={!name.trim()} loading={pending === "tag"} onClick={create}>
          Vytvořit
        </Button>
      </div>
    </div>
  );
}

function FieldSelect({ value, onChange, lookups }: { value: string; onChange: (v: string) => void; lookups: Lookups }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— vyberte pole —</option>
      {[...lookups.fields].map(([id, f]) => (
        <option key={id} value={id}>
          {f.name} ({f.key})
        </option>
      ))}
    </Select>
  );
}

const RULE_TYPES: { value: ConditionRule["type"]; label: string }[] = [
  { value: "message_contains", label: "Zpráva obsahuje" },
  { value: "has_tag", label: "Má štítek" },
  { value: "not_has_tag", label: "Nemá štítek" },
  { value: "field_is_set", label: "Pole je vyplněno" },
  { value: "field_compare", label: "Pole porovnat" },
  { value: "contact_status", label: "Stav kontaktu je" },
  { value: "is_new_contact", label: "Je nový kontakt" },
  { value: "follows_account", label: "Uživatel sleduje váš účet" },
];

function defaultRule(type: ConditionRule["type"]): ConditionRule {
  switch (type) {
    case "message_contains":
      return { type, value: "" };
    case "has_tag":
    case "not_has_tag":
      return { type, tag_id: "" };
    case "field_is_set":
      return { type, field_id: "" };
    case "field_compare":
      return { type, field_id: "", op: "eq", value: "" };
    case "contact_status":
      return { type, status: "lead" };
    case "follows_account":
      return { type: "follows_account" };
    default:
      return { type: "is_new_contact" };
  }
}

function RuleEditor({ rule, onChange, onRemove, lookups }: { rule: ConditionRule; onChange: (r: ConditionRule) => void; onRemove: () => void; lookups: Lookups }) {
  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface-2 p-2.5">
      <div className="flex gap-2">
        <Select className="h-8" value={rule.type} onChange={(e) => onChange(defaultRule(e.target.value as ConditionRule["type"]))}>
          {RULE_TYPES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </Select>
        <IconButton icon={Trash2} label="Odebrat pravidlo" onClick={onRemove} className="hover:text-danger" />
      </div>
      {rule.type === "message_contains" && <Input className="h-8" placeholder="slovo nebo fráze" value={rule.value} onChange={(e) => onChange({ ...rule, value: e.target.value })} />}
      {(rule.type === "has_tag" || rule.type === "not_has_tag") && (
        <Select className="h-8" value={rule.tag_id} onChange={(e) => onChange({ ...rule, tag_id: e.target.value })}>
          <option value="">— štítek —</option>
          {[...lookups.tags].map(([id, t]) => (
            <option key={id} value={id}>
              {t.name}
            </option>
          ))}
        </Select>
      )}
      {(rule.type === "field_is_set" || rule.type === "field_compare") && (
        <Select className="h-8" value={rule.field_id} onChange={(e) => onChange({ ...rule, field_id: e.target.value })}>
          <option value="">— pole —</option>
          {[...lookups.fields].map(([id, f]) => (
            <option key={id} value={id}>
              {f.name}
            </option>
          ))}
        </Select>
      )}
      {rule.type === "field_compare" && (
        <div className="flex gap-2">
          <Select className="h-8 w-28" value={rule.op} onChange={(e) => onChange({ ...rule, op: e.target.value as any })}>
            <option value="eq">=</option>
            <option value="neq">≠</option>
            <option value="gt">&gt;</option>
            <option value="lt">&lt;</option>
            <option value="contains">obsahuje</option>
          </Select>
          <Input className="h-8" value={rule.value} onChange={(e) => onChange({ ...rule, value: e.target.value })} placeholder="hodnota" />
        </div>
      )}
      {rule.type === "contact_status" && (
        <Select className="h-8" value={rule.status} onChange={(e) => onChange({ ...rule, status: e.target.value as any })}>
          {CONTACT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

export function NodeProperties({ node, onChange, lookups, selfId }: { node: FlowNode; onChange: (data: any) => void; lookups: Lookups; selfId: string }) {
  const d = node.data as any;
  const set = (patch: object) => onChange({ ...d, ...patch });

  switch (node.type) {
    case "send_message": {
      const data = d as NodeDataMap["send_message"];
      const qrs = data.quick_replies ?? [];
      return (
        <div className="space-y-4">
          <Field label="Text zprávy" hint={`${data.text.length} / ${LIMITS.maxTextLength} znaků`}>
            <Textarea rows={5} value={data.text} onChange={(e) => set({ text: e.target.value })} maxLength={LIMITS.maxTextLength} placeholder="Ahoj {{first_name|}}! …" />
          </Field>
          <VarHints onInsert={(tok) => set({ text: data.text + tok })} />
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-medium text-fg-2">Rychlé odpovědi</span>
              <Button size="sm" variant="ghost" icon={Plus} disabled={qrs.length >= LIMITS.maxQuickReplies} onClick={() => set({ quick_replies: [...qrs, { title: "" }] })}>
                Přidat
              </Button>
            </div>
            <p className="mb-2 text-xs text-muted">Každé tlačítko má vlastní výstup – propojte ho s blokem, kterým má scénář pokračovat.</p>
            <div className="space-y-2">
              {qrs.map((q, i) => (
                <div key={i} className="flex gap-2">
                  <Input className="h-8" value={q.title} maxLength={LIMITS.maxQuickReplyTitle} placeholder={`Tlačítko ${i + 1}`} onChange={(e) => set({ quick_replies: qrs.map((x, j) => (j === i ? { title: e.target.value } : x)) })} />
                  <IconButton icon={Trash2} label="Odebrat" className="hover:text-danger" onClick={() => set({ quick_replies: qrs.filter((_, j) => j !== i) })} />
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }
    case "send_link":
      return (
        <div className="space-y-4">
          <Field label="Text zprávy s tlačítkem (volitelné)" hint="Když vyplníte, pošle se dlouhý text (do 640 znaků) s tlačítkem místo karty."><Textarea value={d.body ?? ""} maxLength={640} onChange={(e) => set({ body: e.target.value })} /></Field>
          <Field label="Nadpis karty"><Input value={d.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label="Podnadpis (volitelné)"><Input value={d.subtitle ?? ""} maxLength={80} onChange={(e) => set({ subtitle: e.target.value })} /></Field>
          <Field label="URL odkazu" hint="Musí začínat https://"><Input value={d.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://" /></Field>
          <Field label="Text tlačítka"><Input value={d.button_title} maxLength={20} onChange={(e) => set({ button_title: e.target.value })} /></Field>
          <Field label="Obrázek karty (volitelné URL)"><Input value={d.image_url ?? ""} onChange={(e) => set({ image_url: e.target.value })} placeholder="https://" /></Field>
        </div>
      );
    case "send_media":
      return (
        <div className="space-y-4">
          <Field label="Typ média">
            <Select value={d.media_type} onChange={(e) => set({ media_type: e.target.value })}>
              <option value="image">Obrázek</option>
              <option value="video">Video</option>
              <option value="audio">Audio</option>
            </Select>
          </Field>
          <Field label="Veřejná URL souboru" hint="Instagram si soubor stáhne – musí být veřejně dostupný přes HTTPS."><Input value={d.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://" /></Field>
        </div>
      );
    case "collect_input":
      return (
        <div className="space-y-4">
          <Field label="Otázka"><Textarea value={d.question} onChange={(e) => set({ question: e.target.value })} maxLength={LIMITS.maxTextLength} /></Field>
          <Field label="Uložit odpověď do pole"><FieldSelect value={d.field_id} onChange={(field_id) => set({ field_id })} lookups={lookups} /></Field>
          <Field label="Kontrola odpovědi">
            <Select value={d.validation} onChange={(e) => set({ validation: e.target.value })}>
              <option value="text">Libovolný text</option>
              <option value="email">E-mail</option>
              <option value="phone">Telefon</option>
              <option value="number">Číslo</option>
            </Select>
          </Field>
          <Field label="Text při neplatné odpovědi"><Input value={d.retry_text ?? ""} onChange={(e) => set({ retry_text: e.target.value })} placeholder="Zkuste to prosím znovu." /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Počet opakování"><Input type="number" min={0} max={5} value={d.max_retries ?? 0} onChange={(e) => set({ max_retries: Number(e.target.value) })} /></Field>
            <Field label="Čekat max. (hodin)" hint="Prázdné = bez limitu"><Input type="number" min={1} max={168} value={d.timeout_hours ?? ""} onChange={(e) => set({ timeout_hours: e.target.value ? Number(e.target.value) : undefined })} /></Field>
          </div>
        </div>
      );
    case "add_tag":
    case "remove_tag":
      return <Field label="Štítek"><TagSelect value={d.tag_id} onChange={(tag_id) => set({ tag_id })} lookups={lookups} /></Field>;
    case "set_field":
      return (
        <div className="space-y-4">
          <Field label="Pole"><FieldSelect value={d.field_id} onChange={(field_id) => set({ field_id })} lookups={lookups} /></Field>
          <Field label="Hodnota" hint="Lze použít proměnné, např. {{message}}. Hodnota se převede na typ pole."><Input value={d.value} onChange={(e) => set({ value: e.target.value })} /></Field>
        </div>
      );
    case "set_status":
      return (
        <Field label="Nový stav kontaktu">
          <Select value={d.status} onChange={(e) => set({ status: e.target.value })}>
            {CONTACT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </Select>
        </Field>
      );
    case "add_note":
      return <Field label="Text poznámky" hint="Interní – kontakt ji neuvidí."><Textarea value={d.text} onChange={(e) => set({ text: e.target.value })} /></Field>;
    case "condition": {
      const data = d as NodeDataMap["condition"];
      return (
        <div className="space-y-3">
          <Field label="Splnit">
            <Select value={data.match} onChange={(e) => set({ match: e.target.value })}>
              <option value="all">Všechna pravidla (AND)</option>
              <option value="any">Kterékoli pravidlo (OR)</option>
            </Select>
          </Field>
          {data.rules.map((r, i) => (
            <RuleEditor key={i} rule={r} lookups={lookups} onChange={(nr) => set({ rules: data.rules.map((x, j) => (j === i ? nr : x)) })} onRemove={() => set({ rules: data.rules.filter((_, j) => j !== i) })} />
          ))}
          <Button size="sm" icon={Plus} onClick={() => set({ rules: [...data.rules, defaultRule("message_contains")] })}>Přidat pravidlo</Button>
          <p className="text-xs text-muted">Výstup „Ano“ pokračuje při splnění, „Ne“ jinak.</p>
        </div>
      );
    }
    case "wait":
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Délka"><Input type="number" min={1} value={d.amount} onChange={(e) => set({ amount: Number(e.target.value) })} /></Field>
            <Field label="Jednotka">
              <Select value={d.unit} onChange={(e) => set({ unit: e.target.value })}>
                <option value="minutes">minut</option>
                <option value="hours">hodin</option>
                <option value="days">dní</option>
              </Select>
            </Field>
          </div>
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">Instagram dovoluje automatické zprávy jen do 24 h od poslední zprávy uživatele. Čekání se zpracovává cronem s přesností cca 1 minuty.</p>
        </div>
      );
    case "random_split": {
      const w: number[] = d.weights;
      return (
        <div className="space-y-3">
          {w.map((x, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-16 text-[13px] text-fg-2">Větev {String.fromCharCode(65 + i)}</span>
              <Input type="number" min={1} className="h-8" value={x} onChange={(e) => set({ weights: w.map((y, j) => (j === i ? Number(e.target.value) : y)) })} />
              <IconButton icon={Trash2} label="Odebrat větev" disabled={w.length <= 2} onClick={() => set({ weights: w.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Button size="sm" icon={Plus} disabled={w.length >= 5} onClick={() => set({ weights: [...w, 50] })}>Přidat větev</Button>
        </div>
      );
    }
    case "handoff":
      return (
        <div className="space-y-3">
          <Field label="Zpráva uživateli (volitelné)"><Textarea value={d.message ?? ""} onChange={(e) => set({ message: e.target.value })} /></Field>
          <p className="text-xs text-muted">Konverzace se přepne do režimu „člověk“ – automatizace pro ni budou pozastaveny, dokud ji v Inboxu nevrátíte automatizaci.</p>
        </div>
      );
    case "start_automation":
      return (
        <Field label="Automatizace" hint={`Max. hloubka vnoření: ${LIMITS.maxDepth}.`}>
          <Select value={d.automation_id} onChange={(e) => set({ automation_id: e.target.value })}>
            <option value="">— vyberte —</option>
            {[...lookups.automations].filter(([id]) => id !== selfId).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Field>
      );
    case "end":
      return <p className="text-[13px] text-muted">Scénář zde skončí.</p>;
    default:
      return null;
  }
}

export function ActiveToggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return <Switch checked={checked} onChange={onChange} disabled={disabled} label="Aktivní" />;
}
