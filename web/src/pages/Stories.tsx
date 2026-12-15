import { CircleDashed } from "lucide-react";
import { RequireAccount } from "@/components/RequireAccount";
import { PageHeader } from "@/components/ui";
import { TriggerList } from "@/features/TriggerList";

export function StoriesPage() {
  return (
    <RequireAccount>
      <PageHeader
        title="Stories"
        description="Reakce na odpovědi na vaše Stories a na zmínky vašeho účtu ve Stories ostatních. Obojí přichází jako DM, takže lze odpovídat v rámci 24h okna."
      />
      <TriggerList
        types={["story_reply", "story_mention"]}
        emptyIcon={CircleDashed}
        emptyTitle="Žádná pravidla pro Stories"
        emptyText="Přidejte pravidlo pro odpověď na Story (volitelně s klíčovými slovy) nebo pro zmínku ve Story."
      />
    </RequireAccount>
  );
}
