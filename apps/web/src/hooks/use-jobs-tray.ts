import { useCallback, useEffect, useRef, useState } from "react";
import { apiGet, apiPost } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";

/** A row in GET /api/v1/jobs, the jobs tray's list. */
export interface TrayJob {
  jobId: string;
  toolId: string | null;
  type: string;
  status: "queued" | "processing" | "completed" | "failed" | "canceled";
  createdAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  progress: { percent: number; stage?: string };
  result?: {
    downloadUrl: string;
    previewUrl?: string;
    originalSize?: number;
    processedSize?: number;
  };
  error?: { message: string };
}

interface JobsListResponse {
  jobs: TrayJob[];
  total: number;
  page: number;
  limit: number;
}

const PAGE_SIZE = 20;
// The list poll only discovers rows started on another page, since the badge
// has to appear while the user is elsewhere. Percent for a running row comes
// from its SSE stream, not this poll.
const LIST_REFRESH_MS = 15_000;

export function isRunningJob(job: Pick<TrayJob, "status">): boolean {
  return job.status === "queued" || job.status === "processing";
}

/**
 * The jobs tray's data: the caller's recent jobs plus a live progress stream
 * per running row. Terminal frames settle a row in place, then the list is
 * refetched once so the download link (written at completion) appears.
 */
export function useJobsTray() {
  const [jobs, setJobs] = useState<TrayJob[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const mountedRef = useRef(true);
  const streamsRef = useRef(new Map<string, EventSource>());

  const fetchPage = useCallback(async (targetPage: number): Promise<TrayJob[] | null> => {
    try {
      const data = resolveServerUrls(
        await apiGet<JobsListResponse>(`/v1/jobs?page=${targetPage}&limit=${PAGE_SIZE}`),
      );
      if (!mountedRef.current) return null;
      setTotal(data.total);
      setError(false);
      return data.jobs;
    } catch {
      if (mountedRef.current) setError(true);
      return null;
    }
  }, []);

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
      try {
        await apiPost(`/v1/jobs/${jobId}/cancel`);
      } catch {
        // A cancel that never landed leaves the run as it was; the refresh
        // below repaints whatever the server actually holds.
      }
      await refresh();
    },
    [refresh],
  );

  useEffect(() => {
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
  }, [refresh]);

  // One stream per running row. The channel replays the terminal frame on
  // reconnect, so a tab that slept through the finish still settles here.
  useEffect(() => {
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
          result?: TrayJob["result"];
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
          const stage = frame.stage;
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
  }, [jobs, refresh]);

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
