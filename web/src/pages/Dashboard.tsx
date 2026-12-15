import { Activity, AlertTriangle, ArrowRight, CheckCircle2, Inbox, MessageSquareReply, Send, UserPlus, Users, Workflow, Zap } from "lucide-react";
import { Link } from "react-router";
import { densify, RangePicker, rangeQuery, TimeChart, useRange } from "@/components/charts";
import { accountStatus } from "@/components/layout/AppShell";
import { RequireAccount } from "@/components/RequireAccount";
import { Avatar, Badge, Card, CardHeader, Delta, EmptyState, ErrorState, PageHeader, Skeleton, Stat } from "@/components/ui";
import { contactLabel, fmtNumber, fmtPercent, fmtRelative } from "@/lib/format";
import { useA } from "@/lib/hooks";
import { runStatus } from "@/lib/format";
import { useSession } from "@/lib/session";


export function DashboardPage() {
  return (
    <RequireAccount>
      <Dashboard />
    </RequireAccount>
  );
}

function Dashboard() {
  const { account, accounts, user } = useSession();
  const rs = useRange("7d");
  const stats = useA<any>(`/stats?${rangeQuery(rs.range)}`);
  const activity = useA<any>("/activity", { refetchInterval: 30_000 });
  const t = stats.data?.totals;
  const p = stats.data?.previous;
  const sandbox = account?.channel === "sandbox";

  return (
    <>
      <PageHeader
        title={`Dobrý den, ${user.name.split(" ")[0]}`}
        description="Přehled vychází výhradně ze skutečně zaznamenaných událostí."
        badge={sandbox ? <Badge tone="warning">Testovací účet – simulovaná data</Badge> : null}
        actions={<RangePicker state={rs} />}
      />
      {stats.error ? (
        <ErrorState error={stats.error} onRetry={() => stats.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {!t ? (
              Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)
            ) : (
              <>
                <Stat label="Kontakty celkem" value={fmtNumber(stats.data.contactsTotal)} icon={Users} />
                <Stat label="Noví kontakty" value={fmtNumber(t.contact_new)} icon={UserPlus} sub={<Delta cur={t.contact_new} prev={p.contact_new} />} />
                <Stat label="Aktivní automatizace" value={fmtNumber(stats.data.automations.active ?? 0)} icon={Zap} sub={`${fmtNumber((stats.data.automations.draft ?? 0) + (stats.data.automations.inactive ?? 0))} neaktivních / konceptů`} />
                <Stat label="Úspěšnost automatizací" value={fmtPercent(stats.data.successRate)} icon={CheckCircle2} tone="success" sub={`${fmtNumber(t.run_completed)} dokončeno · ${fmtNumber(t.run_failed)} chyb`} />
                <Stat label="Přijaté zprávy" value={fmtNumber(t.msg_in)} icon={Inbox} sub={<Delta cur={t.msg_in} prev={p.msg_in} />} />
                <Stat label="Odeslané zprávy" value={fmtNumber(t.msg_out)} icon={Send} sub={<Delta cur={t.msg_out} prev={p.msg_out} />} />
                <Stat label="Zpracované konverzace" value={fmtNumber(t.conversation_active)} icon={MessageSquareReply} sub="aktivní konverzace (po dnech)" />
                <Stat label="Spuštění automatizací" value={fmtNumber(t.run_started)} icon={Workflow} sub={<Delta cur={t.run_started} prev={p.run_started} />} />
              </>
            )}
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Zprávy v čase" description="Přijaté a odeslané zprávy" icon={Activity} />
              <div className="p-4">
                {stats.data ? (
                  <TimeChart
                    bucket={stats.data.range.bucket}
                    data={densify(stats.data.series, ["msg_in", "msg_out", "msg_failed"], rs.range.from, rs.range.to, stats.data.range.bucket)}
                    series={[
                      { key: "msg_in", label: "Přijaté", color: "var(--accent-2)" },
                      { key: "msg_out", label: "Odeslané", color: "var(--accent)" },
                      { key: "msg_failed", label: "Chyby", color: "var(--danger)" },
                    ]}
                  />
                ) : (
                  <Skeleton className="h-[260px]" />
                )}
              </div>
            </Card>

            <Card>
              <CardHeader title="Připojené účty" icon={Users} actions={<Link to="/accounts" className="text-xs text-accent hover:underline">Spravovat</Link>} />
              <div className="divide-y divide-line">
                {accounts.filter((a) => a.status !== "disconnected").map((a) => {
                  const s = accountStatus(a);
                  return (
                    <div key={a.id} className="flex items-center gap-3 px-5 py-3">
                      <Avatar src={a.avatar_url} name={a.username ?? a.name} size={30} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">{a.channel === "sandbox" ? a.name : `@${a.username}`}</div>
                        <div className="text-[11px] text-muted">{a.last_webhook_at ? `Poslední webhook ${fmtRelative(a.last_webhook_at)}` : a.channel === "sandbox" ? "Simulátor" : "Zatím žádný webhook"}</div>
                      </div>
                      <Badge tone={s.tone} dot>
                        {s.label}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader title="Nejúspěšnější automatizace" description="Za zvolené období" icon={Zap} />
              {stats.data?.topAutomations?.length ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead className="text-left text-xs text-muted">
                      <tr className="border-b border-line">
                        <th className="px-5 py-2.5 font-medium">Automatizace</th>
                        <th className="px-3 py-2.5 text-right font-medium">Spuštění</th>
                        <th className="px-3 py-2.5 text-right font-medium">Dokončeno</th>
                        <th className="px-3 py-2.5 text-right font-medium">Zprávy</th>
                        <th className="px-5 py-2.5 text-right font-medium">Úspěšnost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.data.topAutomations.map((a: any) => {
                        const fin = a.completed + a.failed;
                        return (
                          <tr key={a.automation_id} className="border-b border-line last:border-0 hover:bg-surface-2">
                            <td className="px-5 py-2.5">
                              <Link to={`/automations/${a.automation_id}`} className="font-medium hover:text-accent">
                                {a.name}
                              </Link>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular">{fmtNumber(a.started)}</td>
                            <td className="px-3 py-2.5 text-right tabular">{fmtNumber(a.completed)}</td>
                            <td className="px-3 py-2.5 text-right tabular">{fmtNumber(a.sent)}</td>
                            <td className="px-5 py-2.5 text-right tabular">{fin ? fmtPercent(a.completed / fin) : "–"}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <EmptyState icon={Workflow} title="Zatím žádná spuštění" description="Jakmile automatizace odpoví na první zprávu, uvidíte ji tady." />
              )}
            </Card>

            <Card>
              <CardHeader title="Upozornění na chyby" icon={AlertTriangle} actions={<Link to="/logs?level=error" className="text-xs text-accent hover:underline">Všechny logy</Link>} />
              {activity.data?.errors?.length ? (
                <div className="divide-y divide-line">
                  {activity.data.errors.map((e: any) => (
                    <div key={e.id} className="px-5 py-3">
                      <div className="line-clamp-2 text-[13px]">{e.message}</div>
                      <div className="mt-1 text-[11px] text-muted">
                        {e.type} · {fmtRelative(e.at)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="px-5 py-8 text-center text-[13px] text-muted">Žádné chyby. 🎉</p>
              )}
            </Card>
          </div>

          <Card className="mt-4">
            <CardHeader title="Poslední aktivita" icon={Activity} />
            <div className="grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
              <div>
                <div className="px-5 pt-3 text-xs font-medium text-muted">Spuštěné automatizace</div>
                {(activity.data?.runs ?? []).length === 0 && <p className="px-5 py-6 text-[13px] text-muted">Zatím nic.</p>}
                {(activity.data?.runs ?? []).map((r: any) => {
                  const s = runStatus(r.status);
                  return (
                    <div key={r.id} className="flex items-center gap-3 px-5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px]">
                          <span className="font-medium">{r.automation_name}</span> <span className="text-muted">→ {contactLabel({ username: r.username, name: r.contact_name })}</span>
                        </div>
                        <div className="text-[11px] text-muted">{fmtRelative(r.at)}</div>
                      </div>
                      <Badge tone={s.tone}>{s.label}</Badge>
                    </div>
                  );
                })}
              </div>
              <div>
                <div className="px-5 pt-3 text-xs font-medium text-muted">Poslední příchozí zprávy</div>
                {(activity.data?.inbound ?? []).length === 0 && <p className="px-5 py-6 text-[13px] text-muted">Zatím žádné zprávy.</p>}
                {(activity.data?.inbound ?? []).map((m: any) => (
                  <Link key={m.conversation_id} to={`/inbox/${m.conversation_id}`} className="flex items-center gap-3 px-5 py-2.5 hover:bg-surface-2">
                    <Avatar name={m.username ?? m.contact_name} size={26} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{contactLabel({ username: m.username, name: m.contact_name })}</div>
                      <div className="truncate text-xs text-muted">{m.last_preview}</div>
                    </div>
                    <span className="shrink-0 text-[11px] text-muted">{fmtRelative(m.at)}</span>
                    <ArrowRight className="size-3.5 text-muted" />
                  </Link>
                ))}
              </div>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
