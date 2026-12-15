import { Braces, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { RequireAccount } from "@/components/RequireAccount";
import { Badge, Button, Card, EmptyState, ErrorState, Field, IconButton, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { Modal, useConfirm } from "@/components/ui/overlay";
import { KeywordInput } from "@/features/TriggerEditor";
import { aApi } from "@/lib/api";
import { useA, useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";

export const FIELD_TYPES: Record<string, string> = { text: "Text", number: "Číslo", date: "Datum", boolean: "Ano/Ne", select: "Výběr" };

interface Draft { id?: string; name: string; key: string; type: string; options: string[] }

const slug = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "f_$1").slice(0, 40);

export function FieldsPage() {
  const q = useA<any>("/fields");
  const { can } = useSession();
  const canEdit = can("admin");
  const [edit, setEdit] = useState<Draft | null>(null);
  const [keyTouched, setKeyTouched] = useState(false);
  const { run, pending } = useAction();
  const confirm = useConfirm();

  const save = async () => {
    if (!edit) return;
    const ok = await run(
      "save",
      () =>
        edit.id
          ? aApi(`/fields/${edit.id}`, { method: "PATCH", body: { name: edit.name, ...(edit.type === "select" ? { options: edit.options } : {}) } })
          : aApi("/fields", { body: { name: edit.name, key: edit.key, type: edit.type, options: edit.options } }),
      { success: edit.id ? "Pole upraveno." : "Pole vytvořeno." },
    );
    if (ok) setEdit(null);
  };
  const remove = async (f: any) => {
    if (!(await confirm({ title: `Smazat pole „${f.name}“?`, description: "Smažou se i všechny uložené hodnoty u kontaktů. Akci nelze vrátit.", danger: true, confirmLabel: "Smazat" }))) return;
    await run(`del-${f.id}`, () => aApi(`/fields/${f.id}`, { method: "DELETE" }), { success: "Pole smazáno." });
  };

  return (
    <RequireAccount>
      <PageHeader
        title="Vlastní pole"
        description="Údaje ukládané ke kontaktům (např. e-mail, telefon, rozpočet). Použijte je v podmínkách, akcích a ve zprávách jako {{field.klic}}."
        actions={canEdit && <Button variant="primary" icon={Plus} onClick={() => { setKeyTouched(false); setEdit({ name: "", key: "", type: "text", options: [] }); }}>Nové pole</Button>}
      />
      {q.isLoading ? (
        <Skeleton className="h-40" />
      ) : q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data.fields.length ? (
        <Card><EmptyState icon={Braces} title="Zatím žádná pole" description="Ukládejte jen údaje, které opravdu potřebujete (minimalizace osobních údajů)." /></Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr><th className="px-4 py-2.5 font-medium">Název</th><th className="px-4 py-2.5 font-medium">Proměnná</th><th className="px-4 py-2.5 font-medium">Typ</th><th /></tr>
            </thead>
            <tbody>
              {q.data.fields.map((f: any) => (
                <tr key={f.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-3 font-medium">{f.name}</td>
                  <td className="px-4 py-3"><code className="rounded bg-surface-3 px-1.5 py-0.5 text-xs">{`{{field.${f.key}}}`}</code></td>
                  <td className="px-4 py-3"><Badge>{FIELD_TYPES[f.type]}</Badge>{f.type === "select" && <span className="ml-2 text-xs text-muted">{f.options.join(", ")}</span>}</td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && (
                      <div className="flex justify-end gap-1">
                        <IconButton icon={Pencil} label="Upravit" onClick={() => setEdit({ id: f.id, name: f.name, key: f.key, type: f.type, options: f.options })} />
                        <IconButton icon={Trash2} label="Smazat" onClick={() => remove(f)} />
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Modal
        open={!!edit}
        onClose={() => setEdit(null)}
        title={edit?.id ? "Upravit pole" : "Nové pole"}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Zrušit</Button><Button variant="primary" loading={pending === "save"} disabled={!edit?.name.trim() || !edit?.key} onClick={save}>Uložit</Button></>}
      >
        {edit && (
          <div className="space-y-4">
            <Field label="Název">
              <Input value={edit.name} maxLength={60} onChange={(e) => setEdit({ ...edit, name: e.target.value, key: edit.id || keyTouched ? edit.key : slug(e.target.value) })} />
            </Field>
            <Field label="Klíč (proměnná)" hint={edit.id ? "Klíč nelze po vytvoření měnit – používá se ve zprávách." : "Malá písmena, čísla a podtržítko."}>
              <Input value={edit.key} disabled={!!edit.id} onChange={(e) => { setKeyTouched(true); setEdit({ ...edit, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 40) }); }} />
            </Field>
            <Field label="Typ">
              <Select value={edit.type} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, type: e.target.value })}>
                {Object.entries(FIELD_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </Select>
            </Field>
            {edit.type === "select" && (
              <Field label="Možnosti" hint="Enter nebo čárka přidá možnost.">
                <KeywordInput value={edit.options} onChange={(options) => setEdit({ ...edit, options })} placeholder="např. Malý, Střední, Velký" />
              </Field>
            )}
          </div>
        )}
      </Modal>
    </RequireAccount>
  );
}
