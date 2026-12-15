import { Download, FileJson, MessagesSquare, Plus, Search, Trash2, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CONTACT_STATUSES } from "@shared/flow";
import { RequireAccount } from "@/components/RequireAccount";
import { Avatar, Badge, Button, Card, Checkbox, EmptyState, ErrorState, Field, IconButton, Input, PageHeader, Select, Skeleton, Spinner, Switch, TagChip, Textarea } from "@/components/ui";
import { Drawer, useConfirm, useToast } from "@/components/ui/overlay";
import { aApi, download } from "@/lib/api";
import { contactLabel, fmtDate, fmtDateTime, fmtNumber, fmtRelative, STATUS_LABELS } from "@/lib/format";
import { useA, useAction, useDebounced } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { runStatus } from "@/lib/format";

const PAGE = 50;
const STATUS_TONE: Record<string, "neutral" | "accent" | "success" | "warning"> = { new: "accent", lead: "warning", customer: "success", inactive: "neutral" };

export function ContactStatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{STATUS_LABELS[status] ?? status}</Badge>;
}

export function ContactsPage() {
  const [params, setParams] = useSearchParams();
  const { account, can } = useSession();
  const canEdit = can("agent");
  const [q, setQ] = useState(params.get("q") ?? "");
  const dq = useDebounced(q, 300);
  const status = params.get("status") ?? "";
  const tag = params.get("tag") ?? "";
  const sort = params.get("sort") ?? "last";
  const [offset, setOffset] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(params.get("id"));
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();

  const filter = new URLSearchParams({ ...(dq && { q: dq }), ...(status && { status }), ...(tag && { tag }), sort }).toString();
  useEffect(() => {
    setOffset(0);
    setSel(new Set());
  }, [filter]);
  const list = useA<any>(`/contacts?${filter}&limit=${PAGE}&offset=${offset}`, { placeholderData: (p: any) => p });
  const tags = useA<any>("/tags");
  const tagMap = new Map<string, any>((tags.data?.tags ?? []).map((t: any) => [t.id, t]));

  const setParam = (k: string, v: string) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };

  const contacts: any[] = list.data?.contacts ?? [];
  const allSel = contacts.length > 0 && contacts.every((c) => sel.has(c.id));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const bulk = async (action: string, extra: object = {}) => {
    if (action === "delete" && !(await confirm({ title: `Smazat ${sel.size} kontaktů?`, description: "Smažou se i konverzace, zprávy, poznámky a historie. Akci nelze vrátit.", danger: true, confirmLabel: "Smazat" }))) return;
    const r = await run("bulk", () => aApi<{ affected: number }>("/contacts/bulk", { body: { ids: [...sel], action, ...extra } }));
    if (r) {
      toast.success(`Hotovo – upraveno ${r.affected} kontaktů.`);
      setSel(new Set());
    }
  };

  const exportAs = (format: "csv" | "json") =>
    run(`export-${format}`, () => download(`/a/${account!.id}/contacts/export?${filter}&format=${format}`, `kontakty.${format}`), { invalidate: [] });

  return (
    <RequireAccount>
      <PageHeader
        title="Kontakty"
        description={list.data ? `${fmtNumber(list.data.total)} kontaktů` : "Lidé, kteří s vámi komunikovali přes Instagram."}
        actions={
          <>
            <Button variant="secondary" icon={Download} loading={pending === "export-csv"} onClick={() => exportAs("csv")}>CSV</Button>
            <Button variant="secondary" icon={FileJson} loading={pending === "export-json"} onClick={() => exportAs("json")}>JSON</Button>
          </>
        }
      />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input className="pl-9" placeholder="Hledat jméno, @username nebo IGSID…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select className="w-auto" value={status} onChange={(e) => setParam("status", e.target.value)}>
          <option value="">Všechny stavy</option>
          {CONTACT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </Select>
        <Select className="w-auto" value={tag} onChange={(e) => setParam("tag", e.target.value)}>
          <option value="">Všechny štítky</option>
          {(tags.data?.tags ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select className="w-auto" value={sort} onChange={(e) => setParam("sort", e.target.value)}>
          <option value="last">Poslední aktivita</option>
          <option value="created">Nejnovější</option>
          <option value="oldest">Nejstarší</option>
          <option value="name">Jméno A–Z</option>
        </Select>
      </Card>

      {sel.size > 0 && canEdit && (
        <Card className="mb-4 flex flex-wrap items-center gap-2 border-accent/40 bg-accent-soft p-3 animate-in">
          <span className="text-[13px] font-medium">Vybráno: {sel.size}</span>
          <div className="flex-1" />
          <Select className="h-8 w-auto" value="" onChange={(e) => e.target.value && bulk("add_tag", { tag_id: e.target.value })} disabled={pending === "bulk"}>
            <option value="">+ Přidat štítek</option>
            {(tags.data?.tags ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
          <Select className="h-8 w-auto" value="" onChange={(e) => e.target.value && bulk("remove_tag", { tag_id: e.target.value })} disabled={pending === "bulk"}>
            <option value="">− Odebrat štítek</option>
            {(tags.data?.tags ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
          <Select className="h-8 w-auto" value="" onChange={(e) => e.target.value && bulk("set_status", { status: e.target.value })} disabled={pending === "bulk"}>
            <option value="">Změnit stav</option>
            {CONTACT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </Select>
          {can("admin") && <Button size="sm" variant="danger" icon={Trash2} loading={pending === "bulk"} onClick={() => bulk("delete")}>Smazat</Button>}
          <IconButton icon={X} label="Zrušit výběr" onClick={() => setSel(new Set())} />
        </Card>
      )}

      {list.isLoading ? (
        <Skeleton className="h-64" />
      ) : list.error ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : contacts.length === 0 ? (
        <Card><EmptyState icon={Users} title={dq || status || tag ? "Nic nenalezeno" : "Zatím žádné kontakty"} description={dq || status || tag ? "Zkuste upravit filtry." : "Kontakty se vytvoří automaticky, jakmile vám někdo napíše nebo okomentuje příspěvek."} /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="w-10 px-4 py-2.5"><Checkbox checked={allSel} onChange={(v) => setSel(v ? new Set(contacts.map((c) => c.id)) : new Set())} /></th>
                  <th className="px-2 py-2.5 font-medium">Kontakt</th>
                  <th className="px-4 py-2.5 font-medium">Stav</th>
                  <th className="px-4 py-2.5 font-medium">Štítky</th>
                  <th className="px-4 py-2.5 font-medium">Poslední interakce</th>
                  <th className="hidden px-4 py-2.5 font-medium md:table-cell">První kontakt</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((c) => (
                  <tr key={c.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60" onClick={() => setOpenId(c.id)}>
                    <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}><Checkbox checked={sel.has(c.id)} onChange={() => toggle(c.id)} /></td>
                    <td className="px-2 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <Avatar src={c.avatar_url} name={contactLabel(c)} size={30} />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{c.name || (c.username ? `@${c.username}` : "Bez jména")}</div>
                          {c.username && c.name && <div className="truncate text-xs text-muted">@{c.username}</div>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5"><ContactStatusBadge status={c.status} /></td>
                    <td className="px-4 py-2.5">
                      <div className="flex max-w-[260px] flex-wrap gap-1">
                        {c.tag_ids.slice(0, 4).map((id: string) => tagMap.get(id) && <TagChip key={id} name={tagMap.get(id).name} color={tagMap.get(id).color} />)}
                        {c.tag_ids.length > 4 && <span className="text-xs text-muted">+{c.tag_ids.length - 4}</span>}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">{fmtRelative(c.last_interaction_at)}</td>
                    <td className="hidden whitespace-nowrap px-4 py-2.5 text-muted md:table-cell">{fmtDate(c.first_seen_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-muted">
            <span>{offset + 1}–{offset + contacts.length} z {fmtNumber(list.data.total)}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Předchozí</Button>
              <Button size="sm" variant="ghost" disabled={offset + PAGE >= list.data.total} onClick={() => setOffset(offset + PAGE)}>Další</Button>
            </div>
          </div>
        </Card>
      )}
      <Drawer open={!!openId} onClose={() => setOpenId(null)} width={520}>
        {openId && <ContactDetail id={openId} onClose={() => setOpenId(null)} />}
      </Drawer>
    </RequireAccount>
  );
}

/** Contact detail: profile, status, tags, custom fields, notes, history, GDPR export & deletion. */
export function ContactDetail({ id, onClose, embedded }: { id: string; onClose: () => void; embedded?: boolean }) {
  const q = useA<any>(`/contacts/${id}`);
  const tags = useA<any>("/tags");
  const { account, can } = useSession();
  const canEdit = can("agent");
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [note, setNote] = useState("");

  if (q.isLoading) return <div className="p-8 text-center"><Spinner /></div>;
  if (q.error) return <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const { contact: c, tags: ctags, fields, notes, conversation, runs } = q.data;
  const has = new Set(ctags.map((t: any) => t.id));

  const remove = async () => {
    if (!(await confirm({ title: "Smazat kontakt?", description: "Trvale smaže kontakt včetně konverzace, zpráv, poznámek a historie (právo na výmaz). Akci nelze vrátit.", danger: true, confirmLabel: "Smazat" }))) return;
    if (await run("del", () => aApi(`/contacts/${id}`, { method: "DELETE" }), { success: "Kontakt smazán." })) onClose();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-3 border-b border-line p-4">
        <Avatar src={c.avatar_url} name={contactLabel(c)} size={44} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{c.name || (c.username ? `@${c.username}` : "Bez jména")}</div>
          <div className="text-xs text-muted">{c.username ? `@${c.username} · ` : ""}IGSID {c.external_id}</div>
          <div className="mt-1 text-xs text-muted">Interní ID {c.id}</div>
        </div>
        {!embedded && <IconButton icon={X} label="Zavřít" onClick={onClose} />}
      </div>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div><div className="text-muted">První kontakt</div><div className="mt-0.5 text-fg-2">{fmtDateTime(c.first_seen_at)}</div></div>
          <div><div className="text-muted">Poslední interakce</div><div className="mt-0.5 text-fg-2">{fmtDateTime(c.last_interaction_at)}</div></div>
        </div>
        <Field label="Stav">
          <Select value={c.status} disabled={!canEdit} onChange={(e) => run("status", () => aApi(`/contacts/${id}`, { method: "PATCH", body: { status: e.target.value } }), { success: "Stav změněn." })}>
            {CONTACT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </Select>
        </Field>

        <section>
          <h4 className="mb-2 text-[13px] font-semibold">Štítky</h4>
          <div className="flex flex-wrap gap-1.5">
            {ctags.map((t: any) => (
              <TagChip key={t.id} name={t.name} color={t.color} onRemove={canEdit ? () => run(`rt-${t.id}`, () => aApi(`/contacts/${id}/tags/${t.id}`, { method: "DELETE" })) : undefined} />
            ))}
            {ctags.length === 0 && <span className="text-xs text-muted">Bez štítků</span>}
          </div>
          {canEdit && (
            <Select className="mt-2 h-8" value="" onChange={(e) => e.target.value && run("at", () => aApi(`/contacts/${id}/tags`, { body: { tag_id: e.target.value } }))}>
              <option value="">+ Přidat štítek</option>
              {(tags.data?.tags ?? []).filter((t: any) => !has.has(t.id)).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          )}
        </section>

        <section>
          <h4 className="mb-2 text-[13px] font-semibold">Vlastní pole</h4>
          {fields.length === 0 ? <p className="text-xs text-muted">Žádná pole. Vytvoříte je v sekci <Link className="text-accent" to="/fields">Vlastní pole</Link>.</p> : (
            <div className="space-y-2.5">
              {fields.map((f: any) => <FieldValue key={f.id} field={f} disabled={!canEdit} onSave={(value) => run(`f-${f.id}`, () => aApi(`/contacts/${id}/fields/${f.id}`, { method: "PUT", body: { value } }), { success: "Uloženo." })} />)}
            </div>
          )}
        </section>

        <section>
          <h4 className="mb-2 text-[13px] font-semibold">Poznámky</h4>
          {canEdit && (
            <form className="mb-3 space-y-2" onSubmit={async (e) => { e.preventDefault(); if (note.trim() && (await run("note", () => aApi(`/contacts/${id}/notes`, { body: { body: note } })))) setNote(""); }}>
              <Textarea rows={2} value={note} maxLength={2000} placeholder="Interní poznámka (kontakt ji neuvidí)" onChange={(e) => setNote(e.target.value)} />
              <Button size="sm" type="submit" variant="secondary" icon={Plus} loading={pending === "note"} disabled={!note.trim()}>Přidat poznámku</Button>
            </form>
          )}
          <div className="space-y-2">
            {notes.map((n: any) => (
              <div key={n.id} className="group rounded-lg border border-line p-2.5 text-[13px]">
                <div className="whitespace-pre-wrap">{n.body}</div>
                <div className="mt-1 flex items-center text-[11px] text-muted">
                  {n.author} · {fmtDateTime(n.created_at)}
                  <div className="flex-1" />
                  {canEdit && <button className="opacity-0 transition-opacity hover:text-danger group-hover:opacity-100" onClick={() => run(`dn-${n.id}`, () => aApi(`/contacts/${id}/notes/${n.id}`, { method: "DELETE" }))}>Smazat</button>}
                </div>
              </div>
            ))}
            {notes.length === 0 && <p className="text-xs text-muted">Žádné poznámky.</p>}
          </div>
        </section>

        <section>
          <h4 className="mb-2 text-[13px] font-semibold">Historie automatizací</h4>
          {runs.length === 0 ? <p className="text-xs text-muted">Zatím žádné spuštění.</p> : (
            <div className="space-y-1.5">
              {runs.map((r: any) => (
                <div key={r.id} className="flex items-center gap-2 text-xs">
                  <Badge tone={runStatus(r.status).tone}>{runStatus(r.status).label}</Badge>
                  <span className="flex-1 truncate">{r.automation_name}</span>
                  <span className="text-muted">{fmtRelative(r.started_at)}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="flex flex-wrap gap-2 border-t border-line pt-4">
          {conversation && !embedded && <Link to={`/inbox/${conversation.id}`}><Button size="sm" variant="secondary" icon={MessagesSquare}>Otevřít konverzaci</Button></Link>}
          <Button size="sm" variant="ghost" icon={Download} loading={pending === "gdpr"} onClick={() => run("gdpr", () => download(`/a/${account!.id}/contacts/${id}/export`, `kontakt-${c.id}.json`), { invalidate: [] })}>Export údajů (GDPR)</Button>
          {can("admin") && <Button size="sm" variant="ghost" icon={Trash2} loading={pending === "del"} onClick={remove} className="text-danger">Smazat kontakt</Button>}
        </section>
      </div>
    </div>
  );
}

function FieldValue({ field, onSave, disabled }: { field: any; onSave: (v: string) => void; disabled: boolean }) {
  const [v, setV] = useState<string>(field.value ?? "");
  useEffect(() => {
    setV(field.value ?? "");
  }, [field.value]);
  const commit = (val = v) => val !== (field.value ?? "") && onSave(val);
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-2">
      <label className="truncate text-xs text-muted" title={field.name}>{field.name}</label>
      {field.type === "boolean" ? (
        <Switch checked={v === "true"} disabled={disabled} onChange={(b) => { setV(String(b)); commit(String(b)); }} label={field.name} />
      ) : field.type === "select" ? (
        <Select className="h-8" value={v} disabled={disabled} onChange={(e) => { setV(e.target.value); commit(e.target.value); }}>
          <option value="">—</option>
          {field.options.map((o: string) => <option key={o} value={o}>{o}</option>)}
        </Select>
      ) : (
        <Input className="h-8" type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"} value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} onBlur={() => commit()} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} />
      )}
    </div>
  );
}
