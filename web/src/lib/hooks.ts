import { useQuery, useQueryClient, type UseQueryOptions } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/overlay";
import { aApi } from "./api";
import { useSession } from "./session";

/** Account-scoped query. The key contains the account id, so data never mixes between accounts. */
export function useA<T = any>(path: string, opts: Partial<UseQueryOptions<T>> = {}) {
  const { account } = useSession();
  return useQuery<T>({ queryKey: ["a", account?.id, path], queryFn: () => aApi<T>(path), enabled: !!account, ...opts });
}

/** Runs a mutation with loading state, toast feedback and cache invalidation. */
export function useAction() {
  const qc = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(key: string, fn: () => Promise<T>, opts: { success?: string; invalidate?: unknown[][] | "account"; onError?: (e: unknown) => void } = {}) => {
      if (pending === key) return undefined; // double-click protection
      setPending(key);
      try {
        const r = await fn();
        if (opts.success) toast.success(opts.success);
        if (opts.invalidate === "account" || !opts.invalidate) await qc.invalidateQueries({ queryKey: ["a"] });
        else for (const k of opts.invalidate) await qc.invalidateQueries({ queryKey: k });
        return r;
      } catch (e) {
        if (opts.onError) opts.onError(e);
        else toast.error(e);
        return undefined;
      } finally {
        setPending(null);
      }
    },
    [pending, qc, toast],
  );
  return { run, pending };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useInterval(fn: () => void, ms: number | null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms == null) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** Tracks a CSS media query (portals ignore Tailwind's responsive classes on their parents). */
export function useMediaQuery(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const h = () => setMatch(m.matches);
    h();
    m.addEventListener("change", h);
    return () => m.removeEventListener("change", h);
  }, [query]);
  return match;
}
