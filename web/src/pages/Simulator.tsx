import { RequireAccount } from "@/components/RequireAccount";
import { Card, PageHeader } from "@/components/ui";
import { SimChat } from "@/features/SimChat";

export function SimulatorPage() {
  return (
    <RequireAccount>
      <PageHeader
        title="Simulátor"
        description="Testovací prostředí oddělené od produkce: zprávy prochází skutečným enginem (spouštěče, podmínky, čekání…), ale nic se neodesílá na Instagram a testovací kontakty se nepočítají do statistik ani CRM."
      />
      <Card className="mx-auto max-w-3xl overflow-hidden">
        <SimChat />
      </Card>
      <p className="mx-auto mt-3 max-w-3xl text-xs text-muted">
        Testují se jen <b>aktivní</b> automatizace. Pro test konceptu otevřete automatizaci v editoru a použijte „Otestovat“. Čekání se v simulátoru opravdu odpočítává (dokončí ho cron).
      </p>
    </RequireAccount>
  );
}
