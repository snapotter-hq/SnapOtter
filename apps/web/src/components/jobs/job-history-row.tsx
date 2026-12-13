import { TOOLS } from "@snapotter/shared";
import { useTranslation } from "@/contexts/i18n-context";
import { isRunningJob, type JobsListRow } from "@/hooks/use-jobs-tray";
import { formatDateTime } from "@/lib/format";
import { getToolName } from "@/lib/tool-i18n";
import { cn } from "@/lib/utils";

const TOOL_NAMES = new Map(TOOLS.map((tool) => [tool.id, tool.name]));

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
  const toolName =
    job.toolId === "pipeline"
      ? t.jobsTray.pipeline
      : job.toolId
        ? getToolName(t, job.toolId, TOOL_NAMES.get(job.toolId) ?? t.jobsTray.unknownTool)
        : t.jobsTray.unknownTool;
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

  return (
    <li
      className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto_auto]"
      data-testid="job-history-row"
    >
      <div className="min-w-0">
        <div className="truncate text-sm text-foreground">{toolName}</div>
        <div className="text-xs text-muted-foreground">
          {formatDateTime(job.createdAt, locale)}
          {seconds !== null &&
            ` · ${t.jobsHistory.durationSeconds.replace("{seconds}", String(seconds))}`}
        </div>
        {job.status === "failed" && job.error?.message && (
          <div className="mt-1 text-xs text-destructive break-words">{job.error.message}</div>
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
