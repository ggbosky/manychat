import { AtSign, CheckCircle2, FlaskConical, Plug, RefreshCw, Stethoscope, Trash2, Unplug, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { accountStatus } from "@/components/layout/AppShell";
import { Avatar, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Spinner } from "@/components/ui";
import { Modal, useConfirm, useToast } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { fmtDate, fmtDateTime, fmtRelative } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession, type Account } from "@/lib/session";

export function AccountsPage() {
  const { accounts, account, selectAccount, can, refresh } = useSession();
  const canEdit = can("admin");
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [sandboxName, setSandboxName] = useState("Testovací účet");
  const [diag, setDiag] = useState<Account | null>(null);

  // Result of the OAuth redirect (/oauth/instagram/callback → /accounts?connected=… | error=…).
  useEffect(() => {
    const connected = params.get("connected");
    const error = params.get("error");
    if (!connected && !error) return;
    if (connected) {
      toast.success("Instagram účet byl připojen.");
      if (params.get("warning") === "webhooks") toast.error("Účet je připojen, ale přihlášení k webhookům selhalo. Použijte „Obnovit odběr webhooků“.");
      refresh();
      selectAccount(connected);
    }
    if (error) toast.error(error);
    setParams({}, { replace: true });
  }, [params, setParams, toast, refresh, selectAccount]);

  const connect = async () => {
    const r = await run("connect", () => api<{ url: string }>("/accounts/instagram/connect", { body: {} }), { invalidate: [] });
    if (r?.url) window.location.assign(r.url);
  };
  const createSandbox = async () => {
    const r = await run("sandbox", () => api<{ id: string }>("/accounts/sandbox", { body: { name: sandboxName } }), { invalidate: [["accounts"]], success: "Testovací účet vytvořen." });
    if (r) {
      setSandboxOpen(false);
      selectAccount(r.id);
    }
  };
  const disconnect = async (a: Account, purge: boolean) => {
    const ok = await confirm(
      purge
        ? { title: "Smazat účet se všemi daty?", description: "Trvale smaže automatizace, kontakty, konverzace a statistiky tohoto účtu. Akci nelze vrátit.", danger: true, confirmLabel: "Smazat vše" }
        : { title: "Odpojit účet?", description: "Token se smaže a automatizace přestanou odpovídat. Data (kontakty, automatizace) zůstanou zachována a po opětovném připojení budou fungovat.", danger: true, confirmLabel: "Odpojit" },
    );
    if (!ok) return;
    await run(`disc-${a.id}`, () => api(`/accounts/${a.id}${purge ? "?purge=1" : ""}`, { method: "DELETE" }), { invalidate: [["accounts"]], success: purge ? "Účet smazán." : "Účet odpojen." });
  };

  return (
    <>
      <PageHeader
        title="Připojené účty"
        description="Každý účet má oddělené automatizace, kontakty, konverzace, statistiky i tokeny. Tokeny jsou uložené šifrovaně na serveru a nikdy se neposílají do prohlížeče."
        actions={
          canEdit && (
            <>
              <Button variant="secondary" icon={FlaskConical} onClick={() => setSandboxOpen(true)}>Testovací účet</Button>
              <Button variant="primary" icon={AtSign} loading={pending === "connect"} onClick={connect}>Připojit Instagram</Button>
            </>
          )
        }
      />
      {accounts.length === 0 ? (
        <Card>
          <EmptyState
            icon={Plug}
            title="Žádný účet"
            description="Připojte profesionální (Business nebo Creator) Instagram účet. Pro vyzkoušení bez Meta aplikace si vytvořte testovací účet – zprávy se v něm jen simulují."
          />
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {accounts.map((a) => {
            const s = accountStatus(a);
            const sandbox = a.channel === "sandbox";
            const expSoon = a.token_expires_at && a.token_expires_at - Date.now() < 10 * 86_400_000;
            return (
              <Card key={a.id} className="p-5">
                <div className="flex items-start gap-3">
                  <Avatar src={a.avatar_url} name={a.username ?? a.name} size={44} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[15px] font-semibold">{sandbox ? a.name : `@${a.username}`}</span>
                      <Badge tone={s.tone} dot>{s.label}</Badge>
                      {sandbox && <Badge tone="warning">simulace</Badge>}
                      {account?.id === a.id && <Badge tone="accent">vybraný</Badge>}
                    </div>
                    <div className="mt-0.5 text-xs text-muted">{sandbox ? "Testovací kanál – nic se neodesílá na Instagram" : `${a.name ?? ""} · ID ${a.external_id}`}</div>
                    {a.status_detail && a.status !== "active" && <div className="mt-2 rounded-md bg-danger-soft px-2 py-1 text-xs text-danger">{a.status_detail}</div>}
                  </div>
                </div>
                {!sandbox && (
                  <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <dt className="text-muted">Platnost tokenu</dt>
                    <dd className={expSoon ? "text-warning" : ""}>{a.token_expires_at ? `do ${fmtDate(a.token_expires_at)}` : "–"} <span className="text-muted">(obnovuje se automaticky)</span></dd>
                    <dt className="text-muted">Naposledy obnoven</dt>
                    <dd>{a.token_refreshed_at ? fmtDateTime(a.token_refreshed_at) : "–"}</dd>
                    <dt className="text-muted">Webhooky</dt>
                    <dd>{a.webhook_subscribed ? "přihlášeno" : <span className="text-warning">nepřihlášeno</span>}</dd>
                    <dt className="text-muted">Poslední webhook</dt>
                    <dd>{a.last_webhook_at ? fmtRelative(a.last_webhook_at) : "zatím žádný"}</dd>
                    <dt className="text-muted">Oprávnění</dt>
                    <dd className="flex flex-wrap gap-1">{a.permissions.length ? a.permissions.map((p) => <Badge key={p}>{p.replace("instagram_business_", "")}</Badge>) : "–"}</dd>
                    <dt className="text-muted">Připojeno</dt>
                    <dd>{fmtDate(a.created_at)}</dd>
                  </dl>
                )}
                <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                  {account?.id !== a.id && a.status !== "disconnected" && <Button size="sm" variant="secondary" onClick={() => selectAccount(a.id)}>Přepnout na účet</Button>}
                  <Button size="sm" variant="ghost" icon={Stethoscope} onClick={() => setDiag(a)}>Diagnostika</Button>
                  {canEdit && !sandbox && (
                    <>
                      {(a.status !== "active" || !a.has_token) && <Button size="sm" variant="primary" icon={RefreshCw} loading={pending === "connect"} onClick={connect}>Připojit znovu</Button>}
                      {a.has_token && (
                        <>
                          <Button size="sm" variant="ghost" icon={RefreshCw} loading={pending === `rt-${a.id}`} onClick={() => run(`rt-${a.id}`, () => api(`/accounts/${a.id}/refresh-token`, { body: {} }), { invalidate: [["accounts"]], success: "Token obnoven." })}>Obnovit token</Button>
                          <Button size="sm" variant="ghost" icon={Plug} loading={pending === `rs-${a.id}`} onClick={() => run(`rs-${a.id}`, () => api(`/accounts/${a.id}/resubscribe`, { body: {} }), { invalidate: [["accounts"]], success: "Odběr webhooků obnoven." })}>Obnovit odběr webhooků</Button>
                          <Button size="sm" variant="ghost" icon={Unplug} loading={pending === `disc-${a.id}`} onClick={() => disconnect(a, false)}>Odpojit</Button>
                        </>
                      )}
                    </>
                  )}
                  {canEdit && <Button size="sm" variant="ghost" icon={Trash2} className="text-danger" onClick={() => disconnect(a, true)}>Smazat</Button>}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Card className="mt-6 p-5 text-[13px] leading-relaxed text-fg-2">
        <h3 className="mb-2 font-semibold text-fg">Co je potřeba pro připojení Instagramu</h3>
        <ol className="list-decimal space-y-1 pl-5">
          <li>Profesionální Instagram účet (Business nebo Creator).</li>
          <li>Meta aplikace s produktem Instagram (přihlášení přes Instagram nebo Facebook) a nastavenými údaji v sekci <b>Integrace</b>.</li>
          <li>Dokud aplikace není schválená v App Review (Advanced Access), funguje jen pro účty přidané jako testeři aplikace.</li>
          <li>V nastavení Instagramu: <i>Nastavení → Zprávy a odpovědi na příběhy → Ovládání zpráv → Připojené nástroje → Povolit přístup ke zprávám</i>.</li>
        </ol>
      </Card>

      <Modal
        open={sandboxOpen}
        onClose={() => setSandboxOpen(false)}
        title="Nový testovací účet"
        description="Simulovaný kanál pro zkoušení automatizací bez Meta aplikace. Zprávy se nikam neodesílají, vše probíhá v simulátoru."
        size="sm"
        footer={<><Button variant="ghost" onClick={() => setSandboxOpen(false)}>Zrušit</Button><Button variant="primary" loading={pending === "sandbox"} disabled={!sandboxName.trim()} onClick={createSandbox}>Vytvořit</Button></>}
      >
        <Field label="Název"><Input value={sandboxName} maxLength={80} onChange={(e) => setSandboxName(e.target.value)} /></Field>
      </Modal>

      <Modal open={!!diag} onClose={() => setDiag(null)} title="Diagnostika připojení" description="Živá kontrola proti Instagram Graph API – nic se nepředpokládá.">
        {diag && <Diagnostics id={diag.id} />}
      </Modal>
    </>
  );
}

function Diagnostics({ id }: { id: string }) {
  const [state, setState] = useState<{ loading: boolean; error?: string; checks?: any[] }>({ loading: true });
  useEffect(() => {
    let alive = true;
    api<{ checks: any[] }>(`/accounts/${id}/diagnostics`)
      .then((r) => alive && setState({ loading: false, checks: r.checks }))
      .catch((e) => alive && setState({ loading: false, error: e.message }));
    return () => {
      alive = false;
    };
  }, [id]);
  if (state.loading) return <div className="py-6 text-center"><Spinner /></div>;
  if (state.error) return <p className="text-[13px] text-danger">{state.error}</p>;
  return (
    <ul className="space-y-2">
      {state.checks!.map((c) => (
        <li key={c.id} className="flex items-start gap-2.5 rounded-lg border border-line p-3 text-[13px]">
          {c.ok ? <CheckCircle2 className="mt-px size-4 shrink-0 text-success" /> : <XCircle className="mt-px size-4 shrink-0 text-danger" />}
          <div>
            <div className="font-medium">{c.label}</div>
            {c.detail && <div className="text-xs text-muted">{c.detail}</div>}
          </div>
        </li>
      ))}
    </ul>
  );
}
