import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Copy, ExternalLink, KeyRound, Server, Webhook, XCircle } from "lucide-react";
import { Badge, Card, CardHeader, ErrorState, IconButton, PageHeader, Skeleton } from "@/components/ui";
import { useToast } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { fmtDateTime, fmtRelative } from "@/lib/format";

const SECRETS: { key: string; label: string; where: string; mode?: "facebook" | "instagram" }[] = [
  { key: "META_APP_ID", label: "Meta App ID (přihlášení přes Facebook)", where: "App settings → Základní → App ID", mode: "facebook" },
  { key: "META_CONFIG_ID", label: "Configuration ID", where: "Případ použití Instagram → API setup → 1. Configure your app → Configuration ID", mode: "facebook" },
  { key: "IG_APP_ID", mode: "instagram", label: "Instagram App ID", where: "Meta for Developers → vaše aplikace → Instagram → API setup with Instagram login → Instagram app ID" },
  { key: "IG_APP_SECRET", mode: "instagram", label: "Instagram App Secret", where: "Tamtéž → Instagram app secret (tlačítko Show)" },
  { key: "META_APP_SECRET", label: "Meta App Secret", where: "App settings → Basic → App secret (použije se k ověření podpisu webhooků)" },
  { key: "WEBHOOK_VERIFY_TOKEN", label: "Webhook verify token", where: "Libovolný náhodný řetězec – stejný zadáte v Meta při konfiguraci webhooku" },
  { key: "ENCRYPTION_KEY", label: "Šifrovací klíč tokenů", where: "32 náhodných bajtů v base64 (openssl rand -base64 32)" },
  { key: "APP_URL", label: "Veřejná URL aplikace", where: "Např. https://flowdesk.vas-ucet.workers.dev (wrangler secret put APP_URL)" },
];

function CopyRow({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted">{label}</div>
        <code className="block truncate text-[13px]">{value}</code>
      </div>
      <IconButton
        icon={Copy}
        label="Kopírovat"
        onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Zkopírováno."), () => toast.error("Kopírování se nezdařilo."))}
      />
    </div>
  );
}

export function IntegrationsPage() {
  const q = useQuery({ queryKey: ["integrations"], queryFn: () => api<any>("/integrations/status"), refetchInterval: 60_000 });
  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const visible = SECRETS.filter((s) => !s.mode || s.mode === d.loginMode);
  const allOk = visible.every((s) => d.config[s.key]);
  return (
    <>
      <PageHeader
        title="Integrace"
        description="Nastavení Meta aplikace a stav serveru. Tajné údaje se nastavují výhradně jako Cloudflare secrets (wrangler secret put) – nikdy v kódu ani v prohlížeči."
        badge={allOk ? <Badge tone="success" dot>Konfigurace kompletní</Badge> : <Badge tone="danger" dot>Chybí konfigurace</Badge>}
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Serverové proměnné" description="Zobrazuje se jen, zda jsou nastavené – ne jejich hodnoty." icon={KeyRound} />
          <ul className="divide-y divide-line">
            {visible.map((s) => (
              <li key={s.key} className="flex items-start gap-3 px-5 py-3">
                {d.config[s.key] ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
                <div className="min-w-0">
                  <div className="text-[13px] font-medium">{s.label} <code className="ml-1 text-[11px] text-muted">{s.key}</code></div>
                  <div className="text-xs text-muted">{s.where}</div>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Adresy pro Meta aplikaci" description="Zkopírujte do nastavení aplikace v Meta for Developers." icon={Webhook} />
            <div className="divide-y divide-line">
              <CopyRow label="Webhook – Callback URL" value={d.urls.webhook} />
              <CopyRow label="OAuth – Valid redirect URI (Business login settings)" value={d.urls.oauthRedirect} />
              <CopyRow label="Zásady ochrany osobních údajů" value={d.urls.privacy} />
              <CopyRow label="Podmínky služby" value={d.urls.terms} />
              <CopyRow label="Pokyny k odstranění dat (Data deletion instructions URL)" value={d.urls.dataDeletion} />
            </div>
          </Card>
          <Card className="p-5 text-[13px]">
            <div className="grid grid-cols-[160px_1fr] gap-y-2">
              <span className="text-muted">Graph API verze</span><span>{d.graphVersion}</span>
              <span className="text-muted">App ID</span><span>{d.igAppId ?? "–"}</span>
              <span className="text-muted">Oprávnění (scopes)</span><span className="flex flex-wrap gap-1">{d.scopes.map((s: string) => <Badge key={s}>{s}</Badge>)}</span>
              <span className="text-muted">Odebírané události</span><span className="flex flex-wrap gap-1">{d.subscribedFields.map((s: string) => <Badge key={s}>{s}</Badge>)}</span>
              <span className="text-muted">Registrace nových uživatelů</span><span>{d.signupOpen ? <Badge tone="warning">otevřená</Badge> : <Badge tone="success">uzavřená</Badge>}</span>
            </div>
          </Card>
        </div>

        <Card>
          <CardHeader title="Stav zpracování" icon={Server} />
          <div className="grid grid-cols-[180px_1fr] gap-y-2.5 p-5 text-[13px]">
            <span className="text-muted">Plánovač (cron)</span>
            <span>
              {d.cron ? (
                <>
                  <Badge tone={d.cron.healthy ? "success" : "danger"} dot>{d.cron.healthy ? "běží" : "neodpovídá"}</Badge>
                  <span className="ml-2 text-xs text-muted">poslední běh {fmtRelative(d.cron.at)}</span>
                </>
              ) : (
                <Badge tone="warning">zatím neběžel</Badge>
              )}
            </span>
            <span className="text-muted">Události ve frontě</span><span>{d.pendingEvents}</span>
            <span className="text-muted">Poslední webhook</span><span>{d.lastWebhookAt ? fmtDateTime(d.lastWebhookAt) : "zatím žádný"}</span>
          </div>
          <p className="border-t border-line px-5 py-3 text-xs text-muted">
            Cloudflare Workers neposkytuje na bezplatném tarifu záruku dostupnosti (SLA). Nezpracované události se automaticky opakují (až 5×) a Meta webhooky při chybě sama doručuje znovu.
          </p>
        </Card>

        <Card className="p-5 text-[13px] leading-relaxed text-fg-2">
          <h3 className="mb-2 font-semibold text-fg">Postup nastavení (zkráceně)</h3>
          <ol className="list-decimal space-y-1.5 pl-5">
            <li>Na <a className="text-accent hover:underline" href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer">developers.facebook.com/apps <ExternalLink className="inline size-3" /></a> vytvořte aplikaci typu Business a přidejte produkt Instagram.</li>
            {d.loginMode === "facebook" ? (
              <li>Aplikace používá přihlášení přes Facebook (Facebook Login for Business): nastavte <code>META_APP_ID</code>, <code>META_CONFIG_ID</code> (konfigurace s uživatelským tokenem) a <code>META_APP_SECRET</code>.</li>
            ) : (
              <li>V části „API setup with Instagram login“ zkopírujte App ID a App Secret a nastavte je: <code>npx wrangler secret put IG_APP_ID</code> atd.</li>
            )}
            <li>V „Configure webhooks“ zadejte Callback URL a verify token výše, potvrďte a zapněte pole <i>messages, messaging_postbacks, messaging_seen, comments</i>.</li>
            <li>V „Set up Instagram business login“ přidejte redirect URI výše.</li>
            <li>Na stránce <b>Připojené účty</b> klikněte na „Připojit Instagram“.</li>
            <li>Pro veřejný provoz požádejte v App Review o Advanced Access k oprávněním a přepněte aplikaci do režimu Live.</li>
          </ol>
          <p className="mt-2 text-xs text-muted">Podrobný návod je v souboru README.md.</p>
        </Card>
      </div>
    </>
  );
}
