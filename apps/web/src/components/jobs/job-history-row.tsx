import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { isRunningJob, type JobsListRow } from "@/hooks/use-jobs-tray";
import { serverDetailMessage, translatedCodeMessage } from "@/lib/api";
import { format, formatDateTime } from "@/lib/format";
import { jobOpenTarget, jobToolDisplayName } from "@/lib/job-navigation";
import { cn } from "@/lib/utils";

/**
 * Hours until the result's retention deadline, rounded up. Null once the
 * deadline has passed: the sweep clears the bytes on its next pass, and a row
 * past the window should not claim a download window it no longer has.
 */
function hoursLeft(expiresAt: string | null): number | null {
  if (!expiresAt) return null;
  const at = new Date(expiresAt).getTime();
  if (!Number.isFinite(at)) return null;
  const hours = Math.ceil((at - Date.now()) / 3_600_000);
  return hours > 0 ? hours : null;
}

export function JobHistoryRow({ job, onCancel }: { job: JobsListRow; onCancel: () => void }) {
  const { t, locale } = useTranslation();
  const running = isRunningJob(job);
  const toolName = jobToolDisplayName(t, job.toolId);
  const openTarget = jobOpenTarget(job);
  const openLabel = format(t.jobsTray.openInTool, { tool: toolName });
  const status = running
    ? job.status === "queued"
      ? t.jobsTray.statusQueued
      : t.jobsTray.statusRunning
    : job.status === "failed"
      ? t.jobsHistory.statusFailed
      : job.status === "canceled"
        ? t.jobsHistory.statusCanceled
        : t.jobsHistory.statusCompleted;
  const hours = running ? null : hoursLeft(job.expiresAt);
  const seconds = job.durationMs === null ? null : Math.max(1, Math.round(job.durationMs / 1000));

  const headerContent = (
    <>
      <div
        className={cn(
          "truncate text-sm text-foreground",
          openTarget && "group-hover:text-primary-ink-strong group-hover:underline",
        )}
      >
        {toolName}
      </div>
      <div className="text-xs text-muted-foreground">
        {formatDateTime(job.createdAt, locale)}
        {seconds !== null &&
          ` · ${t.jobsHistory.durationSeconds.replace("{seconds}", String(seconds))}`}
      </div>
      {openTarget && <span className="sr-only"> ({t.jobsTray.openToolAction})</span>}
    </>
  );

  return (
    <li
      className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_auto]"
      data-testid="job-history-row"
    >
      <div className="min-w-0">
        {openTarget ? (
          <Link
            to={openTarget}
            title={openLabel}
            className="group block min-w-0 rounded-md px-1.5 py-1 -mx-1.5 -my-1 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="job-history-open"
          >
            {headerContent}
          </Link>
        ) : (
          headerContent
        )}
        {job.status === "failed" && job.error?.message && (
          <div className="mt-1 text-xs text-destructive break-words">
            {translatedCodeMessage(t, job.error.code, 0) ??
              serverDetailMessage(job.error.message, t.errors.processingFailedNoDetail)}
          </div>
        )}
      </div>

      <div className="hidden text-xs sm:block">
        {running ? (
          <span className="text-muted-foreground">
            {t.jobsTray.statusRunning} {job.progress.percent}%
          </span>
        ) : !job.swept && hours !== null ? (
          <span className="text-muted-foreground">
            {t.jobsHistory.expiresIn.replace("{hours}", String(hours))}
          </span>
        ) : null}
      </div>

      <span
        className={cn(
          "text-xs font-medium",
          running
            ? "text-primary-ink-strong"
            : job.status === "failed"
              ? "text-destructive"
              : "text-muted-foreground",
        )}
        data-testid="job-history-status"
      >
        {status}
      </span>

      <div className="justify-self-end">
        {running ? (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {t.common.cancel}
          </button>
        ) : job.result?.downloadUrl ? (
          <a
            href={job.result.downloadUrl}
            download
            className="rounded-md px-2 py-1 text-xs font-medium text-primary-ink-strong transition-colors hover:bg-muted"
            data-testid="job-history-download"
          >
            {t.common.download}
          </a>
        ) : (
          <span className="px-2 py-1 text-xs text-muted-foreground">
            {job.swept ? t.jobsHistory.resultDeleted : ""}
          </span>
        )}
      </div>
    </li>
  );
}
