import { Pencil, Plus, Trash2, Workflow, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { TriggerType } from "@shared/triggers";
import { MATCH_MODE_LABELS, TRIGGER_CATALOG } from "@shared/triggers";
import { Badge, Button, Card, EmptyState, ErrorState, IconButton, Skeleton, Switch } from "@/components/ui";
import { useConfirm } from "@/components/ui/overlay";
import { AutomationStatusBadge, TRIGGER_LABELS } from "@/pages/Automations";
import { aApi } from "@/lib/api";
import { fmtNumber } from "@/lib/format";
import { useA, useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { ApiSupportNote, newTrigger, TriggerModal, type TriggerDraft } from "./TriggerEditor";

/**
 * Trigger-centric list used by the Keywords, Comments and Stories sections. Triggers always
 * belong to an automation; these sections are a convenient view over them.
 */
export function TriggerList({ types, emptyIcon, emptyTitle, emptyText }: { types: TriggerType[]; emptyIcon: LucideIcon; emptyTitle: string; emptyText: string }) {
  const { can } = useSession();
  const canEdit = can("admin");
  const q = useA<any>("/triggers");
  const [draft, setDraft] = useState<TriggerDraft | null>(null);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const list: any[] = (q.data?.triggers ?? []).filter((t: any) => types.includes(t.type));

  const remove = async (t: any) => {
    if (!(await confirm({ title: "Smazat spouštěč?", description: "Automatizace zůstane zachována, jen se přestane spouštět tímto pravidlem.", danger: true, confirmLabel: "Smazat" }))) return;
    await run(`del-${t.id}`, () => aApi(`/triggers/${t.id}`, { method: "DELETE" }), { success: "Spouštěč smazán." });
  };

  return (
    <div className="space-y-4">
      {types
        .filter((t, i) => types.findIndex((x) => TRIGGER_CATALOG.find((c) => c.type === x)?.apiNote === TRIGGER_CATALOG.find((c) => c.type === t)?.apiNote) === i)
        .map((t) => <ApiSupportNote key={t} type={t} />)}
      <div className="flex flex-wrap gap-2">
        {canEdit &&
          types.map((t) => (
            <Button key={t} variant={t === types[0] ? "primary" : "secondary"} icon={Plus} onClick={() => setDraft(newTrigger(t))}>
              {TRIGGER_LABELS[t]}
            </Button>
          ))}
      </div>
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : list.length === 0 ? (
        <Card><EmptyState icon={emptyIcon} title={emptyTitle} description={emptyText} /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Pravidlo</th>
                  <th className="px-4 py-2.5 font-medium">Automatizace</th>
                  <th className="px-4 py-2.5 font-medium">Priorita</th>
                  <th className="px-4 py-2.5 font-medium">Spuštěno</th>
                  <th className="px-4 py-2.5 font-medium">Aktivní</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((t) => (
                  <tr key={t.id} className="border-b border-line last:border-0 hover:bg-surface-2/60">
                    <td className="px-4 py-3">
                      <div className="font-medium">{t.name || TRIGGER_LABELS[t.type]}</div>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {(t.config.keywords ?? []).slice(0, 8).map((k: string) => <Badge key={k}>{k}</Badge>)}
                        {t.config.keywords && t.config.keywords.length === 0 && (t.type === "comment" || t.type === "story_reply") && <Badge tone="accent">jakýkoli text</Badge>}
                        {t.config.match && t.config.keywords?.length > 0 && <span className="text-xs text-muted">· {MATCH_MODE_LABELS[t.config.match as keyof typeof MATCH_MODE_LABELS]}</span>}
                        {t.type === "comment" && <span className="text-xs text-muted">· {t.config.media_ids?.length ? `${t.config.media_ids.length} příspěvků` : "všechny příspěvky"}{t.config.private_reply ? " · soukromá odpověď" : ""}{t.config.public_replies?.length ? " · veřejná odpověď" : ""}</span>}
                        {t.type === "dm_any" && t.config.only_first_message && <span className="text-xs text-muted">jen první zpráva</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Link to={`/automations/${t.automation_id}`} className="inline-flex items-center gap-1.5 hover:text-accent">
                        <Workflow className="size-3.5" />
                        {t.automation_name}
                      </Link>
                      <div className="mt-1"><AutomationStatusBadge status={t.automation_status} /></div>
                    </td>
                    <td className="px-4 py-3 tabular-nums">{t.priority}</td>
                    <td className="px-4 py-3 tabular-nums">{fmtNumber(t.match_count)}×</td>
                    <td className="px-4 py-3">
                      <Switch
                        checked={t.active}
                        disabled={!canEdit || pending === `tog-${t.id}`}
                        onChange={(v) => run(`tog-${t.id}`, () => aApi(`/triggers/${t.id}`, { method: "PATCH", body: { active: v } }))}
                        label="Aktivní"
                      />
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canEdit && (
                        <div className="flex justify-end gap-1">
                          <IconButton icon={Pencil} label="Upravit" onClick={() => setDraft({ id: t.id, automation_id: t.automation_id, type: t.type, name: t.name ?? "", config: t.config, priority: t.priority, active: t.active })} />
                          <IconButton icon={Trash2} label="Smazat" onClick={() => remove(t)} />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <p className="text-xs text-muted">Nižší číslo priority = vyhodnotí se dřív. Pokud zprávě odpovídá více pravidel, spustí se jen první. Spouštěče se uplatní jen u <b>aktivní</b> automatizace.</p>
      {draft && <TriggerModal open initial={draft} showAutomation onClose={() => setDraft(null)} />}
    </div>
  );
}
