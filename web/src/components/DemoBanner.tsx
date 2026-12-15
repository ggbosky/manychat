import { FlaskConical, RotateCcw } from "lucide-react";
import { useState } from "react";
import { DEMO } from "@/lib/api";
import { useConfirm } from "./ui/overlay";

/** Visible on every screen of the static demo build so it is never mistaken for production. */
export function DemoBanner() {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  if (!DEMO) return null;
  const reset = async () => {
    if (!(await confirm({ title: "Smazat demo data?", description: "Smaže všechna data uložená v tomto prohlížeči (uživatele, automatizace, kontakty).", danger: true, confirmLabel: "Smazat" }))) return;
    setBusy(true);
    const m = await import("@demo/runtime");
    await m.resetDemo();
    window.location.href = import.meta.env.BASE_URL;
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-warning/30 bg-warning-soft px-4 py-2 text-xs text-warning">
      <FlaskConical className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <b>Demo režim (GitHub Pages).</b> Server běží přímo ve vašem prohlížeči, data se ukládají jen sem. Instagram zde připojit nelze – použijte testovací účet a simulátor. Pro ostrý provoz nasaďte aplikaci na Cloudflare (README).
      </span>
      <button onClick={reset} disabled={busy} className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium hover:bg-warning/15">
        <RotateCcw className="size-3.5" /> Smazat demo data
      </button>
    </div>
  );
}
