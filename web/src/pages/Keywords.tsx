import { KeyRound } from "lucide-react";
import { RequireAccount } from "@/components/RequireAccount";
import { PageHeader } from "@/components/ui";
import { TriggerList } from "@/features/TriggerList";

export function KeywordsPage() {
  return (
    <RequireAccount>
      <PageHeader
        title="Klíčová slova"
        description="Když uživatel pošle DM s klíčovým slovem (např. CENÍK), spustí se přiřazená automatizace. Velikost písmen a diakritika se ignorují."
      />
      <TriggerList
        types={["keyword", "dm_any"]}
        emptyIcon={KeyRound}
        emptyTitle="Zatím žádná klíčová slova"
        emptyText="Přidejte klíčové slovo a vyberte automatizaci, která na něj odpoví. Rychlý start: šablona „Ceník na klíčové slovo“."
      />
    </RequireAccount>
  );
}
