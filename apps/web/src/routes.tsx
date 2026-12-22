import { en } from "@snapotter/shared";
import { lazy, type ReactNode, Suspense, useEffect } from "react";
import { Navigate, Outlet, type RouteObject, useHref, useLocation } from "react-router";
import { CommandPalette } from "./components/common/command-palette";
import { ErrorBoundary } from "./components/common/error-boundary";
import { KeyboardShortcutProvider } from "./components/common/keyboard-shortcut-provider";
import { MigrationBanner } from "./components/common/migration-banner";
import { NavigationGuard } from "./components/common/navigation-guard";
import { RouteAnnouncer } from "./components/common/route-announcer";
import { UsageSurveyOverlay } from "./components/onboarding/usage-survey-overlay";
import { useAuth } from "./hooks/use-auth";
import { fetchRecentTools } from "./hooks/use-recent-tools";
import { isAuthGuardUngatedPath } from "./lib/auth-routes";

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
const JobsPage = lazy(() => import("./pages/jobs-page").then((m) => ({ default: m.JobsPage })));
const LoginPage = lazy(() => import("./pages/login-page").then((m) => ({ default: m.LoginPage })));
const PrivacyPolicyPage = lazy(() =>
  import("./pages/privacy-policy-page").then((m) => ({ default: m.PrivacyPolicyPage })),
);
const SharePage = lazy(() => import("./pages/share-page").then((m) => ({ default: m.SharePage })));
const EditorPage = lazy(() =>
  import("./pages/editor-page").then((m) => ({ default: m.EditorPage })),
);
const PdfEditorPage = lazy(() =>
  import("./pages/pdf-editor-page").then((m) => ({ default: m.PdfEditorPage })),
);
const ToolPage = lazy(() => import("./pages/tool-page").then((m) => ({ default: m.ToolPage })));
const NotFoundPage = lazy(() =>
  import("./pages/not-found-page").then((m) => ({ default: m.NotFoundPage })),
);
const SignOnPhonePage = lazy(() =>
  import("./pages/sign-on-phone-page").then((m) => ({ default: m.SignOnPhonePage })),
);

function AuthGuard({ children }: { children: ReactNode }) {
  const { loading, authEnabled, authOptional, isAuthenticated, mustChangePassword } = useAuth();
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
  if (isAuthGuardUngatedPath(location.pathname)) {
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

  // Optional auth keeps the app reachable while nobody is signed in; only a
  // required login sends a visitor to the login page (#132).
  if (authEnabled && !authOptional && !isAuthenticated) {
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
 * A restricted no-login instance has no shared file library (#778), so the page
 * itself is unreachable even from a bookmark.
 */
function LibraryGuard({ children }: { children: ReactNode }) {
  const { loading, libraryEnabled } = useAuth();
  if (loading) return <PageLoader />;
  if (!libraryEnabled) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/**
 * Job history is withheld on a restricted no-login instance (#6115), so the
 * page is unreachable even from a bookmark.
 */
function JobHistoryGuard({ children }: { children: ReactNode }) {
  const { loading, jobHistoryEnabled } = useAuth();
  if (loading) return <PageLoader />;
  if (jobHistoryEnabled === false) return <Navigate to="/" replace />;
  return <>{children}</>;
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
          {!isAuthGuardUngatedPath(pathname) && <CommandPalette />}
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </AuthGuard>
      </KeyboardShortcutProvider>
    </ErrorBoundary>
  );
}

/**
 * The app's route table. Kept in its own module so the e2e harness contract
 * test can import the same array the router uses instead of scraping App.tsx.
 */
export const routes: RouteObject[] = [
  // The phone's half of the sign-pdf QR handoff (#1102). Deliberately outside
  // RootLayout so AuthGuard does not require a session it cannot have: the
  // token in the URL is the whole capability the API accepts.
  {
    path: "/sign/:token",
    element: (
      <Suspense fallback={<PageLoader />}>
        <SignOnPhonePage />
      </Suspense>
    ),
  },
  {
    element: <RootLayout />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/change-password", element: <ChangePasswordPage /> },
      { path: "/automate", element: <AutomatePage /> },
      {
        path: "/files",
        element: (
          <LibraryGuard>
            <FilesPage />
          </LibraryGuard>
        ),
      },
      { path: "/privacy", element: <PrivacyPolicyPage /> },
      { path: "/s/:token", element: <SharePage /> },
      // Per-user run history (#1058), withheld when the shared anonymous
      // identity cannot scope it (#6115).
      {
        path: "/jobs",
        element: (
          <JobHistoryGuard>
            <JobsPage />
          </JobHistoryGuard>
        ),
      },
      { path: "/editor", element: <EditorPage /> },
      { path: "/pdf-editor", element: <PdfEditorPage /> },
      // The edit-pdf tool card lands here; the editor is its own surface, so
      // skip the tool page that would only link to it.
      {
        path: "/pdf/edit-pdf",
        element: <Navigate to="/pdf-editor" replace state={{ pdfEditorSource: "tool" }} />,
      },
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
];
