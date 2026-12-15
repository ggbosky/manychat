import { useQuery } from "@tanstack/react-query";
import { LayoutTemplate, Tag, TextCursorInput, Zap } from "lucide-react";
import { useNavigate } from "react-router";
import { RequireAccount } from "@/components/RequireAccount";
import { Badge, Button, Card, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { api, aApi } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { TRIGGER_LABELS } from "./Automations";

const CATEGORY: Record<string, string> = { sales: "Prodej", engagement: "Zapojení", support: "Podpora" };

export function TemplatesPage() {
  const meta = useQuery({ queryKey: ["meta"], queryFn: () => api<any>("/meta"), staleTime: Infinity });
  const { run, pending } = useAction();
  const { can } = useSession();
  const nav = useNavigate();
  const install = async (id: string) => {
    const r = await run(`tpl-${id}`, () => aApi<{ id: string }>(`/templates/${id}/install`, { body: {} }), { success: "Šablona nainstalována jako koncept – zkontrolujte texty a aktivujte." });
    if (r) nav(`/automations/${r.id}`);
  };
  return (
    <RequireAccount>
      <PageHeader title="Šablony" description="Hotové scénáře. Instalace vytvoří automatizaci ve stavu koncept, chybějící štítky a pole se založí automaticky." />
      {meta.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-48" />)}</div>
      ) : meta.error ? (
        <ErrorState error={meta.error} onRetry={() => meta.refetch()} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {meta.data.templates.map((t: any) => (
            <Card key={t.id} className="flex flex-col p-5">
              <div className="mb-3 flex items-center gap-2">
                <div className="flex size-9 items-center justify-center rounded-lg bg-accent-soft text-accent"><LayoutTemplate className="size-4.5" /></div>
                <Badge>{CATEGORY[t.category] ?? t.category}</Badge>
              </div>
              <h3 className="text-[15px] font-semibold">{t.name}</h3>
              <p className="mt-1 flex-1 text-[13px] leading-relaxed text-muted">{t.description}</p>
              <div className="mt-4 space-y-1.5 text-xs text-fg-2">
                {t.triggers.map((tr: any, i: number) => (
                  <div key={i} className="flex items-center gap-1.5"><Zap className="size-3.5 text-accent" />{TRIGGER_LABELS[tr.type]}{tr.config?.keywords?.length ? `: ${tr.config.keywords.join(", ")}` : ""}</div>
                ))}
                {t.tags.length > 0 && <div className="flex items-center gap-1.5"><Tag className="size-3.5 text-accent" />{t.tags.map((x: any) => x.name).join(", ")}</div>}
                {t.fields.length > 0 && <div className="flex items-center gap-1.5"><TextCursorInput className="size-3.5 text-accent" />{t.fields.map((x: any) => x.name).join(", ")}</div>}
              </div>
              <Button className="mt-4" variant="secondary" disabled={!can("admin")} loading={pending === `tpl-${t.id}`} onClick={() => install(t.id)}>Použít šablonu</Button>
            </Card>
          ))}
        </div>
      )}
    </RequireAccount>
  );
}
