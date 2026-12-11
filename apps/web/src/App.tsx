import { useEffect } from "react";
import { type ClientOnErrorFunction, createBrowserRouter } from "react-router";
// The /dom build injects ReactDOM.flushSync; the bare one leaves it undefined
// and degrades view transitions and flushSync navigations to a console warning.
import { RouterProvider } from "react-router/dom";
import { Toaster, toast } from "sonner";
import { BASE_PATH } from "@/lib/app-url";
import { ConnectionMonitor } from "./components/common/connection-monitor";
import { ErrorBoundary } from "./components/common/error-boundary";
import { I18nProvider } from "./contexts/i18n-context";
import { useMobile } from "./hooks/use-mobile";
import { applyInstanceAnalytics } from "./lib/analytics";
import { reportRenderError } from "./lib/report-render-error";
import { routes } from "./routes";
import { useAnalyticsStore } from "./stores/analytics-store";

/**
 * Anything that throws above the layout route's ErrorBoundary lands in
 * react-router's own boundary, which reports nothing and, in the production
 * build, prints the raw stack to the page. Reporting only: react-router owns
 * whatever gets rendered.
 */
const reportRouterError: ClientOnErrorFunction = (error, { errorInfo }) =>
  reportRenderError(error, errorInfo);

// Module scope on purpose: the demo entry relies on the router reading
// window.location once, after its mocks have rewritten /login (#1128).
const router = createBrowserRouter(routes, { basename: BASE_PATH || "/" });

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
