import { Loader2, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { apiErrorMessage, apiGet } from "@/lib/api";
import { cn } from "@/lib/utils";

interface PoolHealth {
  active?: number;
  waiting?: number;
  failed?: number;
  oldestWaitingMs?: number | null;
}

interface DispatcherStatus {
  running?: boolean;
  ready?: boolean;
  failed?: boolean;
}

interface MediaHealth {
  probeError?: string | null;
}

interface SystemHealthData {
  status?: string;
  version?: string;
  uptime?: string;
  database?: string;
  queue?: { active?: number; pending?: number; delayed?: number };
  pools?: Record<string, PoolHealth>;
  ai?: {
    gpu?: boolean;
    device?: "cuda" | "cpu" | null;
    gpuExpected?: boolean;
    gpuFallback?: boolean;
    dispatcher?: DispatcherStatus;
  };
  media?: MediaHealth | null;
}

function Stat({
  label,
  testId,
  children,
}: {
  label: string;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm font-medium text-foreground" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

export function SystemHealthSection() {
  const { t } = useTranslation();
  const s = t.settings.systemHealth;
  const [data, setData] = useState<SystemHealthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await apiGet<SystemHealthData>("/v1/admin/health"));
    } catch (err) {
      setError(apiErrorMessage(t, err, {}, s.loadFailed));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [t, s.loadFailed]);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  const status = data
    ? data.status === "healthy"
      ? { label: s.statusHealthy, className: "text-success-ink" }
      : data.status === "degraded"
        ? { label: s.statusDegraded, className: "text-foreground" }
        : data.status === "unhealthy"
          ? { label: s.statusUnhealthy, className: "text-destructive-ink" }
          : { label: s.statusUnknown, className: "text-muted-foreground" }
    : null;

  const database = data
    ? data.database === "ok"
      ? { label: s.databaseOk, className: "text-success-ink" }
      : data.database === "error"
        ? { label: s.databaseError, className: "text-destructive-ink" }
        : { label: s.notAvailable, className: "text-muted-foreground" }
    : null;

  const dispatcher = data?.ai?.dispatcher;
  const dispatcherStatus = !dispatcher
    ? { label: s.notAvailable, className: "text-muted-foreground" }
    : dispatcher.failed
      ? { label: s.dispatcherFailed, className: "text-destructive-ink" }
      : dispatcher.ready
        ? { label: s.dispatcherReady, className: "text-success-ink" }
        : dispatcher.running
          ? { label: s.dispatcherRunning, className: "text-foreground" }
          : { label: s.dispatcherStopped, className: "text-muted-foreground" };

  const aiGpu = data?.ai
    ? data.ai.gpu === true
      ? s.aiGpuYes
      : data.ai.gpu === false
        ? s.aiGpuNo
        : s.notAvailable
    : s.notAvailable;

  const aiDevice = data?.ai?.device
    ? data.ai.device === "cuda"
      ? s.aiDeviceCuda
      : s.aiDeviceCpu
    : s.notAvailable;

  const mediaStatus = !data?.media
    ? { label: s.notAvailable, className: "text-muted-foreground" }
    : data.media.probeError
      ? { label: s.mediaUnhealthy, className: "text-destructive-ink" }
      : { label: s.mediaHealthy, className: "text-success-ink" };

  const queue = data?.queue;
  const poolEntries = Object.entries(data?.pools ?? {});
  const count = (value: number | undefined) => value ?? s.notAvailable;

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-semibold text-foreground">{s.heading}</h3>
          <p className="text-sm text-muted-foreground mt-1">{s.description}</p>
        </div>
        <button
          type="button"
          onClick={() => void fetchHealth()}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-foreground hover:bg-muted transition-colors disabled:opacity-50 shrink-0"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} aria-hidden="true" />
          {s.refresh}
        </button>
      </div>

      {loading ? (
        <div role="status" aria-label={t.common.loading} className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : error ? (
        <div role="alert" className="px-4 py-8 text-center space-y-3">
          <p className="text-sm text-destructive">{error}</p>
          <button
            type="button"
            onClick={() => void fetchHealth()}
            className="px-3 py-1.5 rounded-lg border border-border text-sm text-foreground hover:bg-muted transition-colors"
          >
            {t.common.retry}
          </button>
        </div>
      ) : data && status && database ? (
        <div className="space-y-6">
          <div className="rounded-lg border border-border p-4">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Stat label={s.overallStatus} testId="system-health-status">
                <span className={status.className}>{status.label}</span>
              </Stat>
              <Stat label={s.version}>{data.version ?? s.notAvailable}</Stat>
              <Stat label={s.uptime}>{data.uptime ?? s.notAvailable}</Stat>
              <Stat label={s.database} testId="system-health-database">
                <span className={database.className}>{database.label}</span>
              </Stat>
            </dl>
          </div>

          <div className="rounded-lg border border-border p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground">{s.queueHeading}</h4>
            <dl className="grid grid-cols-3 gap-4">
              <Stat label={s.queueActive} testId="system-health-queue-active">
                {count(queue?.active)}
              </Stat>
              <Stat label={s.queuePending} testId="system-health-queue-pending">
                {count(queue?.pending)}
              </Stat>
              <Stat label={s.queueDelayed} testId="system-health-queue-delayed">
                {count(queue?.delayed)}
              </Stat>
            </dl>
          </div>

          <div className="rounded-lg border border-border p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground">{s.poolsHeading}</h4>
            {poolEntries.length === 0 ? (
              <p className="text-sm text-muted-foreground">{s.none}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-start py-1.5 text-xs font-medium text-muted-foreground">
                      {s.poolColumn}
                    </th>
                    <th className="text-end py-1.5 text-xs font-medium text-muted-foreground">
                      {s.queueActive}
                    </th>
                    <th className="text-end py-1.5 text-xs font-medium text-muted-foreground">
                      {s.queuePending}
                    </th>
                    <th className="text-end py-1.5 text-xs font-medium text-muted-foreground">
                      {s.failedColumn}
                    </th>
                    <th className="text-end py-1.5 text-xs font-medium text-muted-foreground">
                      {s.oldestWaitingColumn}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {poolEntries.map(([pool, health]) => (
                    <tr key={pool} className="border-b border-border last:border-0">
                      <td className="py-1.5 text-foreground">{pool}</td>
                      <td className="py-1.5 text-end text-muted-foreground font-mono">
                        {count(health.active)}
                      </td>
                      <td className="py-1.5 text-end text-muted-foreground font-mono">
                        {count(health.waiting)}
                      </td>
                      <td className="py-1.5 text-end text-muted-foreground font-mono">
                        {count(health.failed)}
                      </td>
                      <td className="py-1.5 text-end text-muted-foreground font-mono">
                        {health.oldestWaitingMs == null ? s.none : `${health.oldestWaitingMs}ms`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="rounded-lg border border-border p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground">{s.aiHeading}</h4>
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Stat label={s.aiGpu} testId="system-health-ai-gpu">
                {aiGpu}
              </Stat>
              <Stat label={s.aiDevice} testId="system-health-ai-device">
                {aiDevice}
              </Stat>
              <Stat label={s.aiDispatcher} testId="system-health-dispatcher">
                <span className={dispatcherStatus.className}>{dispatcherStatus.label}</span>
              </Stat>
            </dl>
            {data.ai?.gpuFallback ? (
              <p
                className="text-sm text-amber-700 dark:text-amber-400"
                data-testid="system-health-ai-fallback"
              >
                {s.aiFallbackWarning}
              </p>
            ) : null}
          </div>

          <div className="rounded-lg border border-border p-4 space-y-3">
            <h4 className="text-sm font-semibold text-foreground">{s.mediaHeading}</h4>
            <p className="text-sm font-medium text-foreground" data-testid="system-health-media">
              <span className={mediaStatus.className}>{mediaStatus.label}</span>
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
