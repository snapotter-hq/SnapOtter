import type {
  FeatureBundleState,
  FeatureInstallProgress,
  ToolUnavailableInfo,
} from "@snapotter/shared";
import { TOOL_BUNDLE_MAP, TOOL_EXTRA_BUNDLES } from "@snapotter/shared";
import { create } from "zustand";
import {
  apiGet,
  apiPost,
  serverDetailMessage,
  translatedCodeMessage,
  userErrorMessage,
} from "@/lib/api";
import { isRemoteGateReason } from "@/lib/bundle-i18n";
import { currentTranslations } from "@/lib/current-translations";
import { type ByteSample, estimateRemainingMs, pushByteSample } from "@/lib/feature-eta";
import { jobProgressUrl } from "@/lib/job-progress-url";

/**
 * Every bundle a tool needs: its primary bundle plus any extras. Computed from
 * the exported maps (not the shared helper) so unit tests that mock
 * TOOL_BUNDLE_MAP still drive this logic. A tool can need more than one bundle
 * (e.g. passport-photo needs background-removal AND face-detection).
 */
function requiredBundlesForTool(toolId: string): string[] {
  const primary = TOOL_BUNDLE_MAP[toolId];
  if (!primary) return [];
  return [...new Set([primary, ...(TOOL_EXTRA_BUNDLES[toolId] ?? [])])];
}

interface FeaturesResponse {
  bundles: FeatureBundleState[];
  upscaleCpuMaxMp?: number | null;
  onnxCpuOnly?: boolean;
  toolUnavailableReasons?: Record<string, ToolUnavailableInfo>;
  /** Whether Reset can rebuild the shared venv; false on a native install. */
  canReseedVenv?: boolean;
}

interface ToolBundleInstallResult {
  bundleId: string;
  jobId?: string;
  progressUrl?: string;
  queued?: boolean;
  skipped?: boolean;
}

interface FeaturesState {
  bundles: FeatureBundleState[];
  loaded: boolean;
  loadError: boolean;
  /** A background refresh has failed repeatedly, so `bundles` may not match the server. */
  bundlesStale: boolean;
  /**
   * The CPU upscale ceiling in megapixels (0 = no cap), or null when a GPU may
   * run upscales uncapped or the server is too old to say (#5036).
   */
  upscaleCpuMaxMp: number | null;
  /** True when the server has no GPU available for ONNX inference. */
  onnxCpuOnly: boolean;
  /** Per-tool unavailability reasons when the host can never meet a tool's gate (#4808). */
  toolUnavailableReasons: Record<string, ToolUnavailableInfo>;
  /**
   * Whether Reset can rebuild the shared venv from a packaged base, which is
   * what makes it a full wipe. True when the server is too old to say, so the
   * copy never invents a limitation (#1137).
   */
  canReseedVenv: boolean;
  installing: Record<string, FeatureInstallProgress>;
  errors: Record<string, string>;
  queued: string[];
  /** Bundles whose install the user canceled, until the server settles it. */
  canceling: string[];
  installAllActive: boolean;

  fetch: () => Promise<void>;
  refresh: () => Promise<void>;
  isToolInstalled: (toolId: string) => boolean;
  getBundleForTool: (toolId: string) => FeatureBundleState | null;
  /** Milliseconds left in a bundle's download, or null when no byte rate can be measured. */
  downloadEtaMs: (bundleId: string) => number | null;
  installBundle: (bundleId: string) => Promise<void>;
  installTool: (toolId: string) => Promise<void>;
  uninstallBundle: (bundleId: string) => Promise<void>;
  cancelInstall: (bundleId: string) => Promise<void>;
  reinstallBundle: (bundleId: string) => Promise<void>;
  installAll: () => Promise<void>;
  clearError: (bundleId: string) => void;
  resetEnvironment: () => Promise<void>;
  resetError: string | null;
  /** The last reset left the shared venv in place for want of a base to rebuild it from. */
  resetVenvKept: boolean;
}

export const useFeaturesStore = create<FeaturesState>((set, get) => {
  const esRefs: Record<string, EventSource> = {};
  const pollRefs: Record<string, ReturnType<typeof setInterval>> = {};
  const progressWatchdogs: Record<string, ReturnType<typeof setTimeout>> = {};
  // A stream can stay open and look alive on heartbeats alone while no real
  // progress frame arrives. If none arrives for this long, close the stream
  // and let the status poller drive the card from server state.
  const PROGRESS_INACTIVITY_MS = 10_000;
  /**
   * Recent (time, bytes) points per bundle, the only input to the download
   * ETA. They live outside the state because they are a measurement, not
   * something to render: a new frame re-renders the card and it asks for a
   * fresh estimate.
   */
  const byteSamples: Record<string, ByteSample[]> = {};

  // Bundles that already got one retry during the current Install All run.
  // Preserves the old one-shot retry-on-failure behavior now that the server
  // serializes installs and we no longer drive the queue from the client.
  const installAllRetried = new Set<string>();
  let refreshSeq = 0;
  let resetSeq = 0;

  // Consecutive failed refreshes before the list is flagged stale. The poller
  // ticks every 3s, so one failure would flap the notice on a single blip.
  const STALE_AFTER_FAILED_REFRESHES = 2;
  let refreshFailureStreak = 0;

  /**
   * Returns false when the refresh failed or was superseded. The last known
   * bundles stay in place either way, and callers must not settle installs
   * from them.
   */
  const refreshBundles = async (): Promise<boolean> => {
    const seq = ++refreshSeq;
    try {
      const data = await apiGet<FeaturesResponse>("/v1/features");
      if (seq !== refreshSeq) return false;
      refreshFailureStreak = 0;
      set({
        bundles: data.bundles,
        upscaleCpuMaxMp: data.upscaleCpuMaxMp ?? null,
        onnxCpuOnly: data.onnxCpuOnly ?? false,
        toolUnavailableReasons: data.toolUnavailableReasons ?? {},
        canReseedVenv: data.canReseedVenv ?? true,
        loaded: true,
        bundlesStale: false,
      });
      return true;
    } catch {
      if (seq === refreshSeq) {
        refreshFailureStreak += 1;
        if (refreshFailureStreak >= STALE_AFTER_FAILED_REFRESHES) {
          set({ bundlesStale: true });
        }
      }
      return false;
    }
  };

  const stopWatchdog = (bundleId: string) => {
    const ref = progressWatchdogs[bundleId];
    if (ref) {
      clearTimeout(ref);
      delete progressWatchdogs[bundleId];
    }
  };

  /** Drop a bundle from both the installing map and the queued pill. */
  const stopTracking = (bundleId: string) => {
    stopWatchdog(bundleId);
    const installing = { ...get().installing };
    delete installing[bundleId];
    delete byteSamples[bundleId];
    set({ installing, queued: get().queued.filter((id) => id !== bundleId) });
  };

  /**
   * Merge one progress observation into the installing map. Percent and byte
   * count only move forward, because a reload or a poll can deliver an older
   * frame. A frame without both byte numbers clears them: verify, extract and
   * install park the percent at a stage marker, and the ETA must disappear
   * rather than extrapolate from it (#1050).
   */
  const applyProgress = (
    bundleId: string,
    frame: FeatureInstallProgress,
    at = Date.now(),
  ): void => {
    const current = get().installing[bundleId];
    const percent = Math.max(frame.percent, current?.percent ?? 0);
    const tracked =
      typeof frame.bytes === "number" && typeof frame.total === "number" && frame.total > 0
        ? { bytes: Math.max(frame.bytes, current?.bytes ?? 0), total: frame.total }
        : null;
    if (tracked) {
      byteSamples[bundleId] = pushByteSample(byteSamples[bundleId] ?? [], {
        at,
        bytes: tracked.bytes,
      });
    }
    const progress: FeatureInstallProgress = {
      percent,
      stage: frame.stage,
      ...(tracked ?? {}),
    };
    set({
      installing: { ...get().installing, [bundleId]: progress },
      queued: get().queued.filter((id) => id !== bundleId),
    });
  };

  /** Clear Install All once every bundle it kicked off has drained. */
  const maybeFinishInstallAll = () => {
    if (
      get().installAllActive &&
      Object.keys(get().installing).length === 0 &&
      get().queued.length === 0
    ) {
      installAllRetried.clear();
      set({ installAllActive: false });
    }
  };

  /**
   * A bundle install reached a terminal state. During Install All a failure is
   * retried once (re-POSTed); otherwise the error is recorded. Either way we
   * check whether the Install All run is done.
   */
  const onInstallSettled = (bundleId: string, errorMsg: string | null) => {
    if (get().canceling.includes(bundleId)) {
      set({ canceling: get().canceling.filter((id) => id !== bundleId) });
    }
    if (!errorMsg && get().errors[bundleId]) {
      // A refused cancel leaves its message on a still-running install.
      const errors = { ...get().errors };
      delete errors[bundleId];
      set({ errors });
    }
    if (errorMsg) {
      if (get().installAllActive && !installAllRetried.has(bundleId)) {
        installAllRetried.add(bundleId);
        const errors = { ...get().errors };
        delete errors[bundleId];
        set({ errors });
        get().installBundle(bundleId);
        return;
      }
      set({ errors: { ...get().errors, [bundleId]: errorMsg } });
    }
    maybeFinishInstallAll();
  };

  const stopPolling = (bundleId: string) => {
    const ref = pollRefs[bundleId];
    if (ref) {
      clearInterval(ref);
      delete pollRefs[bundleId];
    }
  };

  const startPolling = (bundleId: string) => {
    if (pollRefs[bundleId]) return;
    const timer = setInterval(async () => {
      // A failed refresh leaves the last known bundles in place, and reading
      // them would settle a live install as finished. Skip this tick instead.
      // Only the refresh is guarded: an error from the settle logic below
      // should surface, not be swallowed.
      if (!(await refreshBundles())) return;
      if (pollRefs[bundleId] !== timer) return;
      const updated = get().bundles.find((b) => b.id === bundleId);

      if (updated?.status === "queued") {
        // Still waiting behind another install on the server; keep the pill.
        if (!get().queued.includes(bundleId)) {
          set({ queued: [...get().queued, bundleId] });
        }
        return;
      }

      if (updated?.status === "installing") {
        // Now the active install: move queued -> installing and track progress.
        // A frame that vanished (older server, race at start) keeps the last
        // known percent and byte counts instead of clearing them.
        const current = get().installing[bundleId];
        applyProgress(
          bundleId,
          updated.progress ?? {
            percent: current?.percent ?? 0,
            stage: current?.stage ?? "",
            ...(current?.bytes !== undefined && current.total !== undefined
              ? { bytes: current.bytes, total: current.total }
              : {}),
          },
        );
        return;
      }

      // Terminal: installed, or a failure. A bundle that is missing or back to
      // not_installed means the job vanished before it finished.
      stopPolling(bundleId);
      stopTracking(bundleId);
      const failed = !updated || updated.status === "not_installed" || updated.status === "error";
      // A canceled install lands back on not_installed with no error.
      const canceled = updated?.status === "not_installed" && get().canceling.includes(bundleId);
      onInstallSettled(
        bundleId,
        failed && !canceled
          ? serverDetailMessage(updated?.error, currentTranslations().errors.installFailed)
          : null,
      );
    }, 3000);
    pollRefs[bundleId] = timer;
  };

  const listenToProgress = (bundleId: string, jobId: string, progressUrl?: string) => {
    // One tracker per bundle: close any previous stream and stop any poll so
    // a re-POST (which the server dedups to the same job) can never leave two
    // live subscriptions whose terminal events each run the settle logic.
    esRefs[bundleId]?.close();
    delete esRefs[bundleId];
    stopWatchdog(bundleId);
    stopPolling(bundleId);

    const es = new EventSource(jobProgressUrl(jobId, progressUrl));
    esRefs[bundleId] = es;

    const armWatchdog = () => {
      stopWatchdog(bundleId);
      progressWatchdogs[bundleId] = setTimeout(() => {
        if (esRefs[bundleId] !== es) return;
        delete progressWatchdogs[bundleId];
        es.close();
        delete esRefs[bundleId];
        startPolling(bundleId);
      }, PROGRESS_INACTIVITY_MS);
    };
    armWatchdog();

    es.onmessage = (event) => {
      if (esRefs[bundleId] !== es) return;
      // Only an unparseable frame is ignorable. A throw past the parse is our
      // own handling failing, and must not vanish (#1287).
      let data: {
        type?: string;
        phase: string;
        percent: number;
        stage: string;
        bytes?: number;
        total?: number;
        error?: string;
        code?: string;
      };
      try {
        data = JSON.parse(event.data);
      } catch (err) {
        console.warn("Ignoring an unparseable install progress frame.", {
          bundleId,
          raw: event.data,
          error: err,
        });
        return;
      }
      try {
        if (data.type === "heartbeat") return;
        if (data.phase === "complete") {
          es.close();
          if (esRefs[bundleId] === es) delete esRefs[bundleId];
          stopTracking(bundleId);
          refreshBundles();
          onInstallSettled(bundleId, null);
          return;
        }
        if (data.phase === "failed") {
          es.close();
          if (esRefs[bundleId] === es) delete esRefs[bundleId];
          stopTracking(bundleId);
          const t = currentTranslations();
          const code = typeof data.code === "string" ? data.code : undefined;
          if (code === "CANCELED") {
            refreshBundles();
            onInstallSettled(bundleId, null);
            return;
          }
          onInstallSettled(bundleId, translatedCodeMessage(t, code, 0) ?? t.errors.installFailed);
          return;
        }
        // First progress frame means the server has started this install for
        // real: move it out of the queued pill and into the installing map.
        armWatchdog();
        applyProgress(bundleId, {
          percent: data.percent,
          stage: data.stage,
          bytes: data.bytes,
          total: data.total,
        });
      } catch (err) {
        // The stream may already be closed (a terminal frame threw partway),
        // so hand the bundle to the poller, which settles it from the
        // server's own status, and let the error surface.
        es.close();
        if (esRefs[bundleId] === es) delete esRefs[bundleId];
        stopWatchdog(bundleId);
        startPolling(bundleId);
        throw err;
      }
    };

    es.onerror = () => {
      if (esRefs[bundleId] !== es) return;
      es.close();
      delete esRefs[bundleId];
      stopWatchdog(bundleId);
      startPolling(bundleId);
    };
  };

  const recoverActiveInstalls = () => {
    for (const bundle of get().bundles) {
      if (bundle.status === "installing" && !get().installing[bundle.id]) {
        // Whatever the server remembers is all the history a reload gets: the
        // stage text and, while a download runs, the byte counts. One frame is
        // not a rate, so downloadEtaMs stays null until live frames arrive.
        applyProgress(bundle.id, bundle.progress ?? { percent: 0, stage: "Resuming..." });
        startPolling(bundle.id);
      } else if (bundle.status === "queued" && !get().queued.includes(bundle.id)) {
        set({ queued: [...get().queued, bundle.id] });
        startPolling(bundle.id);
      }
    }
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      const activeIds = [...Object.keys(get().installing), ...get().queued];
      if (activeIds.length === 0) return;

      for (const bundleId of activeIds) {
        const es = esRefs[bundleId];
        if (es && es.readyState === EventSource.OPEN) continue;
        if (es) {
          es.close();
          delete esRefs[bundleId];
        }
        stopWatchdog(bundleId);
        if (!pollRefs[bundleId]) {
          startPolling(bundleId);
        }
      }
    });
  }

  return {
    bundles: [],
    loaded: false,
    loadError: false,
    bundlesStale: false,
    upscaleCpuMaxMp: null,
    onnxCpuOnly: false,
    toolUnavailableReasons: {},
    canReseedVenv: true,
    installing: {},
    errors: {},
    queued: [],
    canceling: [],
    installAllActive: false,
    resetError: null,
    resetVenvKept: false,

    fetch: async () => {
      if (get().loaded && !get().loadError) {
        // Already loaded successfully before. Refresh in the background
        // so navigating between tool pages picks up status changes
        // (e.g. a bundle installed from the settings page).
        refreshBundles();
        return;
      }
      const epoch = resetSeq;
      const seq = ++refreshSeq;
      try {
        const data = await apiGet<FeaturesResponse>("/v1/features");
        if (epoch !== resetSeq || seq !== refreshSeq) return;
        refreshFailureStreak = 0;
        set({
          bundles: data.bundles,
          upscaleCpuMaxMp: data.upscaleCpuMaxMp ?? null,
          onnxCpuOnly: data.onnxCpuOnly ?? false,
          toolUnavailableReasons: data.toolUnavailableReasons ?? {},
          canReseedVenv: data.canReseedVenv ?? true,
          loaded: true,
          loadError: false,
          bundlesStale: false,
        });
        recoverActiveInstalls();
      } catch {
        if (epoch !== resetSeq || seq !== refreshSeq) return;
        set({ loaded: true, loadError: true });
      }
    },

    refresh: async () => {
      await refreshBundles();
    },

    isToolInstalled: (toolId: string) => {
      const required = requiredBundlesForTool(toolId);
      if (required.length === 0) return true;
      return required.every(
        (bundleId) => get().bundles.find((b) => b.id === bundleId)?.status === "installed",
      );
    },

    getBundleForTool: (toolId: string) => {
      const required = requiredBundlesForTool(toolId);
      if (required.length === 0) return null;
      const bundles = get().bundles;
      // Point the user at the first bundle they still need to install; fall
      // back to the primary bundle once everything required is installed.
      for (const bundleId of required) {
        const bundle = bundles.find((b) => b.id === bundleId);
        if (bundle && bundle.status !== "installed") return bundle;
      }
      return bundles.find((b) => b.id === required[0]) ?? null;
    },

    downloadEtaMs: (bundleId: string) => {
      return estimateRemainingMs(
        byteSamples[bundleId] ?? [],
        get().installing[bundleId]?.total,
        Date.now(),
      );
    },

    installBundle: async (bundleId: string) => {
      const bundle = get().bundles.find((candidate) => candidate.id === bundleId);
      if (bundle?.pendingPublication) return;
      // Always POST immediately: the server owns the queue now, so a POST is
      // durable even if this tab closes. Optimistically show "installing"; the
      // response tells us whether it actually started or got queued.
      const epoch = resetSeq;
      const errors = { ...get().errors };
      delete errors[bundleId];
      // A new install is a new download; the previous run's samples would
      // skew its rate.
      delete byteSamples[bundleId];
      set({
        errors,
        installing: { ...get().installing, [bundleId]: { percent: 5, stage: "Starting..." } },
      });

      try {
        const result = await apiPost<{ jobId: string; queued?: boolean; progressUrl?: string }>(
          `/v1/admin/features/${bundleId}/install`,
          {},
        );
        if (epoch !== resetSeq) return;
        if (result.queued) {
          // Server queued it behind an active install; show the pill and poll
          // for the transition instead of holding an SSE connection open. An
          // EventSource per queued bundle would let Install All pin up to 7
          // connections for the whole run, exhausting the browser's
          // per-origin limit on HTTP/1.1 and starving every other request.
          const installing = { ...get().installing };
          delete installing[bundleId];
          set({
            installing,
            queued: get().queued.includes(bundleId) ? get().queued : [...get().queued, bundleId],
          });
          startPolling(bundleId);
        } else {
          listenToProgress(bundleId, result.jobId, result.progressUrl);
        }
      } catch (err) {
        if (epoch !== resetSeq) return;
        stopTracking(bundleId);

        const message = userErrorMessage(
          currentTranslations(),
          err,
          currentTranslations().errors.installFailed,
        );
        const isAlreadyInstalled = /already installed/i.test(message);

        if (isAlreadyInstalled) {
          // 409 "already installed": clear the error and refresh status so the
          // UI transitions to the installed state silently.
          const errors = { ...get().errors };
          delete errors[bundleId];
          set({ errors });
          await refreshBundles();
          if (epoch !== resetSeq) return;
          onInstallSettled(bundleId, null);
        } else {
          onInstallSettled(bundleId, message);
        }
      }
    },

    installTool: async (toolId: string) => {
      const required = requiredBundlesForTool(toolId);
      const missing = required.filter(
        (bundleId) => get().bundles.find((b) => b.id === bundleId)?.status !== "installed",
      );
      if (
        missing.some(
          (bundleId) => get().bundles.find((b) => b.id === bundleId)?.pendingPublication === true,
        )
      ) {
        return;
      }
      const targets = missing;
      if (targets.length === 0) return;

      const epoch = resetSeq;
      const errors = { ...get().errors };
      const installing = { ...get().installing };

      for (const bundleId of targets) {
        delete errors[bundleId];
        delete byteSamples[bundleId];
        if (!get().queued.includes(bundleId)) {
          installing[bundleId] = installing[bundleId] ?? { percent: 5, stage: "Starting..." };
        }
      }
      set({ errors, installing });

      try {
        const result = await apiPost<{ bundles: ToolBundleInstallResult[] }>(
          `/v1/admin/tools/${toolId}/features/install`,
          {},
        );
        if (epoch !== resetSeq) return;

        for (const item of result.bundles) {
          if (item.skipped) {
            stopTracking(item.bundleId);
            continue;
          }

          if (item.queued) {
            const nextInstalling = { ...get().installing };
            delete nextInstalling[item.bundleId];
            set({
              installing: nextInstalling,
              queued: get().queued.includes(item.bundleId)
                ? get().queued
                : [...get().queued, item.bundleId],
            });
            startPolling(item.bundleId);
            continue;
          }

          if (item.jobId) {
            listenToProgress(item.bundleId, item.jobId, item.progressUrl);
          }
        }

        if (result.bundles.every((item) => item.skipped)) {
          await refreshBundles();
        }
      } catch (err) {
        if (epoch !== resetSeq) return;
        const message = userErrorMessage(
          currentTranslations(),
          err,
          currentTranslations().errors.installFailed,
        );
        const nextErrors = { ...get().errors };

        for (const bundleId of targets) {
          stopTracking(bundleId);
          nextErrors[bundleId] = message;
        }

        set({ errors: nextErrors });
        maybeFinishInstallAll();
      }
    },

    uninstallBundle: async (bundleId: string) => {
      try {
        await apiPost(`/v1/admin/features/${bundleId}/uninstall`, {});
        await refreshBundles();
      } catch (err) {
        set({
          errors: {
            ...get().errors,
            [bundleId]: userErrorMessage(
              currentTranslations(),
              err,
              currentTranslations().errors.uninstallFailed,
            ),
          },
        });
      }
    },

    cancelInstall: async (bundleId: string) => {
      if (get().canceling.includes(bundleId)) return;
      set({ canceling: [...get().canceling, bundleId] });
      try {
        await apiPost(`/v1/admin/features/${bundleId}/install/cancel`, {});
      } catch (err) {
        const t = currentTranslations();
        set({
          canceling: get().canceling.filter((id) => id !== bundleId),
          errors: {
            ...get().errors,
            [bundleId]: userErrorMessage(t, err, t.errors.cancelInstallFailed),
          },
        });
        return;
      }
      // The server settles the job once the installer has exited; the open
      // stream or the poller sees that and clears the card. The canceled frame
      // can beat this response, and then there is nothing left to watch.
      if (!esRefs[bundleId] && get().canceling.includes(bundleId)) startPolling(bundleId);
    },

    reinstallBundle: async (bundleId: string) => {
      if (get().bundles.find((b) => b.id === bundleId)?.pendingPublication) return;
      await get().uninstallBundle(bundleId);
      await get().installBundle(bundleId);
    },

    installAll: async () => {
      // Skip bundles the server is already installing or holding in its
      // queue: re-POSTing them just dedups server-side and used to leave a
      // second progress subscription racing the first one's terminal events.
      const pending = get().bundles.filter(
        (b) =>
          b.status !== "installed" &&
          b.status !== "installing" &&
          b.status !== "queued" &&
          b.compatibility !== "incompatible" &&
          !b.pendingPublication &&
          !isRemoteGateReason(b.compatibilityReason),
      );
      if (pending.length === 0) return;

      // Mark every pending bundle up front so the run never looks "drained"
      // between POST dispatches (which would clear installAllActive early).
      const errors = { ...get().errors };
      const installing = { ...get().installing };
      for (const b of pending) {
        delete errors[b.id];
        delete byteSamples[b.id];
        installing[b.id] = installing[b.id] ?? { percent: 5, stage: "Starting..." };
      }
      set({ installAllActive: true, errors, installing });

      // Fire one POST per pending bundle. The server serializes them behind its
      // queue; installBundle() reconciles installing vs queued from each
      // response and installAllActive clears once installing[] and queued[]
      // both drain (see maybeFinishInstallAll).
      for (const b of pending) {
        get().installBundle(b.id);
      }
    },

    clearError: (bundleId: string) => {
      const errors = { ...get().errors };
      delete errors[bundleId];
      set({ errors });
    },

    resetEnvironment: async () => {
      set({ resetError: null, resetVenvKept: false });
      try {
        const result = await apiPost<{ ok: boolean; venvReseeded?: boolean }>(
          "/v1/admin/features/reset",
          {},
        );
        resetSeq++;
        refreshSeq++;
        installAllRetried.clear();
        for (const [bundleId, es] of Object.entries(esRefs)) {
          es.close();
          delete esRefs[bundleId];
        }
        for (const bundleId of Object.keys(pollRefs)) {
          stopPolling(bundleId);
        }
        for (const bundleId of Object.keys(progressWatchdogs)) {
          stopWatchdog(bundleId);
        }
        set({
          installing: {},
          errors: {},
          queued: [],
          installAllActive: false,
          // Older servers omit the flag; assume the reset was complete rather
          // than warning about a venv this build knows nothing about.
          resetVenvKept: result?.venvReseeded === false,
        });
        for (const bundleId of Object.keys(byteSamples)) {
          delete byteSamples[bundleId];
        }
        await refreshBundles();
      } catch (err) {
        set({
          resetError: userErrorMessage(
            currentTranslations(),
            err,
            currentTranslations().errors.resetFailed,
          ),
        });
      }
    },
  };
});
