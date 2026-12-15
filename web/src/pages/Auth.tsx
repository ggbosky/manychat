import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Button, Field, Input } from "@/components/ui";
import { api } from "@/lib/api";

function AuthLayout({ title, subtitle, children }: { title: string; subtitle: ReactNode; children: ReactNode }) {
  return (
    <div className="relative flex min-h-full items-center justify-center overflow-hidden px-4 py-12">
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[780px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,var(--accent-soft),transparent)] blur-2xl" />
      <div className="relative w-full max-w-[380px] animate-pop">
        <div className="mb-8 flex flex-col items-center text-center">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="mb-5 size-11" />
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted">{subtitle}</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-card">{children}</div>
        <p className="mt-6 text-center text-xs text-muted">
          <Link to="/privacy" className="hover:text-fg">Ochrana soukromí</Link> · <Link to="/terms" className="hover:text-fg">Podmínky</Link>
        </p>
      </div>
    </div>
  );
}

function useAuthSubmit(path: string) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const submit = async (body: unknown) => {
    setError(null);
    setLoading(true);
    try {
      await api(path, { body });
      await qc.invalidateQueries({ queryKey: ["me"] });
      const next = params.get("next");
      nav(next && next.startsWith("/") && !next.startsWith("//") ? next : "/", { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  return { submit, error, loading };
}

export function LoginPage() {
  const { submit, error, loading } = useAuthSubmit("/auth/login");
  const status = useQuery({ queryKey: ["auth-status"], queryFn: () => api("/auth/status") });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit({ email, password });
  };
  return (
    <AuthLayout title="Přihlášení do FlowDesku" subtitle="Automatizace Instagramu pod vaší kontrolou.">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="E-mail">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Heslo">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</p>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={loading}>
          Přihlásit se
        </Button>
      </form>
      {status.data?.signupAllowed && (
        <p className="mt-5 text-center text-[13px] text-muted">
          Nemáte účet?{" "}
          <Link to="/signup" className="font-medium text-accent hover:underline">
            Zaregistrujte se
          </Link>
        </p>
      )}
    </AuthLayout>
  );
}

export function SignupPage() {
  const { submit, error, loading } = useAuthSubmit("/auth/signup");
  const status = useQuery({ queryKey: ["auth-status"], queryFn: () => api("/auth/status") });
  const [form, setForm] = useState({ name: "", email: "", password: "", workspace: "" });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  if (status.data && !status.data.signupAllowed)
    return (
      <AuthLayout title="Registrace je vypnutá" subtitle="Účet vám může vytvořit správce v Nastavení → Tým.">
        <Link to="/login">
          <Button className="w-full">Zpět na přihlášení</Button>
        </Link>
      </AuthLayout>
    );
  return (
    <AuthLayout title="Vytvořit účet" subtitle="První registrovaný uživatel se stane vlastníkem.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(form);
        }}
        className="space-y-4"
      >
        <Field label="Jméno">
          <Input required value={form.name} onChange={set("name")} autoComplete="name" />
        </Field>
        <Field label="E-mail">
          <Input type="email" required value={form.email} onChange={set("email")} autoComplete="email" />
        </Field>
        <Field label="Heslo" hint="Alespoň 10 znaků.">
          <Input type="password" required minLength={10} value={form.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <Field label="Název firmy / projektu (volitelné)">
          <Input value={form.workspace} onChange={set("workspace")} />
        </Field>
        {error && <p className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">{error}</p>}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={loading}>
          Vytvořit účet
        </Button>
      </form>
      <p className="mt-5 text-center text-[13px] text-muted">
        Už máte účet?{" "}
        <Link to="/login" className="font-medium text-accent hover:underline">
          Přihlaste se
        </Link>
      </p>
    </AuthLayout>
  );
}
