import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AtSign, Aperture, BarChart3, Bell, Check, ChevronsUpDown, FlaskConical, Hash, LayoutDashboard, LayoutTemplate, LogOut, Menu,
  MessageCircle, MessagesSquare, Monitor, Moon, Plug, Plus, ScrollText, Settings, SlidersHorizontal, Sun, Tags, Users, Workflow, X, type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router";
import { Avatar, Badge } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtRelative } from "@/lib/format";
import { t, type I18nKey } from "@/lib/i18n";
import { DemoBanner } from "@/components/DemoBanner";
import { applyTheme, useSession, type Account } from "@/lib/session";

interface NavItem {
  to: string;
  key: I18nKey;
  icon: LucideIcon;
}
const NAV: { group?: I18nKey; items: NavItem[] }[] = [
  { items: [{ to: "/", key: "nav.dashboard", icon: LayoutDashboard }, { to: "/inbox", key: "nav.inbox", icon: MessagesSquare }] },
  {
    group: "nav.group.automation",
    items: [
      { to: "/automations", key: "nav.automations", icon: Workflow },
      { to: "/keywords", key: "nav.keywords", icon: Hash },
      { to: "/comments", key: "nav.comments", icon: MessageCircle },
      { to: "/stories", key: "nav.stories", icon: Aperture },
      { to: "/templates", key: "nav.templates", icon: LayoutTemplate },
      { to: "/simulator", key: "nav.simulator", icon: FlaskConical },
    ],
  },
  {
    group: "nav.group.crm",
    items: [
      { to: "/contacts", key: "nav.contacts", icon: Users },
      { to: "/tags", key: "nav.tags", icon: Tags },
      { to: "/fields", key: "nav.fields", icon: SlidersHorizontal },
    ],
  },
  { group: "nav.group.insights", items: [{ to: "/analytics", key: "nav.analytics", icon: BarChart3 }, { to: "/logs", key: "nav.logs", icon: ScrollText }] },
  {
    group: "nav.group.system",
    items: [
      { to: "/accounts", key: "nav.accounts", icon: AtSign },
      { to: "/integrations", key: "nav.integrations", icon: Plug },
      { to: "/settings", key: "nav.settings", icon: Settings },
    ],
  },
];

export function accountStatus(a: Account): { label: string; tone: "success" | "danger" | "warning" | "neutral" } {
  if (a.channel === "sandbox") return { label: "Testovací", tone: "warning" };
  if (a.status === "active") return { label: "Připojeno", tone: "success" };
  if (a.status === "token_expired") return { label: "Token vypršel", tone: "danger" };
  if (a.status === "disconnected") return { label: "Odpojeno", tone: "neutral" };
  return { label: "Chyba", tone: "danger" };
}

function AccountSwitcher() {
  const { accounts, account, selectAccount, can } = useSession();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const label = (a: Account) => (a.channel === "sandbox" ? a.name ?? "Testovací účet" : `@${a.username ?? a.external_id}`);
  const visible = accounts.filter((a) => a.status !== "disconnected");
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2.5 rounded-lg border border-line bg-surface-2 px-2.5 py-2 text-left transition-colors hover:border-line-strong">
        {account ? <Avatar src={account.avatar_url} name={label(account)} size={26} /> : <div className="size-[26px] rounded-full border border-dashed border-line-strong" />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{account ? label(account) : "Žádný účet"}</div>
          <div className="truncate text-[11px] text-muted">{account ? (account.channel === "sandbox" ? "Simulovaný kanál" : "Instagram") : "Připojte Instagram"}</div>
        </div>
        <ChevronsUpDown className="size-3.5 text-muted" />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1.5 rounded-xl border border-line bg-surface p-1 shadow-2xl animate-pop">
          {visible.map((a) => {
            const s = accountStatus(a);
            return (
              <button
                key={a.id}
                onClick={() => {
                  selectAccount(a.id);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-3"
              >
                <Avatar src={a.avatar_url} name={label(a)} size={22} />
                <span className="flex-1 truncate">{label(a)}</span>
                <Badge tone={s.tone}>{s.label}</Badge>
                {a.id === account?.id && <Check className="size-3.5 text-accent" />}
              </button>
            );
          })}
          {can("admin") && (
            <button
              onClick={() => {
                setOpen(false);
                nav("/accounts");
              }}
              className="mt-1 flex w-full items-center gap-2 rounded-lg border-t border-line px-2 py-2 text-[13px] text-muted hover:text-fg"
            >
              <Plus className="size-3.5" /> Připojit účet
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Notifications() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => api("/notifications"), refetchInterval: 60_000 });
  useEffect(() => {
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const markAll = async () => {
    await api("/notifications/read", { body: {} });
    qc.invalidateQueries({ queryKey: ["notifications"] });
  };
  // Kinds the user switched off in Settings are hidden from the bell (they stay in system logs).
  const { user } = useSession();
  const prefs = user.notify_prefs ?? {};
  const items = (q.data?.notifications ?? []).filter((n: any) => prefs[n.kind] !== false);
  const unread = items.filter((n: any) => !n.read_at).length;
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative rounded-lg p-2 text-muted transition-colors hover:bg-surface-3 hover:text-fg" aria-label="Upozornění">
        <Bell className="size-[18px]" />
        {unread > 0 && <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-danger text-[10px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-2 w-[min(380px,calc(100vw-1.5rem))] rounded-xl border border-line bg-surface shadow-2xl animate-pop">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="text-sm font-semibold">Upozornění</span>
            {unread > 0 && (
              <button onClick={markAll} className="text-xs text-accent hover:underline">
                Označit vše jako přečtené
              </button>
            )}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {items.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-muted">Žádná upozornění. Vše běží, jak má.</p>}
            {items.map((n: any) => (
              <div key={n.id} className={cn("border-b border-line px-4 py-3 last:border-0", !n.read_at && "bg-accent-soft/40")}>
                <div className="flex items-start gap-2">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", n.severity === "error" ? "bg-danger" : n.severity === "warning" ? "bg-warning" : "bg-accent")} />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium">{n.title}</div>
                    {n.body && <div className="mt-0.5 line-clamp-2 text-xs text-muted">{n.body}</div>}
                    <div className="mt-1 text-[11px] text-muted">{fmtRelative(n.created_at)}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ThemeToggle() {
  const [theme, setTheme] = useState(() => localStorage.getItem("fd-theme") || "dark");
  const next = theme === "dark" ? "light" : theme === "light" ? "system" : "dark";
  const Icon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  return (
    <button
      onClick={() => {
        applyTheme(next);
        setTheme(next);
        api("/auth/me", { method: "PATCH", body: { theme: next } }).catch(() => {});
      }}
      className="rounded-lg p-2 text-muted hover:bg-surface-3 hover:text-fg"
      aria-label="Přepnout vzhled"
      title={`Vzhled: ${theme === "dark" ? "tmavý" : theme === "light" ? "světlý" : "podle systému"}`}
    >
      <Icon className="size-4" />
    </button>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const logout = async () => {
    await api("/auth/logout", { body: {} }).catch(() => {});
    qc.clear();
    window.location.href = `${import.meta.env.BASE_URL}login`;
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-7" />
        <span className="text-[15px] font-semibold tracking-tight">FlowDesk</span>
      </div>
      <div className="px-3 pb-3">
        <AccountSwitcher />
      </div>
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 pb-4">
        {NAV.map((g, i) => (
          <div key={i}>
            {g.group && <div className="mb-1 px-2.5 text-[11px] font-medium uppercase tracking-wider text-muted/80">{t(g.group)}</div>}
            <div className="space-y-0.5">
              {g.items.map((it) => (
                <NavLink
                  key={it.to}
                  to={it.to}
                  end={it.to === "/"}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      "group flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13.5px] transition-colors",
                      isActive ? "bg-surface-3 font-medium text-fg" : "text-fg-2 hover:bg-surface-2 hover:text-fg",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <it.icon className={cn("size-4 transition-colors", isActive ? "text-accent" : "text-muted group-hover:text-fg-2")} />
                      {t(it.key)}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="flex items-center gap-2 border-t border-line px-3 py-3">
        <Avatar name={user.name} size={30} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{user.name}</div>
          <div className="truncate text-[11px] text-muted">{user.email}</div>
        </div>
        <ThemeToggle />
        <button onClick={logout} className="rounded-lg p-2 text-muted hover:bg-surface-3 hover:text-fg" aria-label="Odhlásit" title="Odhlásit">
          <LogOut className="size-4" />
        </button>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobile, setMobile] = useState(false);
  const loc = useLocation();
  const full = loc.pathname.startsWith("/automations/") || loc.pathname.startsWith("/inbox");
  return (
    <div className="flex h-full">
      <aside className="hidden w-[248px] shrink-0 border-r border-line bg-surface lg:block">
        <Sidebar />
      </aside>
      {mobile && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/50 animate-in" onClick={() => setMobile(false)} />
          <aside className="absolute inset-y-0 left-0 w-[272px] border-r border-line bg-surface shadow-2xl animate-in">
            <button className="absolute right-3 top-4 rounded-md p-1 text-muted" onClick={() => setMobile(false)} aria-label="Zavřít menu">
              <X className="size-4" />
            </button>
            <Sidebar onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <DemoBanner />
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/70 px-4 backdrop-blur lg:px-6">
          <button className="rounded-lg p-2 text-muted hover:bg-surface-3 lg:hidden" onClick={() => setMobile(true)} aria-label="Menu">
            <Menu className="size-5" />
          </button>
          <div className="flex-1" />
          <Notifications />
        </header>
        <main className={cn("min-h-0 flex-1", full ? "overflow-hidden" : "overflow-y-auto")}>
          {full ? children : <div className="mx-auto w-full max-w-[1280px] px-4 py-6 animate-in sm:px-6 lg:px-8 lg:py-8">{children}</div>}
        </main>
      </div>
    </div>
  );
}
