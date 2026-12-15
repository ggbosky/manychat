import { AtSign } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button, Card, EmptyState } from "./ui";
import { useSession } from "@/lib/session";

/** Wraps account-scoped pages: without a connected account there is nothing real to show. */
export function RequireAccount({ children }: { children: ReactNode }) {
  const { account } = useSession();
  if (account) return <>{children}</>;
  return (
    <Card>
      <EmptyState
        icon={AtSign}
        title="Zatím nemáte připojený žádný účet"
        description="Připojte Instagram účet přes Meta, nebo si vytvořte testovací účet a vyzkoušejte automatizace v simulátoru bez odesílání zpráv."
        action={
          <Link to="/accounts">
            <Button variant="primary">Připojit účet</Button>
          </Link>
        }
      />
    </Card>
  );
}
