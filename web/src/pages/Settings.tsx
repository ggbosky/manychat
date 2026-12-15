import { useQuery } from "@tanstack/react-query";
import { Download, LogOut, Monitor, Moon, Sun, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { Badge, Button, Card, CardHeader, ErrorState, Field, IconButton, Input, PageHeader, Select, Skeleton, Switch, Tabs } from "@/components/ui";
import { Modal, useConfirm, useToast } from "@/components/ui/overlay";
import { api, download } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtDateTime, fmtRelative } from "@/lib/format";
import { LANGUAGES } from "@/lib/i18n";
import { useAction } from "@/lib/hooks";
import { applyTheme, useSession, type Role } from "@/lib/session";

type Tab = "profile" | "security" | "workspace" | "data";
export const NOTIFY_KINDS: Record<string, string> = {
  account_disconnected: "Odpojený účet",
  token_invalid: "Neplatný nebo expirující token",
  webhook_error: "Chyby zpracování webhooků",
  send_failed: "Neodeslané zprávy",
  automation_error: "Chyby automatizací",
  limit: "Překročené limity",
};
const ROLE_LABELS: Record<Role, string> = { owner: "Vlastník", admin: "Administrátor", agent: "Agent (inbox, kontakty)", viewer: "Jen čtení" };

export function SettingsPage() {
  const { can } = useSession();
  const [tab, setTab] = useState<Tab>("profile");
  return (
    <>
      <PageHeader title="Nastavení" />
      <div className="mb-5">
        <Tabs
          value={tab}
          onChange={setTab}
          items={[
            { value: "profile", label: "Profil a vzhled" },
            { value: "security", label: "Zabezpečení" },
            ...(can("admin") ? [{ value: "workspace" as Tab, label: "Tým a provoz" }] : []),
            { value: "data", label: "Data a soukromí" },
          ]}
        />
      </div>
      {tab === "profile" && <Profile />}
      {tab === "security" && <Security />}
      {tab === "workspace" && <Workspace />}
      {tab === "data" && <DataPrivacy />}
    </>
  );
}

function Profile() {
  const { user, refresh } = useSession();
  const [name, setName] = useState(user.name);
  const [tz, setTz] = useState(user.timezone);
  const [prefs, setPrefs] = useState<Record<string, boolean>>(user.notify_prefs ?? {});
  const { run, pending } = useAction();
  const zones = (Intl as any).supportedValuesOf?.("timeZone") ?? [user.timezone];

  const patch = (body: object, msg = "Uloženo.") => run("me", async () => { await api("/auth/me", { method: "PATCH", body }); refresh(); }, { success: msg, invalidate: [] });
  const setTheme = (theme: string) => {
    applyTheme(theme);
    patch({ theme }, "Vzhled uložen.");
  };

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Profil" />
        <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); patch({ name, timezone: tz }); }}>
          <Field label="Jméno"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="E-mail" hint="E-mail slouží k přihlášení a nelze ho zde změnit."><Input value={user.email} disabled /></Field>
          <Field label="Jazyk rozhraní">
            <Select value={user.locale} onChange={(e) => patch({ locale: e.target.value })}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code} disabled={!l.available}>{l.label}</option>)}
            </Select>
          </Field>
          <Field label="Časové pásmo">
            <Select value={tz} onChange={(e) => setTz(e.target.value)}>
              {zones.map((z: string) => <option key={z} value={z}>{z}</option>)}
            </Select>
          </Field>
          <Button type="submit" variant="primary" loading={pending === "me"} disabled={!name.trim()}>Uložit profil</Button>
        </form>
      </Card>
      <div className="space-y-4">
        <Card>
          <CardHeader title="Vzhled" />
          <div className="grid grid-cols-3 gap-3 p-5">
            {[
              { v: "dark", label: "Tmavý", icon: Moon },
              { v: "light", label: "Světlý", icon: Sun },
              { v: "system", label: "Podle systému", icon: Monitor },
            ].map((o) => (
              <button key={o.v} onClick={() => setTheme(o.v)} className={cn("flex flex-col items-center gap-2 rounded-xl border p-4 text-[13px] transition-colors", user.theme === o.v ? "border-accent bg-accent-soft text-fg" : "border-line text-fg-2 hover:border-line-strong")}>
                <o.icon className="size-5" />
                {o.label}
              </button>
            ))}
          </div>
        </Card>
        <Card>
          <CardHeader title="Upozornění v aplikaci" description="Které typy upozornění se zobrazují ve zvonečku. Chyby se vždy zapisují do systémových logů." />
          <div className="space-y-3 p-5">
            {Object.entries(NOTIFY_KINDS).map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-3 text-[13px]">
                <span>{label}</span>
                <Switch checked={prefs[k] !== false} onChange={(v) => { const n = { ...prefs, [k]: v }; setPrefs(n); patch({ notify_prefs: n }, "Nastavení upozornění uloženo."); }} label={label} />
              </div>
            ))}
            <p className="text-xs text-muted">E-mailová upozornění nejsou ve verzi 1 k dispozici (vyžadují externí e-mailovou službu).</p>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Security() {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [next2, setNext2] = useState("");
  const { run, pending } = useAction();
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api<any>("/auth/me/sessions") });
  const mismatch = next2.length > 0 && next !== next2;

  const change = async () => {
    const ok = await run("pwd", () => api("/auth/me/password", { body: { current: cur, next } }), { success: "Heslo změněno. Ostatní relace byly odhlášeny.", invalidate: [["sessions"]] });
    if (ok) {
      setCur("");
      setNext("");
      setNext2("");
    }
  };
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Změna hesla" description="Minimálně 10 znaků. Hesla jsou uložena jako PBKDF2-SHA256 hash." />
        <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); change(); }}>
          <Field label="Současné heslo"><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label="Nové heslo"><Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <Field label="Nové heslo znovu" error={mismatch ? "Hesla se neshodují." : null}><Input type="password" autoComplete="new-password" value={next2} onChange={(e) => setNext2(e.target.value)} /></Field>
          <Button type="submit" variant="primary" loading={pending === "pwd"} disabled={!cur || next.length < 10 || next !== next2}>Změnit heslo</Button>
        </form>
      </Card>
      <Card>
        <CardHeader
          title="Aktivní přihlášení"
          actions={<Button size="sm" variant="ghost" icon={LogOut} loading={pending === "revoke"} onClick={() => run("revoke", () => api("/auth/me/sessions/revoke-others", { body: {} }), { success: "Ostatní relace odhlášeny.", invalidate: [["sessions"]] })}>Odhlásit ostatní</Button>}
        />
        {sessions.isLoading ? <Skeleton className="m-5 h-24" /> : sessions.error ? <div className="p-5"><ErrorState error={sessions.error} /></div> : (
          <ul className="divide-y divide-line">
            {sessions.data.sessions.map((s: any) => (
              <li key={s.id} className="px-5 py-3 text-[13px]">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{s.user_agent || "Neznámý prohlížeč"}</span>
                  {s.current && <Badge tone="success">toto zařízení</Badge>}
                </div>
                <div className="text-xs text-muted">IP {s.ip ?? "–"} · naposledy {fmtRelative(s.last_seen_at)} · přihlášeno {fmtDateTime(s.created_at)}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function Workspace() {
  const { user, role } = useSession();
  const q = useQuery({ queryKey: ["workspace"], queryFn: () => api<any>("/workspace") });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [form, setForm] = useState<any>(null);
  const [invite, setInvite] = useState<{ email: string; name: string; role: Role; password: string } | null>(null);
  useEffect(() => {
    if (q.data && !form) setForm({ name: q.data.workspace.name, ...q.data.settings });
  }, [q.data, form]);
  if (q.isLoading || !form) return <Skeleton className="h-64" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;

  const save = () =>
    run("ws", () => api("/workspace", { method: "PATCH", body: { name: form.name, settings: { log_retention_days: Number(form.log_retention_days), human_takeover_hours: Number(form.human_takeover_hours), human_agent_tag: form.human_agent_tag } } }), {
      success: "Nastavení uloženo.",
      invalidate: [["workspace"]],
    });

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Provoz" />
        <div className="space-y-4 p-5">
          <Field label="Název pracovního prostoru"><Input value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Uchovávání logů (dny)" hint="7–365 dní. Starší systémové logy a podrobnosti běhů se automaticky mažou.">
            <Input type="number" min={7} max={365} value={form.log_retention_days} onChange={(e) => setForm({ ...form, log_retention_days: e.target.value })} />
          </Field>
          <Field label="Automatické vrácení botovi po převzetí (hodiny)" hint="0 = konverzace zůstane převzatá, dokud ji agent ručně nevrátí.">
            <Input type="number" min={0} max={720} value={form.human_takeover_hours} onChange={(e) => setForm({ ...form, human_takeover_hours: e.target.value })} />
          </Field>
          <div className="flex items-start justify-between gap-4 rounded-lg border border-line p-3">
            <div className="text-[13px]">
              <div className="font-medium">Tag HUMAN_AGENT</div>
              <div className="text-xs text-muted">Umožní agentům ručně odpovídat až 7 dní po poslední zprávě uživatele. Zapněte <b>jen pokud vám Meta funkci Human Agent schválila</b> – jinak bude Instagram odeslání odmítat.</div>
            </div>
            <Switch checked={!!form.human_agent_tag} onChange={(v) => setForm({ ...form, human_agent_tag: v })} label="HUMAN_AGENT" />
          </div>
          <Button variant="primary" loading={pending === "ws"} onClick={save}>Uložit</Button>
        </div>
      </Card>
      <Card>
        <CardHeader title="Tým a role" actions={<Button size="sm" variant="secondary" icon={UserPlus} onClick={() => setInvite({ email: "", name: "", role: "agent", password: "" })}>Přidat člena</Button>} />
        <ul className="divide-y divide-line">
          {q.data.members.map((m: any) => (
            <li key={m.id} className="flex items-center gap-3 px-5 py-3 text-[13px]">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{m.name}{m.id === user.id && <span className="text-muted"> (vy)</span>}</div>
                <div className="truncate text-xs text-muted">{m.email}</div>
              </div>
              <Select
                className="h-8 w-auto"
                value={m.role}
                disabled={m.id === user.id || (m.role === "owner" && role !== "owner")}
                onChange={(e) => run(`role-${m.id}`, () => api(`/workspace/members/${m.id}`, { method: "PATCH", body: { role: e.target.value } }), { success: "Role změněna.", invalidate: [["workspace"]] })}
              >
                {(Object.keys(ROLE_LABELS) as Role[]).filter((r) => r !== "owner" || role === "owner" || m.role === "owner").map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </Select>
              {m.id !== user.id && m.role !== "owner" && (
                <IconButton icon={Trash2} label="Odebrat" onClick={async () => {
                  if (await confirm({ title: `Odebrat ${m.name}?`, description: "Ztratí přístup k tomuto pracovnímu prostoru.", danger: true, confirmLabel: "Odebrat" }))
                    run(`rm-${m.id}`, () => api(`/workspace/members/${m.id}`, { method: "DELETE" }), { success: "Člen odebrán.", invalidate: [["workspace"]] });
                }} />
              )}
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-5 py-3 text-xs text-muted">Agent může odpovídat v Inboxu a upravovat kontakty. Automatizace, štítky, pole a účty spravuje administrátor.</p>
      </Card>
      <Modal
        open={!!invite}
        onClose={() => setInvite(null)}
        title="Přidat člena týmu"
        description="Vytvoří uživatelský účet s počátečním heslem, které mu předáte bezpečnou cestou. Pokud účet s tímto e-mailem existuje, jen se přidá do týmu (heslo se nemění)."
        footer={<><Button variant="ghost" onClick={() => setInvite(null)}>Zrušit</Button><Button variant="primary" loading={pending === "invite"} onClick={async () => { if (await run("invite", () => api("/workspace/members", { body: invite }), { success: "Člen přidán.", invalidate: [["workspace"]] })) setInvite(null); }}>Přidat</Button></>}
      >
        {invite && (
          <div className="space-y-4">
            <Field label="Jméno"><Input value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} /></Field>
            <Field label="E-mail"><Input type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} /></Field>
            <Field label="Role">
              <Select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as Role })}>
                {(["admin", "agent", "viewer"] as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </Select>
            </Field>
            <Field label="Počáteční heslo" hint="Min. 10 znaků. Uživatel si ho po přihlášení změní v Nastavení."><Input type="password" autoComplete="new-password" value={invite.password} onChange={(e) => setInvite({ ...invite, password: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

function DataPrivacy() {
  const { can } = useSession();
  const { run, pending } = useAction();
  const toast = useToast();
  const [del, setDel] = useState(false);
  const [pwd, setPwd] = useState("");
  const [word, setWord] = useState("");
  const deleteMe = async () => {
    const r = await run("del", () => api("/auth/me/delete", { body: { password: pwd, confirm: word } }), { invalidate: [] });
    if (r) {
      toast.success("Účet byl smazán.");
      window.location.assign(`${import.meta.env.BASE_URL}login`);
    }
  };
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader title="Export dat" description="Strojově čitelný export (JSON) – právo na přenositelnost údajů." />
        <div className="flex flex-wrap gap-2 p-5">
          <Button variant="secondary" icon={Download} loading={pending === "exp-me"} onClick={() => run("exp-me", () => download("/auth/me/export", "flowdesk-moje-udaje.json"), { invalidate: [] })}>Moje osobní údaje</Button>
          {can("owner") && <Button variant="secondary" icon={Download} loading={pending === "exp-ws"} onClick={() => run("exp-ws", () => download("/workspace/export", "flowdesk-export.json"), { invalidate: [] })}>Celý pracovní prostor</Button>}
        </div>
        <p className="border-t border-line px-5 py-3 text-xs text-muted">Export kontaktů (CSV/JSON) a export údajů jednoho kontaktu najdete v sekci Kontakty. Přístupové tokeny se nikdy neexportují.</p>
      </Card>
      <Card className="border-danger/40">
        <CardHeader title="Smazání účtu" description="Trvale smaže váš uživatelský účet. Pracovní prostory, kde jste jediným vlastníkem, se smažou se všemi daty (účty, kontakty, zprávy, automatizace)." />
        <div className="p-5"><Button variant="danger" icon={Trash2} onClick={() => setDel(true)}>Smazat můj účet</Button></div>
      </Card>
      <Card className="p-5 text-xs leading-relaxed text-muted xl:col-span-2">
        <b className="text-fg-2">Zálohy databáze:</b> Cloudflare D1 uchovává historii změn (Time Travel) a umožňuje obnovu do libovolného bodu za posledních 7 dní (bezplatný tarif) – viz README, sekce Zálohy. Pravidelný export: <code>npx wrangler d1 export flowdesk --remote --output zaloha.sql</code>.
      </Card>
      <Modal
        open={del}
        onClose={() => setDel(false)}
        title="Opravdu smazat účet?"
        description="Akci nelze vrátit."
        footer={<><Button variant="ghost" onClick={() => setDel(false)}>Zrušit</Button><Button variant="danger" loading={pending === "del"} disabled={!pwd || word !== "SMAZAT"} onClick={deleteMe}>Smazat natrvalo</Button></>}
      >
        <div className="space-y-4">
          <Field label="Heslo"><Input type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} /></Field>
          <Field label='Pro potvrzení napište „SMAZAT“'><Input value={word} onChange={(e) => setWord(e.target.value)} /></Field>
        </div>
      </Modal>
    </div>
  );
}
