import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { RequireAccount } from "@/components/RequireAccount";
import { Button, Card, EmptyState, ErrorState, Field, IconButton, Input, PageHeader, Skeleton, TagChip } from "@/components/ui";
import { Modal, useConfirm } from "@/components/ui/overlay";
import { aApi } from "@/lib/api";
import { fmtNumber } from "@/lib/format";
import { useA, useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";

export const TAG_COLORS = ["#7c6cf6", "#3b82f6", "#06b6d4", "#22c55e", "#eab308", "#f97316", "#ef4444", "#ec4899", "#64748b"];

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {TAG_COLORS.map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)} aria-label={c} className="size-7 rounded-full ring-offset-2 ring-offset-surface transition-transform hover:scale-110" style={{ background: c, boxShadow: value === c ? `0 0 0 2px var(--color-surface), 0 0 0 4px ${c}` : undefined }} />
      ))}
    </div>
  );
}

export function TagsPage() {
  const q = useA<any>("/tags");
  const { can } = useSession();
  const canEdit = can("admin");
  const [edit, setEdit] = useState<{ id?: string; name: string; color: string } | null>(null);
  const { run, pending } = useAction();
  const confirm = useConfirm();

  const save = async () => {
    if (!edit?.name.trim()) return;
    const ok = await run("save", () => (edit.id ? aApi(`/tags/${edit.id}`, { method: "PATCH", body: { name: edit.name, color: edit.color } }) : aApi("/tags", { body: { name: edit.name, color: edit.color } })), {
      success: edit.id ? "Štítek upraven." : "Štítek vytvořen.",
    });
    if (ok) setEdit(null);
  };
  const remove = async (t: any) => {
    if (!(await confirm({ title: `Smazat štítek „${t.name}“?`, description: `Odebere se z ${t.contact_count} kontaktů. Automatizace, které ho používají, přestanou projít kontrolou, dokud je neupravíte.`, danger: true, confirmLabel: "Smazat" }))) return;
    await run(`del-${t.id}`, () => aApi(`/tags/${t.id}`, { method: "DELETE" }), { success: "Štítek smazán." });
  };

  return (
    <RequireAccount>
      <PageHeader
        title="Štítky"
        description="Štítky slouží k segmentaci kontaktů. Přidávají je automatizace i agenti, používají se v podmínkách a filtrech."
        actions={canEdit && <Button variant="primary" icon={Plus} onClick={() => setEdit({ name: "", color: TAG_COLORS[0] })}>Nový štítek</Button>}
      />
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data.tags.length ? (
        <Card><EmptyState icon={Tag} title="Zatím žádné štítky" description="Vytvořte první štítek, např. „Zájemce“ nebo „VIP“." /></Card>
      ) : (
        <Card className="divide-y divide-line">
          {q.data.tags.map((t: any) => (
            <div key={t.id} className="flex items-center gap-3 px-4 py-3">
              <TagChip name={t.name} color={t.color} />
              <div className="flex-1" />
              <Link to={`/contacts?tag=${t.id}`} className="text-[13px] text-muted hover:text-accent">{fmtNumber(t.contact_count)} kontaktů</Link>
              {canEdit && (
                <>
                  <IconButton icon={Pencil} label="Upravit" onClick={() => setEdit({ id: t.id, name: t.name, color: t.color })} />
                  <IconButton icon={Trash2} label="Smazat" onClick={() => remove(t)} />
                </>
              )}
            </div>
          ))}
        </Card>
      )}
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? "Upravit štítek" : "Nový štítek"}
        size="sm"
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Zrušit</Button><Button variant="primary" loading={pending === "save"} disabled={!edit?.name.trim()} onClick={save}>Uložit</Button></>}
      >
        {edit && (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <Field label="Název"><Input value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Barva"><ColorPicker value={edit.color} onChange={(color) => setEdit({ ...edit, color })} /></Field>
            <div><TagChip name={edit.name || "Náhled"} color={edit.color} /></div>
          </form>
        )}
      </Modal>
    </RequireAccount>
  );
}
