import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { apiGet, apiPost } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";
import { currentLocale, currentTranslations } from "@/lib/current-translations";
import { serverStageText } from "@/lib/server-stage";

/** A row in GET /api/v1/jobs, shared by the jobs tray and the history page. */
export interface JobsListRow {
  jobId: string;
  toolId: string | null;
  type: string;
  status: "queued" | "processing" | "completed" | "failed" | "canceled";
  createdAt: string;
  completedAt: string | null;
  durationMs: number | null;
  expiresAt: string | null;
  /** True once the retention sweep deleted this job's files (#1058). */
  swept: boolean;
  progress: { percent: number; stage?: string };
  result?: {
    downloadUrl: string;
    previewUrl?: string;
    originalSize?: number;
    processedSize?: number;
  };
  error?: { message: string; code?: string };
}

interface JobsListResponse {
  jobs: JobsListRow[];
  total: number;
  page: number;
  limit: number;
  /** Hours a result stays downloadable. 0 means files are never swept. */
  retentionHours: number;
  /** Tool ids present in the caller's history, for the page's filter. */
  toolIds: string[];
}

export const JOBS_PAGE_SIZE = 20;
// The list poll only discovers rows started on another page, since the badge
// has to appear while the user is elsewhere. Percent for a running row comes
// from its SSE stream, not this poll.
const LIST_REFRESH_MS = 15_000;

export function isRunningJob(job: Pick<JobsListRow, "status">): boolean {
  return job.status === "queued" || job.status === "processing";
}

/**
 * The jobs tray's data: the caller's recent jobs plus a live progress stream
 * per running row. Terminal frames settle a row in place, then the list is
 * refetched once so the download link (written at completion) appears.
 */
export function useJobsTray() {
  const { jobHistoryEnabled } = useAuth();
  const historyEnabled = jobHistoryEnabled !== false;
  const [jobs, setJobs] = useState<JobsListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);
  const streamsRef = useRef(new Map<string, EventSource>());

  const fetchPage = useCallback(
    async (targetPage: number): Promise<JobsListRow[] | null> => {
      if (!historyEnabled) return null;
      try {
        const data = resolveServerUrls(
          await apiGet<JobsListResponse>(`/v1/jobs?page=${targetPage}&limit=${JOBS_PAGE_SIZE}`),
        );
        if (!mountedRef.current) return null;
        setTotal(data.total);
        setError(false);
        return data.jobs;
      } catch {
        if (mountedRef.current) setError(true);
        return null;
      }
    },
    [historyEnabled],
  );

  const refresh = useCallback(async () => {
    const first = await fetchPage(1);
    if (first) {
      setPage(1);
      setJobs(first);
    }
  }, [fetchPage]);

  const loadMore = useCallback(async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const next = page + 1;
      const rows = await fetchPage(next);
      if (rows) {
        setPage(next);
        setJobs((current) => {
          const seen = new Set(current.map((job) => job.jobId));
          return [...current, ...rows.filter((job) => !seen.has(job.jobId))];
        });
      }
    } finally {
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [fetchPage, loadingMore, page]);

  const cancelJob = useCallback(
    async (jobId: string) => {
      if (!historyEnabled) return;
      try {
        await apiPost(`/v1/jobs/${jobId}/cancel`);
      } catch {
        // A cancel that never landed leaves the run as it was; the refresh
        // below repaints whatever the server actually holds.
      }
      await refresh();
    },
    [historyEnabled, refresh],
  );

  useEffect(() => {
    if (!historyEnabled) return;
    mountedRef.current = true;
    void refresh();

    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, LIST_REFRESH_MS);

    return () => {
      mountedRef.current = false;
      document.removeEventListener("visibilitychange", onVisible);
      clearInterval(timer);
      for (const stream of streamsRef.current.values()) stream.close();
      streamsRef.current.clear();
    };
  }, [historyEnabled, refresh]);

  // One stream per running row. The channel replays the terminal frame on
  // reconnect, so a tab that slept through the finish still settles here.
  useEffect(() => {
    if (!historyEnabled) return;
    if (typeof EventSource === "undefined") return;
    const streams = streamsRef.current;
    const running = new Set(jobs.filter(isRunningJob).map((job) => job.jobId));

    for (const [jobId, stream] of streams) {
      if (!running.has(jobId)) {
        stream.close();
        streams.delete(jobId);
      }
    }

    for (const jobId of running) {
      if (streams.has(jobId)) continue;
      const stream = new EventSource(appUrl(`/api/v1/jobs/${jobId}/progress`));
      streams.set(jobId, stream);
      stream.onmessage = (event) => {
        let frame: {
          type?: string;
          phase?: string;
          percent?: number;
          stage?: string;
          result?: JobsListRow["result"];
        };
        try {
          frame = JSON.parse(event.data);
        } catch {
          return;
        }
        if (frame.type === "heartbeat") return;
        if (frame.phase === "complete" || frame.phase === "failed") {
          stream.close();
          streams.delete(jobId);
          setJobs((current) =>
            current.map((job) =>
              job.jobId === jobId
                ? {
                    ...job,
                    status: frame.phase === "complete" ? "completed" : "failed",
                    ...(frame.result && { result: frame.result }),
                  }
                : job,
            ),
          );
          void refresh();
          return;
        }
        if (typeof frame.percent === "number") {
          const percent = frame.percent;
          const stage = serverStageText(currentTranslations(), currentLocale(), frame.stage);
          setJobs((current) =>
            current.map((job) =>
              job.jobId === jobId
                ? { ...job, progress: { percent, ...(stage && { stage }) } }
                : job,
            ),
          );
        }
      };
      // A dropped stream reconnects on its own; the periodic list refresh
      // picks the row back up if the job moved on while it was down.
      stream.onerror = () => {};
    }
  }, [historyEnabled, jobs, refresh]);

  return {
    jobs,
    total,
    hasMore: jobs.length < total,
    loadingMore,
    error,
    refresh,
    loadMore,
    cancelJob,
  };
}

export type HistoryStatusFilter = "" | "running" | "completed" | "failed" | "canceled";

/**
 * The history page's data: one page of the caller's jobs with the filters the
 * route already understands. It reads the same rows as the tray, but asks for
 * finished runs whose files were swept so the page can say where a result
 * went (#1058). A running row's percent comes from the periodic refetch.
 */
export function useJobsHistory({
  page,
  status,
  toolId,
}: {
  page: number;
  status: HistoryStatusFilter;
  toolId: string;
}) {
  const { jobHistoryEnabled } = useAuth();
  const historyEnabled = jobHistoryEnabled !== false;
  const [jobs, setJobs] = useState<JobsListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [retentionHours, setRetentionHours] = useState(0);
  const [toolIds, setToolIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(historyEnabled);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);
  // A slow early answer must not overwrite a newer query's rows.
  const requestRef = useRef(0);

  const fetchJobs = useCallback(async () => {
    if (!historyEnabled) return;
    const requestId = ++requestRef.current;
    const params = new URLSearchParams({
      page: String(page),
      limit: String(JOBS_PAGE_SIZE),
      includeExpired: "true",
    });
    if (status) params.set("status", status);
    if (toolId) params.set("toolId", toolId);
    try {
      const data = resolveServerUrls(
        await apiGet<JobsListResponse>(`/v1/jobs?${params.toString()}`),
      );
      if (!mountedRef.current || requestId !== requestRef.current) return;
      setJobs(data.jobs);
      setTotal(data.total);
      setRetentionHours(data.retentionHours);
      setToolIds(data.toolIds);
      setError(false);
    } catch {
      if (mountedRef.current && requestId === requestRef.current) setError(true);
    } finally {
      if (mountedRef.current && requestId === requestRef.current) setLoading(false);
    }
  }, [historyEnabled, page, status, toolId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!historyEnabled) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void fetchJobs();
  }, [fetchJobs, historyEnabled]);

  useEffect(() => {
    if (!historyEnabled) return;
    const refreshIfVisible = () => {
      if (document.visibilityState === "visible") void fetchJobs();
    };
    document.addEventListener("visibilitychange", refreshIfVisible);
    const timer = setInterval(refreshIfVisible, LIST_REFRESH_MS);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfVisible);
      clearInterval(timer);
    };
  }, [fetchJobs, historyEnabled]);

  const cancelJob = useCallback(
    async (jobId: string) => {
      if (!historyEnabled) return;
      try {
        await apiPost(`/v1/jobs/${jobId}/cancel`);
      } catch {
        // The refetch below repaints whatever the server actually holds.
      }
      await fetchJobs();
    },
    [fetchJobs, historyEnabled],
  );

  return { jobs, total, retentionHours, toolIds, loading, error, refresh: fetchJobs, cancelJob };
}
