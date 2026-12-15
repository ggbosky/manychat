import { BarChart3, MessageCircle, Users, Workflow } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { densify, RangePicker, rangeQuery, TimeChart, useRange } from "@/components/charts";
import { RequireAccount } from "@/components/RequireAccount";
import { Badge, Card, CardHeader, Delta, EmptyState, ErrorState, PageHeader, Select, Skeleton, Stat } from "@/components/ui";
import { fmtNumber, fmtPercent } from "@/lib/format";
import { useA } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { AutomationStatusBadge } from "./Automations";

const KPIS: { key: string; label: string }[] = [
  { key: "msg_in", label: "Přijaté zprávy" },
  { key: "msg_out", label: "Odeslané zprávy" },
  { key: "msg_failed", label: "Neodeslané zprávy" },
  { key: "contact_new", label: "Noví kontakty" },
  { key: "run_started", label: "Spuštění automatizací" },
  { key: "run_completed", label: "Dokončená spuštění" },
  { key: "run_failed", label: "Neúspěšná spuštění" },
  { key: "comment_in", label: "Komentáře" },
  { key: "comment_public_reply", label: "Veřejné odpovědi" },
  { key: "comment_private_reply", label: "Soukromé odpovědi" },
  { key: "conversation_active", label: "Aktivní konverzace" },
];

export function AnalyticsPage() {
  const rs = useRange("30d");
  const { account } = useSession();
  const stats = useA<any>(`/stats?${rangeQuery(rs.range)}`);
  const autos = useA<any>("/automations");
  const [auto, setAuto] = useState("");
  const per = useA<any>(`/automations/${auto}/stats?${rangeQuery(rs.range)}`, { enabled: !!auto });
  const d = stats.data;
  const dense = (metrics: string[]) => densify(d.series, metrics, rs.range.from, rs.range.to, d.range.bucket);

  return (
    <RequireAccount>
      <PageHeader
        title="Analytika"
        description="Všechna čísla pochází z reálně zaznamenaných událostí. Testovací provoz ze simulátoru se nezapočítává."
        badge={account?.channel === "sandbox" ? <Badge tone="warning">Testovací účet</Badge> : null}
        actions={<RangePicker state={rs} />}
      />
      {stats.error ? (
        <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
      ) : !d ? (
        <div className="grid gap-3 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : (
        <>
          <p className="mb-3 text-xs text-muted">Srovnání s předchozím obdobím stejné délky.</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Kontakty celkem" value={fmtNumber(d.contactsTotal)} icon={Users} />
            <Stat label="Úspěšnost automatizací" value={fmtPercent(d.successRate)} icon={Workflow} tone="success" sub={`dokončeno / (dokončeno + chyby)`} />
            {KPIS.map((k) => (
              <Stat key={k.key} label={k.label} value={fmtNumber(d.totals[k.key])} sub={<Delta cur={d.totals[k.key]} prev={d.previous[k.key]} />} />
            ))}
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader title="Zprávy" icon={BarChart3} />
              <div className="p-4">
                <TimeChart bucket={d.range.bucket} data={dense(["msg_in", "msg_out", "msg_failed"])} series={[
                  { key: "msg_in", label: "Přijaté", color: "var(--accent-2)" },
                  { key: "msg_out", label: "Odeslané", color: "var(--accent)" },
                  { key: "msg_failed", label: "Chyby", color: "var(--danger)" },
                ]} />
              </div>
            </Card>
            <Card>
              <CardHeader title="Spuštění automatizací" icon={Workflow} />
              <div className="p-4">
                <TimeChart type="bar" bucket={d.range.bucket} data={dense(["run_completed", "run_failed"])} series={[
                  { key: "run_completed", label: "Dokončeno", color: "var(--success)" },
                  { key: "run_failed", label: "Chyba", color: "var(--danger)" },
                ]} />
              </div>
            </Card>
            <Card>
              <CardHeader title="Růst kontaktů" description="Noví kontakty v čase" icon={Users} />
              <div className="p-4">
                <TimeChart type="bar" bucket={d.range.bucket} data={dense(["contact_new"])} series={[{ key: "contact_new", label: "Noví kontakty", color: "var(--accent)" }]} />
              </div>
            </Card>
            <Card>
              <CardHeader title="Komentáře" icon={MessageCircle} />
              <div className="p-4">
                <TimeChart bucket={d.range.bucket} data={dense(["comment_in", "comment_public_reply", "comment_private_reply"])} series={[
                  { key: "comment_in", label: "Přijaté", color: "var(--accent-2)" },
                  { key: "comment_public_reply", label: "Veřejné odpovědi", color: "var(--accent)" },
                  { key: "comment_private_reply", label: "Soukromé odpovědi", color: "var(--success)" },
                ]} />
              </div>
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader title="Výkon automatizací" description="Za zvolené období" icon={Workflow} />
            {d.topAutomations.length === 0 ? (
              <EmptyState icon={Workflow} title="Žádná spuštění v tomto období" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="border-b border-line text-left text-xs text-muted">
                    <tr><th className="px-4 py-2.5 font-medium">Automatizace</th><th className="px-4 py-2.5 font-medium">Spuštění</th><th className="px-4 py-2.5 font-medium">Dokončeno</th><th className="px-4 py-2.5 font-medium">Chyby</th><th className="px-4 py-2.5 font-medium">Úspěšnost</th><th className="px-4 py-2.5 font-medium">Odeslané zprávy</th></tr>
                  </thead>
                  <tbody>
                    {d.topAutomations.map((a: any) => {
                      const fin = a.completed + a.failed;
                      return (
                        <tr key={a.automation_id} className="border-b border-line last:border-0">
                          <td className="px-4 py-2.5"><Link to={`/automations/${a.automation_id}`} className="font-medium hover:text-accent">{a.name}</Link> <AutomationStatusBadge status={a.status} /></td>
                          <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.started)}</td>
                          <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.completed)}</td>
                          <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.failed)}</td>
                          <td className="px-4 py-2.5 tabular-nums">{fin ? fmtPercent(a.completed / fin) : "–"}</td>
                          <td className="px-4 py-2.5 tabular-nums">{fmtNumber(a.sent)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="mt-4">
            <CardHeader
              title="Detail automatizace"
              icon={BarChart3}
              actions={
                <Select className="h-8 w-56" value={auto} onChange={(e) => setAuto(e.target.value)}>
                  <option value="">Vyberte automatizaci…</option>
                  {(autos.data?.automations ?? []).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </Select>
              }
            />
            <div className="p-4">
              {!auto ? (
                <p className="text-[13px] text-muted">Vyberte automatizaci pro zobrazení jejího vývoje v čase.</p>
              ) : per.error ? (
                <ErrorState error={per.error} />
              ) : !per.data ? (
                <Skeleton className="h-[260px]" />
              ) : (
                <>
                  <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                    {["run_started", "run_completed", "run_failed", "msg_out"].map((m) => (
                      <Stat key={m} label={KPIS.find((k) => k.key === m)?.label ?? m} value={fmtNumber(per.data.totals[m])} sub={<Delta cur={per.data.totals[m]} prev={per.data.previous[m]} />} />
                    ))}
                  </div>
                  <TimeChart type="bar" bucket={per.data.range.bucket} data={densify(per.data.series, ["run_completed", "run_failed"], rs.range.from, rs.range.to, per.data.range.bucket)} series={[
                    { key: "run_completed", label: "Dokončeno", color: "var(--success)" },
                    { key: "run_failed", label: "Chyba", color: "var(--danger)" },
                  ]} />
                </>
              )}
            </div>
          </Card>
        </>
      )}
    </RequireAccount>
  );
}
