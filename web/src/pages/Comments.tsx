import { MessageCircle, Wand2 } from "lucide-react";
import { useState } from "react";
import { CommentWizard } from "@/features/CommentWizard";
import { Button } from "@/components/ui";
import { useSession } from "@/lib/session";
import { RequireAccount } from "@/components/RequireAccount";
import { Badge, Card, CardHeader, EmptyState, ErrorState, PageHeader, Skeleton } from "@/components/ui";
import { TriggerList } from "@/features/TriggerList";
import { fmtDateTime } from "@/lib/format";
import { useA } from "@/lib/hooks";

const REPLY: Record<string, { label: string; tone: "success" | "danger" | "neutral" }> = {
  sent: { label: "odesláno", tone: "success" },
  failed: { label: "chyba", tone: "danger" },
  skipped: { label: "přeskočeno", tone: "neutral" },
};

export function CommentsPage() {
  const q = useA<any>("/comments", { refetchInterval: 30_000 });
  const [wizard, setWizard] = useState(false);
  const { can } = useSession();
  return (
    <RequireAccount>
      <PageHeader
        title="Komentáře"
        description="Automatické reakce na komentáře pod příspěvky a reely: veřejná odpověď pod komentář a/nebo soukromá zpráva autorovi."
        actions={can("admin") ? <Button onClick={() => setWizard(true)}><Wand2 className="size-4" />Průvodce: komentář → DM</Button> : undefined}
      />
      <CommentWizard open={wizard} onClose={() => setWizard(false)} />
      <TriggerList
        types={["comment"]}
        emptyIcon={MessageCircle}
        emptyTitle="Žádná pravidla pro komentáře"
        emptyText="Vytvořte pravidlo – vyberte příspěvky (nebo všechny), klíčová slova (nebo jakýkoli komentář) a automatizaci se soukromou odpovědí."
      />
      <Card className="mt-6">
        <CardHeader title="Poslední zachycené komentáře" description="Záznam o zpracování komentářů. Text komentáře je uložen kvůli přehledu a podléhá nastavené retenci." />
        {q.isLoading ? (
          <Skeleton className="m-4 h-24" />
        ) : q.error ? (
          <div className="p-4"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>
        ) : !q.data.comments.length ? (
          <EmptyState icon={MessageCircle} title="Zatím žádné komentáře" description="Komentáře se objeví, jakmile Meta pošle webhook (vyžaduje oprávnění instagram_business_manage_comments)." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr><th className="px-4 py-2 font-medium">Kdy</th><th className="px-4 py-2 font-medium">Autor</th><th className="px-4 py-2 font-medium">Komentář</th><th className="px-4 py-2 font-medium">Pravidlo</th><th className="px-4 py-2 font-medium">Veřejná</th><th className="px-4 py-2 font-medium">Soukromá</th></tr>
              </thead>
              <tbody>
                {q.data.comments.map((c: any) => (
                  <tr key={c.id} className="border-b border-line last:border-0">
                    <td className="whitespace-nowrap px-4 py-2.5 text-muted">{fmtDateTime(c.created_at)}</td>
                    <td className="px-4 py-2.5">{c.username ? `@${c.username}` : "–"}</td>
                    <td className="max-w-[280px] truncate px-4 py-2.5" title={c.text ?? ""}>{c.text}</td>
                    <td className="px-4 py-2.5 text-muted">{c.trigger_name || (c.trigger_id ? "pravidlo" : "nezachyceno")}</td>
                    <td className="px-4 py-2.5">{c.public_reply_status ? <Badge tone={REPLY[c.public_reply_status]?.tone}>{REPLY[c.public_reply_status]?.label ?? c.public_reply_status}</Badge> : "–"}</td>
                    <td className="px-4 py-2.5">
                      {c.private_reply_status ? <Badge tone={REPLY[c.private_reply_status]?.tone}>{REPLY[c.private_reply_status]?.label ?? c.private_reply_status}</Badge> : "–"}
                      {c.error && <div className="mt-1 text-xs text-danger">{c.error}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </RequireAccount>
  );
}
