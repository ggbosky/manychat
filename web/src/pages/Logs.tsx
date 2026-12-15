import { useQuery } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { Fragment, useState } from "react";
import { Link } from "react-router";
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, Select, Skeleton, Tabs } from "@/components/ui";
import { api } from "@/lib/api";
import { fmtDateTime } from "@/lib/format";
import { safeParse } from "@/lib/json";
import { useSession } from "@/lib/session";

const LEVEL: Record<string, { label: string; tone: "neutral" | "warning" | "danger" }> = {
  info: { label: "info", tone: "neutral" },
  warn: { label: "varování", tone: "warning" },
  error: { label: "chyba", tone: "danger" },
};
const TYPES: Record<string, string> = { webhook: "Webhook", automation: "Automatizace", send: "Odesílání", oauth: "Připojení účtu", token: "Token", system: "Systém", auth: "Přihlášení" };

export function LogsPage() {
  const { can } = useSession();
  const [tab, setTab] = useState<"logs" | "audit">("logs");
  return (
    <>
      <PageHeader title="Systémové logy" description="Technické záznamy o zpracování webhooků, automatizací a odesílání. Obsah zpráv se do logů neukládá." />
      {can("admin") && <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[{ value: "logs", label: "Události" }, { value: "audit", label: "Audit (kdo co změnil)" }]} /></div>}
      {tab === "logs" ? <SystemLogs /> : <AuditLog />}
    </>
  );
}

function SystemLogs() {
  const { accounts } = useSession();
  const [level, setLevel] = useState("");
  const [type, setType] = useState("");
  const [acc, setAcc] = useState("");
  const [before, setBefore] = useState<number[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams({ ...(level && { level }), ...(type && { type }), ...(acc && { account_id: acc }), ...(before.length && { before: String(before[before.length - 1]) }) }).toString();
  const q = useQuery({ queryKey: ["logs", qs], queryFn: () => api<any>(`/logs?${qs}`), refetchInterval: before.length ? false : 30_000 });
  const reset = () => setBefore([]);
  const logs: any[] = q.data?.logs ?? [];
  return (
    <>
      <Card className="mb-4 flex flex-wrap gap-2 p-3">
        <Select className="w-auto" value={level} onChange={(e) => { setLevel(e.target.value); reset(); }}>
          <option value="">Všechny úrovně</option>
          {Object.entries(LEVEL).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
        <Select className="w-auto" value={type} onChange={(e) => { setType(e.target.value); reset(); }}>
          <option value="">Všechny typy</option>
          {Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select className="w-auto" value={acc} onChange={(e) => { setAcc(e.target.value); reset(); }}>
          <option value="">Všechny účty</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{a.channel === "sandbox" ? a.name : `@${a.username}`}</option>)}
        </Select>
      </Card>
      {q.isLoading ? <Skeleton className="h-64" /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : logs.length === 0 ? (
        <Card><EmptyState icon={ScrollText} title="Žádné záznamy" description="Pro zvolené filtry nejsou žádné události." /></Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr><th className="px-4 py-2.5 font-medium">Čas</th><th className="px-4 py-2.5 font-medium">Úroveň</th><th className="px-4 py-2.5 font-medium">Typ</th><th className="px-4 py-2.5 font-medium">Zpráva</th><th className="px-4 py-2.5 font-medium">Automatizace</th><th className="px-4 py-2.5 font-medium">Výsledek</th></tr>
            </thead>
            <tbody>
              {logs.map((l) => {
                const detail = safeParse(l.detail);
                return (
                  <Fragment key={l.id}>
                    <tr className="cursor-pointer border-b border-line hover:bg-surface-2/60" onClick={() => setOpen(open === l.id ? null : l.id)}>
                      <td className="whitespace-nowrap px-4 py-2.5 text-muted">{fmtDateTime(l.created_at)}</td>
                      <td className="px-4 py-2.5"><Badge tone={LEVEL[l.level]?.tone}>{LEVEL[l.level]?.label ?? l.level}</Badge></td>
                      <td className="px-4 py-2.5 text-fg-2">{TYPES[l.type] ?? l.type}</td>
                      <td className="max-w-[420px] px-4 py-2.5">{l.message}</td>
                      <td className="px-4 py-2.5">{l.automation_id ? <Link className="hover:text-accent" to={`/automations/${l.automation_id}`} onClick={(e) => e.stopPropagation()}>{l.automation_name ?? "smazaná"}</Link> : "–"}</td>
                      <td className="px-4 py-2.5 text-muted">{l.result ?? "–"}</td>
                    </tr>
                    {open === l.id && (
                      <tr className="border-b border-line bg-surface-2/50">
                        <td colSpan={6} className="px-4 py-3 text-xs">
                          <div className="grid gap-1 text-muted sm:grid-cols-3">
                            <div>ID záznamu: <span className="text-fg-2">{l.id}</span></div>
                            <div>ID kontaktu: <span className="text-fg-2">{l.contact_id ?? "–"}</span></div>
                            <div>ID běhu: <span className="text-fg-2">{l.run_id ?? "–"}</span></div>
                          </div>
                          {detail && <pre className="mt-2 overflow-x-auto rounded-lg bg-surface-3 p-2 text-[11px]">{JSON.stringify(detail, null, 2)}</pre>}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <div className="flex justify-between border-t border-line px-4 py-2.5">
            <Button size="sm" variant="ghost" disabled={!before.length} onClick={() => setBefore(before.slice(0, -1))}>Novější</Button>
            <Button size="sm" variant="ghost" disabled={logs.length < 100} onClick={() => setBefore([...before, logs[logs.length - 1].created_at])}>Starší</Button>
          </div>
        </Card>
      )}
    </>
  );
}

function AuditLog() {
  const q = useQuery({ queryKey: ["audit"], queryFn: () => api<any>("/audit") });
  if (q.isLoading) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead className="border-b border-line text-left text-xs text-muted">
          <tr><th className="px-4 py-2.5 font-medium">Čas</th><th className="px-4 py-2.5 font-medium">Uživatel</th><th className="px-4 py-2.5 font-medium">Akce</th><th className="px-4 py-2.5 font-medium">Cíl</th><th className="px-4 py-2.5 font-medium">IP</th></tr>
        </thead>
        <tbody>
          {q.data.audit.map((a: any) => (
            <tr key={a.id} className="border-b border-line last:border-0">
              <td className="whitespace-nowrap px-4 py-2.5 text-muted">{fmtDateTime(a.created_at)}</td>
              <td className="px-4 py-2.5">{a.user_name ?? "–"}</td>
              <td className="px-4 py-2.5"><code className="text-xs">{a.action}</code></td>
              <td className="max-w-[240px] truncate px-4 py-2.5 text-muted">{a.target ?? "–"}</td>
              <td className="px-4 py-2.5 text-muted">{a.ip ?? "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {q.data.audit.length === 0 && <EmptyState icon={ScrollText} title="Žádné záznamy" />}
    </Card>
  );
}
