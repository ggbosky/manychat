import { Copy, LayoutTemplate, Pencil, Plus, Search, Trash2, Workflow } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { RequireAccount } from "@/components/RequireAccount";
import { Badge, Button, Card, EmptyState, ErrorState, Field, IconButton, Input, PageHeader, Skeleton, Switch, Tabs, Textarea } from "@/components/ui";
import { Modal, useConfirm, useToast } from "@/components/ui/overlay";
import { aApi } from "@/lib/api";
import { fmtNumber, fmtPercent, fmtRelative } from "@/lib/format";
import { useA, useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";

export const TRIGGER_LABELS: Record<string, string> = {
  keyword: "Klíčové slovo",
  dm_any: "Jakákoli DM",
  comment: "Komentář",
  story_reply: "Odpověď na Story",
  story_mention: "Zmínka ve Story",
};

export function AutomationStatusBadge({ status }: { status: string }) {
  if (status === "active") return <Badge tone="success" dot>Aktivní</Badge>;
  if (status === "inactive") return <Badge>Neaktivní</Badge>;
  return <Badge tone="warning">Koncept</Badge>;
}

export function NewAutomationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const { run, pending } = useAction();
  const nav = useNavigate();
  const create = async () => {
    const r = await run("create", () => aApi<{ id: string }>("/automations", { body: { name, description } }));
    if (r) nav(`/automations/${r.id}`);
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Nová automatizace"
      description="Po vytvoření otevřeme vizuální editor."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Zrušit</Button>
          <Button variant="primary" disabled={!name.trim()} loading={pending === "create"} onClick={create}>Vytvořit</Button>
        </>
      }
    >
      <form onSubmit={(e) => (e.preventDefault(), name.trim() && create())} className="space-y-4">
        <Field label="Název">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Např. Odpověď na CENÍK" maxLength={120} />
        </Field>
        <Field label="Popis (volitelné)">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </Field>
      </form>
    </Modal>
  );
}

export function AutomationsPage() {
  return (
    <RequireAccount>
      <Automations />
    </RequireAccount>
  );
}

function Automations() {
  const { can } = useSession();
  const q = useA<any>("/automations");
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "draft" | "inactive">("all");
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const nav = useNavigate();
  const editable = can("admin");

  const toggle = async (a: any, on: boolean) => {
    const r = await run(`toggle-${a.id}`, () => aApi(`/automations/${a.id}/${on ? "activate" : "deactivate"}`, { body: {} }), {
      success: on ? `„${a.name}“ je aktivní.` : `„${a.name}“ byla vypnuta.`,
    });
    if (r && (r as any).warning) toast.warning((r as any).warning);
  };
  const remove = async (a: any) => {
    if (!(await confirm({ title: `Smazat „${a.name}“?`, description: "Smaže se i historie spuštění a spouštěče. Akci nelze vrátit.", danger: true, confirmLabel: "Smazat" }))) return;
    await run(`del-${a.id}`, () => aApi(`/automations/${a.id}`, { method: "DELETE" }), { success: "Automatizace smazána." });
  };
  const duplicate = async (a: any) => {
    const r = await run(`dup-${a.id}`, () => aApi<{ id: string }>(`/automations/${a.id}/duplicate`, { body: {} }), { success: "Vytvořena kopie (jako koncept)." });
    if (r) nav(`/automations/${r.id}`);
  };

  const list = (q.data?.automations ?? []).filter(
    (a: any) => (filter === "all" || a.status === filter) && (!search || a.name.toLowerCase().includes(search.toLowerCase()) || a.description.toLowerCase().includes(search.toLowerCase())),
  );

  return (
    <>
      <PageHeader
        title="Automatizace"
        description="Scénáře, které reagují na zprávy, komentáře a Stories. Běží nepřetržitě na serveru – i když je dashboard zavřený."
        actions={
          editable && (
            <>
              <Link to="/templates">
                <Button icon={LayoutTemplate}>Ze šablony</Button>
              </Link>
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
                Nová automatizace
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs
          value={filter}
          onChange={setFilter}
          items={[
            { value: "all", label: "Vše" },
            { value: "active", label: "Aktivní" },
            { value: "draft", label: "Koncepty" },
            { value: "inactive", label: "Neaktivní" },
          ]}
        />
        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="pl-9" placeholder="Hledat automatizace…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading ? (
        <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={Workflow}
            title={q.data?.automations?.length ? "Nic neodpovídá filtru" : "Zatím žádné automatizace"}
            description="Začněte šablonou (např. automatické zaslání ceníku) nebo si postavte vlastní scénář ve vizuálním editoru."
            action={editable && <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Vytvořit automatizaci</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-2.5">
          {list.map((a: any) => {
            const s = a.stats30d ?? {};
            const fin = (s.run_completed ?? 0) + (s.run_failed ?? 0);
            return (
              <Card key={a.id} className="group flex cursor-pointer flex-col gap-3 p-4 transition-all hover:border-line-strong md:flex-row md:items-center" onClick={() => nav(`/automations/${a.id}`)}>
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="rounded-lg bg-accent-soft p-2 text-accent">
                    <Workflow className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-medium">{a.name}</span>
                      <AutomationStatusBadge status={a.status} />
                      {a.has_draft && <Badge tone="accent">Neuložené změny</Badge>}
                    </div>
                    {a.description && <p className="mt-0.5 line-clamp-1 text-[13px] text-muted">{a.description}</p>}
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {a.triggers.length === 0 && <span className="text-xs text-muted">Bez spouštěče</span>}
                      {a.triggers.map((tr: any) => (
                        <Badge key={tr.id} tone={tr.active ? "neutral" : "warning"}>
                          {TRIGGER_LABELS[tr.type] ?? tr.type}
                          {tr.name ? `: ${tr.name}` : ""}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-6 text-[13px] md:shrink-0">
                  <div className="text-right">
                    <div className="tabular font-medium">{fmtNumber(a.run_count)}</div>
                    <div className="text-[11px] text-muted">spuštění celkem</div>
                  </div>
                  <div className="text-right">
                    <div className="tabular font-medium">{fin ? fmtPercent((s.run_completed ?? 0) / fin) : "–"}</div>
                    <div className="text-[11px] text-muted">úspěšnost 30 d</div>
                  </div>
                  <div className="hidden w-28 text-right lg:block">
                    <div className="text-[12px]">{fmtRelative(a.updated_at)}</div>
                    <div className="text-[11px] text-muted">upraveno</div>
                  </div>
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    {editable && <Switch label="Aktivní" checked={a.status === "active"} disabled={pending === `toggle-${a.id}`} onChange={(v) => toggle(a, v)} />}
                    <IconButton icon={Pencil} label="Upravit" onClick={() => nav(`/automations/${a.id}`)} />
                    {editable && <IconButton icon={Copy} label="Duplikovat" onClick={() => duplicate(a)} />}
                    {editable && <IconButton icon={Trash2} label="Smazat" className="hover:text-danger" onClick={() => remove(a)} />}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      <NewAutomationModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
