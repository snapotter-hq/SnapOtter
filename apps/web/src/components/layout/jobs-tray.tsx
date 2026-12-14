import { TOOLS } from "@snapotter/shared";
import { ListChecks } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { type JobsListRow, useJobsTray } from "@/hooks/use-jobs-tray";
import { getToolName } from "@/lib/tool-i18n";
import { cn } from "@/lib/utils";

const TOOL_NAMES = new Map(TOOLS.map((tool) => [tool.id, tool.name]));

/** Hours until the result's retention deadline, rounded up to the next hour. */
function hoursLeft(expiresAt: string | null): number | null {
  if (!expiresAt) return null;
  const at = new Date(expiresAt).getTime();
  if (!Number.isFinite(at)) return null;
  return Math.max(1, Math.ceil((at - Date.now()) / 3_600_000));
}

export function JobsTray({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation();
  const { jobs, hasMore, loadingMore, error, loadMore, refresh, cancelJob } = useJobsTray();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const runningCount = jobs.filter(
    (job) => job.status === "queued" || job.status === "processing",
  ).length;

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(event: PointerEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handleClickOutside);
    return () => document.removeEventListener("pointerdown", handleClickOutside);
  }, [open]);

  const toggle = () => {
    if (!open) void refresh();
    setOpen((value) => !value);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={toggle}
        className={cn(
          "relative p-1.5 pointer-coarse:p-2.5 rounded-md transition-colors",
          isDark
            ? "text-[#aaa] hover:text-[#e0e0e0] hover:bg-[#333]"
            : "text-muted-foreground hover:text-foreground hover:bg-muted",
        )}
        aria-label={
          runningCount > 0
            ? t.jobsTray.badgeLabel.replace("{count}", String(runningCount))
            : t.jobsTray.navLabel
        }
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls={open ? "jobs-tray-panel" : undefined}
        data-testid="jobs-tray-button"
      >
        <ListChecks className="h-4 w-4 pointer-coarse:h-5 pointer-coarse:w-5" />
        {runningCount > 0 && (
          <span
            className="absolute -top-0.5 -end-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold leading-none text-primary-foreground"
            data-testid="jobs-tray-badge"
          >
            {runningCount}
          </span>
        )}
      </button>

      {open && (
        <section
          id="jobs-tray-panel"
          aria-label={t.jobsTray.title}
          className={cn(
            "absolute top-full mt-1 end-0 z-50 w-80 max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border shadow-lg",
            isDark ? "bg-[#2a2a2a] border-[#444]" : "bg-card border-border",
          )}
        >
          <div
            className={cn(
              "flex items-center justify-between border-b px-3 py-2",
              isDark ? "border-[#444]" : "border-border",
            )}
          >
            <span
              className={cn("text-sm font-semibold", isDark ? "text-[#e0e0e0]" : "text-foreground")}
            >
              {t.jobsTray.title}
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={cn(
                "text-xs transition-colors",
                isDark
                  ? "text-[#aaa] hover:text-[#e0e0e0]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.common.close}
            </button>
          </div>

          {jobs.length === 0 ? (
            <p
              className={cn("px-3 py-4 text-xs", isDark ? "text-[#aaa]" : "text-muted-foreground")}
            >
              {error ? t.errors.generic : t.jobsTray.empty}
            </p>
          ) : (
            <ul className="max-h-80 overflow-y-auto">
              {jobs.map((job) => (
                <JobRow
                  key={job.jobId}
                  job={job}
                  isDark={isDark}
                  onCancel={() => void cancelJob(job.jobId)}
                />
              ))}
            </ul>
          )}

          {hasMore && (
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className={cn(
                "w-full border-t px-3 py-2 text-xs font-medium transition-colors disabled:opacity-60",
                isDark
                  ? "border-[#444] text-[#aaa] hover:bg-[#333]"
                  : "border-border text-muted-foreground hover:bg-muted",
              )}
            >
              {t.jobsTray.loadMore}
            </button>
          )}

          {/* The tray is the quick look; the page holds the full list (#1058). */}
          <Link
            to="/jobs"
            onClick={() => setOpen(false)}
            className={cn(
              "block w-full border-t px-3 py-2 text-center text-xs font-medium transition-colors",
              isDark
                ? "border-[#444] text-[#e0e0e0] hover:bg-[#333]"
                : "border-border text-primary-ink-strong hover:bg-muted",
            )}
            data-testid="jobs-tray-view-all"
          >
            {t.jobsTray.viewAll}
          </Link>
        </section>
      )}
    </div>
  );
}

function JobRow({
  job,
  isDark,
  onCancel,
}: {
  job: JobsListRow;
  isDark: boolean;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const running = job.status === "queued" || job.status === "processing";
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
    : job.status === "canceled"
      ? t.jobsTray.statusCanceled
      : t.jobsTray.statusCompleted;
  const hours = running ? null : hoursLeft(job.expiresAt);

  return (
    <li
      className={cn(
        "flex items-center gap-2 border-b px-3 py-2 last:border-b-0",
        isDark ? "border-[#3a3a3a]" : "border-border",
      )}
      data-testid="jobs-tray-row"
    >
      <div className="min-w-0 flex-1">
        <div className={cn("truncate text-sm", isDark ? "text-[#e0e0e0]" : "text-foreground")}>
          {toolName}
        </div>
        <div className={cn("text-xs", isDark ? "text-[#aaa]" : "text-muted-foreground")}>
          {status}
          {running && ` ${job.progress.percent}%`}
          {!running &&
            hours !== null &&
            ` · ${t.jobsTray.expiresIn.replace("{hours}", String(hours))}`}
        </div>
      </div>
      {running ? (
        <button
          type="button"
          onClick={onCancel}
          className={cn(
            "shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors",
            isDark
              ? "text-[#aaa] hover:bg-[#333] hover:text-[#e0e0e0]"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {t.common.cancel}
        </button>
      ) : (
        job.result?.downloadUrl && (
          <a
            href={job.result.downloadUrl}
            download
            className={cn(
              "shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors",
              isDark ? "text-[#e0e0e0] hover:bg-[#333]" : "text-primary-ink-strong hover:bg-muted",
            )}
            data-testid="jobs-tray-download"
          >
            {t.common.download}
          </a>
        )
      )}
    </li>
  );
}
