import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, setApiAccount } from "./api";

export interface User {
  id: string;
  email: string;
  name: string;
  locale: string;
  timezone: string;
  theme: "dark" | "light" | "system";
  notify_prefs: Record<string, boolean>;
}

export interface Account {
  id: string;
  channel: "instagram" | "sandbox";
  external_id: string;
  username: string | null;
  name: string | null;
  avatar_url: string | null;
  status: string;
  status_detail: string | null;
  has_token: boolean;
  token_expires_at: number | null;
  token_refreshed_at: number | null;
  permissions: string[];
  webhook_subscribed: number;
  last_webhook_at: number | null;
  created_at: number;
}

export type Role = "owner" | "admin" | "agent" | "viewer";
const RANK: Record<Role, number> = { viewer: 0, agent: 1, admin: 2, owner: 3 };

interface SessionCtx {
  user: User;
  role: Role;
  workspaceId: string;
  accounts: Account[];
  account: Account | null;
  selectAccount: (id: string) => void;
  can: (min: Role) => boolean;
  refresh: () => void;
}

const Ctx = createContext<SessionCtx | null>(null);

export function applyTheme(theme: string) {
  localStorage.setItem("fd-theme", theme);
  const t = theme === "system" ? (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : theme;
  document.documentElement.className = t;
}

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: (state: "loading" | "anon") => ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api("/auth/me"), retry: false, staleTime: 60_000 });
  const accounts = useQuery({ queryKey: ["accounts"], queryFn: () => api<{ accounts: Account[] }>("/accounts"), enabled: me.isSuccess });
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem("fd-account"));

  useEffect(() => {
    const h = () => qc.setQueryData(["me"], null);
    window.addEventListener("fd:unauthorized", h);
    return () => window.removeEventListener("fd:unauthorized", h);
  }, [qc]);

  useEffect(() => {
    if (me.data?.user) {
      applyTheme(me.data.user.theme);
      localStorage.setItem("fd-tz", me.data.user.timezone);
    }
  }, [me.data]);

  const list = accounts.data?.accounts ?? [];
  const visible = list.filter((a) => a.status !== "disconnected" || a.id === selected);
  const account = visible.find((a) => a.id === selected) ?? visible.find((a) => a.channel === "instagram") ?? visible[0] ?? null;
  setApiAccount(account?.id ?? null);

  const selectAccount = useCallback(
    (id: string) => {
      localStorage.setItem("fd-account", id);
      setSelected(id);
      setApiAccount(id);
      // Account-scoped data must not leak between accounts in the cache.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] === "a" });
    },
    [qc],
  );

  const value = useMemo<SessionCtx | null>(
    () =>
      me.data?.user
        ? {
            user: me.data.user,
            role: me.data.role,
            workspaceId: me.data.workspaceId,
            accounts: list,
            account,
            selectAccount,
            can: (min: Role) => RANK[me.data.role as Role] >= RANK[min],
            refresh: () => {
              qc.invalidateQueries({ queryKey: ["me"] });
              qc.invalidateQueries({ queryKey: ["accounts"] });
            },
          }
        : null,
    [me.data, list, account, selectAccount, qc],
  );

  if (me.isLoading || (me.isSuccess && me.data && accounts.isLoading)) return <>{fallback("loading")}</>;
  if (!value) return <>{fallback("anon")}</>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useSession outside SessionProvider");
  return c;
}

/** Query key helper for account-scoped data (cleared on account switch). */
export const aKey = (...parts: unknown[]) => ["a", ...parts];
