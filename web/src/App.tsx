import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { AppShell } from "./components/layout/AppShell";
import { Spinner } from "./components/ui";
import { SessionProvider } from "./lib/session";
import { AccountsPage } from "./pages/Accounts";
import { LoginPage, SignupPage } from "./pages/Auth";
import { AutomationsPage } from "./pages/Automations";
import { CommentsPage } from "./pages/Comments";
import { ContactsPage } from "./pages/Contacts";
import { FieldsPage } from "./pages/Fields";
import { InboxPage } from "./pages/Inbox";
import { IntegrationsPage } from "./pages/Integrations";
import { KeywordsPage } from "./pages/Keywords";
import { LegalPage } from "./pages/Legal";
import { LogsPage } from "./pages/Logs";
import { SettingsPage } from "./pages/Settings";
import { SimulatorPage } from "./pages/Simulator";
import { StoriesPage } from "./pages/Stories";
import { TagsPage } from "./pages/Tags";
import { TemplatesPage } from "./pages/Templates";

// Heavy pages (React Flow, charts) are split into separate chunks.
const AutomationEditorPage = lazy(() => import("./pages/AutomationEditor").then((m) => ({ default: m.AutomationEditorPage })));
const AnalyticsPage = lazy(() => import("./pages/Analytics").then((m) => ({ default: m.AnalyticsPage })));
const DashboardPage = lazy(() => import("./pages/Dashboard").then((m) => ({ default: m.DashboardPage })));

function FullscreenSpinner() {
  return (
    <div className="flex h-full items-center justify-center">
      <Spinner className="size-6" />
    </div>
  );
}

export function App() {
  const loc = useLocation();
  // Public pages (no session needed): legal texts required by Meta App Review.
  if (/^\/(privacy|terms|data-deletion)$/.test(loc.pathname)) return <LegalPage kind={loc.pathname.slice(1) as "privacy" | "terms" | "data-deletion"} />;
  return (
    <SessionProvider
      fallback={(state) =>
        state === "loading" ? (
          <FullscreenSpinner />
        ) : (
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="*" element={<Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />} />
          </Routes>
        )
      }
    >
      <AppShell>
        <Suspense fallback={<FullscreenSpinner />}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/inbox/:id" element={<InboxPage />} />
          <Route path="/automations" element={<AutomationsPage />} />
          <Route path="/automations/:id" element={<AutomationEditorPage />} />
          <Route path="/keywords" element={<KeywordsPage />} />
          <Route path="/comments" element={<CommentsPage />} />
          <Route path="/stories" element={<StoriesPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/simulator" element={<SimulatorPage />} />
          <Route path="/contacts" element={<ContactsPage />} />
          <Route path="/tags" element={<TagsPage />} />
          <Route path="/fields" element={<FieldsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/logs" element={<LogsPage />} />
          <Route path="/accounts" element={<AccountsPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/signup" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </AppShell>
    </SessionProvider>
  );
}
