import { en } from "@snapotter/shared";
import { Component, type ErrorInfo, lazy, type ReactNode, Suspense, useEffect } from "react";
import {
  type ClientOnErrorFunction,
  createBrowserRouter,
  Navigate,
  Outlet,
  useHref,
  useLocation,
} from "react-router";
// The /dom build injects ReactDOM.flushSync; the bare one leaves it undefined
// and degrades view transitions and flushSync navigations to a console warning.
import { RouterProvider } from "react-router/dom";
import { Toaster, toast } from "sonner";
import { appUrl, BASE_PATH } from "@/lib/app-url";
import { CommandPalette } from "./components/common/command-palette";
import { ConnectionMonitor } from "./components/common/connection-monitor";
import { KeyboardShortcutProvider } from "./components/common/keyboard-shortcut-provider";
import { MigrationBanner } from "./components/common/migration-banner";
import { NavigationGuard } from "./components/common/navigation-guard";
import { RouteAnnouncer } from "./components/common/route-announcer";
import { UsageSurveyOverlay } from "./components/onboarding/usage-survey-overlay";
import { I18nProvider } from "./contexts/i18n-context";
import { useAuth } from "./hooks/use-auth";
import { useMobile } from "./hooks/use-mobile";
import { fetchRecentTools } from "./hooks/use-recent-tools";
import { applyInstanceAnalytics } from "./lib/analytics";
import { AUTH_GUARD_UNGATED_PATHS } from "./lib/auth-routes";
import { reportRenderError } from "./lib/report-render-error";
import { useAnalyticsStore } from "./stores/analytics-store";

// Lazy-load all pages so each page's JS (and its icons/deps) is only
// downloaded when the user navigates there, shrinking the main bundle.
const AutomatePage = lazy(() =>
  import("./pages/automate-page").then((m) => ({ default: m.AutomatePage })),
);
const ChangePasswordPage = lazy(() =>
  import("./pages/change-password-page").then((m) => ({ default: m.ChangePasswordPage })),
);
const FilesPage = lazy(() => import("./pages/files-page").then((m) => ({ default: m.FilesPage })));
const HomePage = lazy(() => import("./pages/home-page").then((m) => ({ default: m.HomePage })));
const LoginPage = lazy(() => import("./pages/login-page").then((m) => ({ default: m.LoginPage })));
const PrivacyPolicyPage = lazy(() =>
  import("./pages/privacy-policy-page").then((m) => ({ default: m.PrivacyPolicyPage })),
);
const EditorPage = lazy(() =>
  import("./pages/editor-page").then((m) => ({ default: m.EditorPage })),
);
const ToolPage = lazy(() => import("./pages/tool-page").then((m) => ({ default: m.ToolPage })));
const NotFoundPage = lazy(() =>
  import("./pages/not-found-page").then((m) => ({ default: m.NotFoundPage })),
);

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportRenderError(error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-dvh items-center justify-center bg-background text-foreground">
          <div className="text-center space-y-4 max-w-md px-6">
            <h1 className="text-xl font-semibold">{en.common.somethingWentWrong}</h1>
            <p className="text-sm text-muted-foreground">
              {this.state.error?.message || en.common.unexpectedError}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, error: null });
                window.location.href = appUrl("/");
              }}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium"
            >
              {en.common.goHome}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { loading, authEnabled, isAuthenticated, mustChangePassword } = useAuth();
  const location = useLocation();

  // Recent tools follow the account like pins (#5454). Start the sync as soon
  // as the auth mode is known on any route, so a direct tool link records
  // recents too; with auth off it is a no-op and the list stays local.
  useEffect(() => {
    if (loading) return;
    if (authEnabled && !isAuthenticated) return;
    void fetchRecentTools(authEnabled);
  }, [authEnabled, isAuthenticated, loading]);

  // When auth is disabled, redirect away from login/change-password to prevent escalation
  if (
    !loading &&
    !authEnabled &&
    (location.pathname === "/login" || location.pathname === "/change-password")
  ) {
    return <Navigate to="/" replace />;
  }

  // Don't guard the login or change-password pages
  if (AUTH_GUARD_UNGATED_PATHS.has(location.pathname)) {
    return <>{children}</>;
  }

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background text-foreground">
        <div className="text-center space-y-3">
          <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-muted-foreground">{en.common.loading}</p>
        </div>
      </div>
    );
  }

  if (authEnabled && !isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Force password change before allowing access to the app
  if (authEnabled && mustChangePassword) {
    return <Navigate to="/change-password" replace />;
  }

  return <>{children}</>;
}

// Single page-level loading fallback, shown while JS for a route downloads.
function PageLoader() {
  return (
    <div className="flex h-dvh items-center justify-center bg-background text-foreground">
      <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

/**
 * Everything that wraps every page. A layout route rather than JSX nesting
 * because useBlocker (the navigation guard) requires a data router.
 */
function RootLayout() {
  // <base href> makes a bare "#main-content" resolve to the app root, which
  // would load the home page. Point at the current page and move focus in place.
  const { pathname, search } = useLocation();
  const skipHref = `${useHref({ pathname, search })}#main-content`;
  // A data router wraps the root match in its own error boundary, so without
  // this the "Unexpected Application Error!" screen would replace our fallback
  // and componentDidCatch would never run (no crash event, no Sentry report).
  // Ours sits closer to the pages, so it catches first.
  return (
    <ErrorBoundary>
      <nav aria-label={en.a11y.skipToContent}>
        <a
          href={skipHref}
          onClick={(event) => {
            event.preventDefault();
            document.getElementById("main-content")?.focus();
          }}
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:start-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-primary focus:text-primary-foreground focus:rounded-lg focus:text-sm focus:font-medium focus:shadow-lg"
        >
          {en.a11y.skipToContent}
        </a>
      </nav>
      <RouteAnnouncer />
      <KeyboardShortcutProvider>
        <AuthGuard>
          <NavigationGuard />
          <MigrationBanner />
          <UsageSurveyOverlay />
          {!AUTH_GUARD_UNGATED_PATHS.has(pathname) && <CommandPalette />}
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </AuthGuard>
      </KeyboardShortcutProvider>
    </ErrorBoundary>
  );
}

/**
 * Anything that throws above the layout route's ErrorBoundary lands in
 * react-router's own boundary, which reports nothing and, in the production
 * build, prints the raw stack to the page. Reporting only: react-router owns
 * whatever gets rendered.
 */
const reportRouterError: ClientOnErrorFunction = (error, { errorInfo }) =>
  reportRenderError(error, errorInfo);

const router = createBrowserRouter(
  [
    {
      element: <RootLayout />,
      children: [
        { path: "/login", element: <LoginPage /> },
        { path: "/change-password", element: <ChangePasswordPage /> },
        { path: "/automate", element: <AutomatePage /> },
        { path: "/files", element: <FilesPage /> },
        { path: "/privacy", element: <PrivacyPolicyPage /> },
        { path: "/editor", element: <EditorPage /> },
        // Section URLs mirror the tool URL shape (/image, /image/resize), but
        // the tool list is the home page's filtered view. Send each section
        // there so the URL opens that filter instead of the 404 route (#4432).
        // /files is left out: it already has its own page.
        { path: "/image", element: <Navigate to="/?section=image" replace /> },
        { path: "/video", element: <Navigate to="/?section=video" replace /> },
        { path: "/audio", element: <Navigate to="/?section=audio" replace /> },
        { path: "/pdf", element: <Navigate to="/?section=pdf" replace /> },
        // Legacy 1.x color tools were consolidated into adjust-colors;
        // redirect old bookmarks to the section route.
        { path: "/brightness-contrast", element: <Navigate to="/image/adjust-colors" replace /> },
        { path: "/saturation", element: <Navigate to="/image/adjust-colors" replace /> },
        { path: "/color-channels", element: <Navigate to="/image/adjust-colors" replace /> },
        { path: "/color-effects", element: <Navigate to="/image/adjust-colors" replace /> },
        { path: "/:section/:toolId", element: <ToolPage /> },
        { path: "/", element: <HomePage /> },
        { path: "*", element: <NotFoundPage /> },
      ],
    },
  ],
  { basename: BASE_PATH || "/" },
);

export function App() {
  const isMobile = useMobile();
  const analyticsConfig = useAnalyticsStore((s) => s.config);
  const analyticsConfigLoaded = useAnalyticsStore((s) => s.configLoaded);
  const fetchAnalyticsConfig = useAnalyticsStore((s) => s.fetchConfig);

  useEffect(() => {
    fetchAnalyticsConfig();
  }, [fetchAnalyticsConfig]);

  useEffect(() => {
    try {
      if (localStorage.getItem("snapotter-welcome") === "1") {
        localStorage.removeItem("snapotter-welcome");
        toast("Hello from the otter side! 🦦", {
          duration: 5000,
        });
      }
    } catch (error) {
      console.warn("Could not access browser storage to handle welcome flag.", error);
    }
  }, []);

  useEffect(() => {
    if (!analyticsConfigLoaded) return;
    // Starts telemetry, or stops it if the instance-wide opt-out arrived
    // after this tab already initialized.
    void applyInstanceAnalytics(analyticsConfig);
  }, [analyticsConfigLoaded, analyticsConfig]);

  useEffect(() => {
    const refetch = () => {
      if (document.visibilityState === "visible") void fetchAnalyticsConfig();
    };
    document.addEventListener("visibilitychange", refetch);
    window.addEventListener("focus", refetch);
    return () => {
      document.removeEventListener("visibilitychange", refetch);
      window.removeEventListener("focus", refetch);
    };
  }, [fetchAnalyticsConfig]);

  return (
    <ErrorBoundary>
      <I18nProvider>
        <ConnectionMonitor />
        <Toaster position={isMobile ? "top-center" : "bottom-right"} />
        <RouterProvider router={router} onError={reportRouterError} />
      </I18nProvider>
    </ErrorBoundary>
  );
}
