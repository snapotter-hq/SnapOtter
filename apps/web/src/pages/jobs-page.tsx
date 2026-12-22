import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { JobHistoryRow } from "@/components/jobs/job-history-row";
import { AppLayout } from "@/components/layout/app-layout";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { type HistoryStatusFilter, JOBS_PAGE_SIZE, useJobsHistory } from "@/hooks/use-jobs-tray";
import { usePageTitle } from "@/hooks/use-page-title";
import { jobToolDisplayName } from "@/lib/job-navigation";
import { cn } from "@/lib/utils";

const STATUS_OPTIONS: HistoryStatusFilter[] = ["", "running", "completed", "failed", "canceled"];

export function JobsPage() {
  const { t } = useTranslation();
  usePageTitle(t.jobsHistory.title);
  const { authEnabled, isAuthenticated } = useAuth();
  // Auth off, and the optional mode before anyone signs in, both resolve to
  // the anonymous user row, so the list is shared (#132, #1058).
  const sharedInstance = !authEnabled || !isAuthenticated;
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<HistoryStatusFilter>("");
  const [toolId, setToolId] = useState("");
  const { jobs, total, retentionHours, toolIds, loading, error, refresh, cancelJob } =
    useJobsHistory({
      page,
      status,
      toolId,
    });
  const pageCount = Math.max(1, Math.ceil(total / JOBS_PAGE_SIZE));

  // A filter change or a sweep can shrink the list under the current page.
  useEffect(() => {
    if (!loading && page > pageCount) setPage(pageCount);
  }, [loading, page, pageCount]);

  const statusLabels: Record<HistoryStatusFilter, string> = {
    "": t.jobsHistory.allStatuses,
    running: t.jobsHistory.statusRunning,
    completed: t.jobsHistory.statusCompleted,
    failed: t.jobsHistory.statusFailed,
    canceled: t.jobsHistory.statusCanceled,
  };
  const toolName = (id: string) => jobToolDisplayName(t, id);

  return (
    <AppLayout>
      <div className="mx-auto w-full max-w-5xl px-4 py-6">
        <h1 className="text-xl font-semibold text-foreground">{t.jobsHistory.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {retentionHours > 0
            ? t.jobsHistory.intro.replace("{hours}", String(retentionHours))
            : t.jobsHistory.introNoExpiry}
        </p>
        {sharedInstance && (
          <p className="mt-1 text-xs text-muted-foreground">{t.jobsHistory.sharedInstanceNote}</p>
        )}

        <div className="mt-5 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t.jobsHistory.filterStatus}
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as HistoryStatusFilter);
                setPage(1);
              }}
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground"
              data-testid="jobs-history-status-filter"
            >
              {STATUS_OPTIONS.map((value) => (
                <option key={value || "all"} value={value}>
                  {statusLabels[value]}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {t.jobsHistory.filterTool}
            <select
              value={toolId}
              onChange={(event) => {
                setToolId(event.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground"
              data-testid="jobs-history-tool-filter"
            >
              <option value="">{t.jobsHistory.allTools}</option>
              {toolIds.map((id) => (
                <option key={id} value={id}>
                  {toolName(id)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-4">
          {error ? (
            <div className="rounded-lg border border-border px-4 py-8 text-center">
              <p className="text-sm text-muted-foreground">{t.errors.generic}</p>
              <button
                type="button"
                onClick={() => void refresh()}
                className="mt-3 rounded-md px-3 py-1.5 text-sm font-medium text-primary-ink-strong hover:bg-muted"
              >
                {t.common.retry}
              </button>
            </div>
          ) : loading && jobs.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {t.common.loading}
            </p>
          ) : jobs.length === 0 ? (
            <p
              className="rounded-lg border border-border px-4 py-8 text-center text-sm text-muted-foreground"
              data-testid="jobs-history-empty"
            >
              {status || toolId ? t.jobsHistory.emptyFiltered : t.jobsHistory.empty}
            </p>
          ) : (
            <ul
              className="divide-y divide-border rounded-lg border border-border"
              data-testid="jobs-history-list"
            >
              {jobs.map((job) => (
                <JobHistoryRow
                  key={job.jobId}
                  job={job}
                  onCancel={() => void cancelJob(job.jobId)}
                />
              ))}
            </ul>
          )}
        </div>

        <nav
          className={cn(
            "mt-4 flex items-center justify-between text-sm",
            total <= JOBS_PAGE_SIZE && "hidden",
          )}
          aria-label={t.jobsHistory.title}
        >
          <button
            type="button"
            onClick={() => setPage((value) => Math.max(1, value - 1))}
            disabled={page <= 1 || loading}
            className="flex items-center gap-1 rounded-md px-3 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
            {t.jobsHistory.previous}
          </button>
          <span className="text-xs text-muted-foreground" data-testid="jobs-history-page">
            {t.jobsHistory.pageOf
              .replace("{page}", String(page))
              .replace("{pages}", String(pageCount))}
          </span>
          <button
            type="button"
            onClick={() => setPage((value) => Math.min(pageCount, value + 1))}
            disabled={page >= pageCount || loading}
            className="flex items-center gap-1 rounded-md px-3 py-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            {t.jobsHistory.next}
            <ChevronRight className="h-4 w-4 rtl:rotate-180" />
          </button>
        </nav>
      </div>
    </AppLayout>
  );
}
