import {
  ANALYTICS_EVENTS,
  FEATURE_BUNDLES,
  type FeatureBundleState,
  getRequiredBundlesForTool,
} from "@snapotter/shared";
import { AlertCircle, Clock, Download, Loader2, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { serverDetailMessage } from "@/lib/api";
import {
  bundleDescription,
  bundleName,
  isRemoteGateReason,
  remoteOcrCompatibilityMessage,
  remoteWorkerGateMessage,
} from "@/lib/bundle-i18n";
import { formatTimeRemaining } from "@/lib/feature-eta";
import { format, formatFileSize } from "@/lib/format";
import { withAnalytics } from "@/lib/lazy-analytics";
import { serverStageText } from "@/lib/server-stage";
import { useFeaturesStore } from "@/stores/features-store";

export { formatTimeRemaining } from "@/lib/feature-eta";

interface FeatureInstallPromptProps {
  bundle: FeatureBundleState;
  isAdmin: boolean;
  toolId?: string;
  toolName?: string;
  toolDescription?: string;
}

function fallbackBundleState(bundleId: string): FeatureBundleState | null {
  const info = FEATURE_BUNDLES[bundleId];
  if (!info) return null;
  return {
    id: info.id,
    name: info.name,
    description: info.description,
    status: "not_installed",
    installedVersion: null,
    estimatedSize: info.estimatedSize,
    enablesTools: info.enablesTools,
    progress: null,
    error: null,
  };
}

export function FeatureInstallPrompt({
  bundle,
  isAdmin,
  toolId,
  toolName,
  toolDescription,
}: FeatureInstallPromptProps) {
  const { t, locale } = useTranslation();
  const {
    bundles,
    installBundle,
    installTool,
    clearError,
    installing,
    errors,
    downloadEtaMs,
    queued,
  } = useFeaturesStore();
  const progress = installing[bundle.id] ?? null;
  const error = errors[bundle.id] ?? null;
  const isInstalling = !!progress;
  const isQueued = queued.includes(bundle.id);
  const displayName = toolName || bundleName(t, bundle);
  const displayDescription = toolDescription || bundleDescription(t, bundle);
  const requiredBundleIds = toolId ? getRequiredBundlesForTool(toolId) : [bundle.id];
  const requiredBundles = requiredBundleIds
    .map(
      (bundleId) =>
        bundles.find((candidate) => candidate.id === bundleId) ??
        (bundle.id === bundleId ? bundle : fallbackBundleState(bundleId)),
    )
    .filter((candidate): candidate is FeatureBundleState => candidate !== null);
  const bundlesNeedingDownload = requiredBundles.filter(
    (candidate) => candidate.status !== "installed",
  );
  // The server refuses these before any download (#4680), so don't offer the click.
  const cpuUnsupported = bundlesNeedingDownload.some(
    (candidate) =>
      candidate.compatibility === "incompatible" && candidate.compatibilityReason === "cpu-no-avx",
  );
  const remoteOcrReason =
    bundlesNeedingDownload
      .map((candidate) =>
        candidate.compatibility === "incompatible"
          ? remoteOcrCompatibilityMessage(t, candidate.compatibilityReason)
          : null,
      )
      .find((message) => message !== null) ?? null;
  const remoteGate = bundlesNeedingDownload
    .map((candidate) =>
      isRemoteGateReason(candidate.compatibilityReason)
        ? { candidate, reason: candidate.compatibilityReason }
        : null,
    )
    .find((entry) => entry !== null);
  const remoteGateMessage = remoteGate
    ? remoteWorkerGateMessage(t, remoteGate.reason, remoteGate.candidate)
    : null;
  const isRepair = isRepairCandidate(bundle);
  const pendingPublication = bundlesNeedingDownload.some(
    (candidate) => candidate.pendingPublication === true,
  );
  const cpuReasonId = `feature-install-${bundle.id}-cpu-reason`;
  const remoteOcrReasonId = `feature-install-${bundle.id}-remote-ocr-reason`;
  const remoteGateReasonId = `feature-install-${bundle.id}-remote-gate-reason`;
  const pendingReasonId = `feature-install-${bundle.id}-pending-reason`;
  const disabledReasonIds =
    [
      cpuUnsupported ? cpuReasonId : null,
      remoteOcrReason ? remoteOcrReasonId : null,
      remoteGateMessage ? remoteGateReasonId : null,
      pendingPublication ? pendingReasonId : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const downloadSizeLabel =
    bundlesNeedingDownload
      .map((candidate) =>
        candidate.downloadBytes ? formatFileSize(candidate.downloadBytes) : candidate.estimatedSize,
      )
      .join(" + ") ||
    (bundle.downloadBytes ? formatFileSize(bundle.downloadBytes) : bundle.estimatedSize);
  // Show the per-bundle breakdown for any multi-bundle tool, including the
  // repair state: when one bundle of a multi-bundle tool (e.g. passport-photo)
  // errors, the user still needs to see that the sibling bundle is installing,
  // queued, or already done. Hiding it during repair is exactly when it hurts.
  const showBundleBreakdown = toolId !== undefined && requiredBundles.length > 1;

  // A remote-gated bundle reports status "error" but is refused by the worker,
  // not broken locally, so repair does not apply (#6527).
  function isRepairCandidate(candidate: FeatureBundleState): boolean {
    return candidate.status === "error" && !isRemoteGateReason(candidate.compatibilityReason);
  }

  function bundleStatusLabel(candidate: FeatureBundleState): string {
    if (installing[candidate.id]) return t.settings.aiFeatures.installing;
    if (queued.includes(candidate.id)) return t.settings.aiFeatures.queued;
    if (candidate.status === "installed") return t.settings.aiFeatures.installed;
    if (candidate.status === "error") {
      return isRepairCandidate(candidate)
        ? t.settings.aiFeatures.repair
        : t.settings.aiFeatures.notInstalled;
    }
    if (candidate.pendingPublication) return t.settings.aiFeatures.notPublished;
    return t.settings.aiFeatures.notInstalled;
  }

  const [messageIndex, setMessageIndex] = useState(() =>
    Math.floor(Math.random() * t.features.progressMessages.length),
  );

  useEffect(() => {
    if (!isInstalling) return;
    const interval = setInterval(() => {
      setMessageIndex((prev) => (prev + 1) % t.features.progressMessages.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [isInstalling, t]);

  useEffect(() => {
    if (bundle.status === "installed") return;
    const properties = {
      bundle_id: bundle.id,
      ...(toolId && { tool_id: toolId }),
    };
    if (isAdmin) {
      // Install-prompt impression: the top of the AI-adoption funnel
      // (prompted -> ai_bundle_action install -> tool_used is_ai_tool). tool_id
      // splits a tool's opens into "stopped at the bundle gate" and the rest
      // (#4819).
      withAnalytics(({ track }) => {
        track(ANALYTICS_EVENTS.AI_BUNDLE_PROMPTED, properties);
      });
      return;
    }
    // A separate event from the admin prompt, so demand from people who cannot
    // install does not land in the install funnel's counts (#5446).
    withAnalytics(({ track }) => {
      track(ANALYTICS_EVENTS.AI_BUNDLE_REQUESTED, properties);
    });
  }, [bundle.id, bundle.status, isAdmin, toolId]);

  // A byte rate only exists while the download frames carry bytes (#1050).
  // Every later stage parks the percent at a marker, so the estimate goes
  // away rather than extrapolating from it.
  const etaMs = downloadEtaMs(bundle.id);
  const eta = etaMs === null ? null : formatTimeRemaining(etaMs, t, locale);
  // The stage text is the only real information once the download ends.
  const progressLine =
    progress?.bytes !== undefined
      ? t.features.progressMessages[messageIndex]
      : serverStageText(t, locale, progress?.stage) || t.features.progressMessages[messageIndex];

  function handleInstall() {
    if (pendingPublication || remoteOcrReason || remoteGateMessage) return;
    clearError(bundle.id);
    if (toolId) {
      installTool(toolId);
    } else {
      installBundle(bundle.id);
    }
  }

  // Defensive guard: if the bundle is already installed (status may have
  // been refreshed after mount), never render the install prompt.
  if (bundle.status === "installed") {
    return null;
  }

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 text-center px-4">
        <Download className="h-16 w-16 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-2">
          <h2 className="text-xl font-semibold text-foreground">
            {format(t.features.notInstalledTitle, { name: displayName })}
          </h2>
          <p className="text-muted-foreground max-w-md">
            {pendingPublication ? t.settings.aiFeatures.notPublished : t.features.adminCanInstall}
          </p>
          {remoteGateMessage && (
            <p className="text-sm text-muted-foreground max-w-md">{remoteGateMessage}</p>
          )}
          {!pendingPublication && !remoteGateMessage && downloadSizeLabel && (
            <p className="text-sm text-muted-foreground">
              {format(t.features.requiresDownload, { size: downloadSizeLabel })}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center justify-center h-full gap-6 text-center px-4">
      <Download className="h-16 w-16 text-muted-foreground" aria-hidden="true" />
      <div className="space-y-2">
        <h2 className="text-xl font-semibold text-foreground">
          {isRepair ? t.features.repairRequired : displayName}
        </h2>
        <p className="text-muted-foreground max-w-md">
          {isRepair ? t.features.repairDescription : displayDescription}
        </p>
        {!isRepair && !pendingPublication && !remoteGateMessage && (
          <p className="text-sm text-muted-foreground">
            {format(t.features.requiresDownload, {
              size: downloadSizeLabel,
            })}
          </p>
        )}
        {pendingPublication && (
          <p id={pendingReasonId} className="text-sm text-muted-foreground">
            {t.settings.aiFeatures.notPublished}
          </p>
        )}
      </div>

      {showBundleBreakdown && (
        <div className="w-full max-w-md rounded-lg border border-border bg-background text-start overflow-hidden">
          {requiredBundles.map((candidate) => {
            const isCandidateInstalling = !!installing[candidate.id];
            const isCandidateQueued = queued.includes(candidate.id);
            const isCandidateInstalled = candidate.status === "installed";
            const isCandidateRepair = isRepairCandidate(candidate);
            const statusClass = isCandidateInstalled
              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : isCandidateInstalling || isCandidateQueued
                ? "bg-primary/10 text-primary-ink"
                : isCandidateRepair
                  ? "bg-destructive/10 text-destructive"
                  : "bg-muted text-muted-foreground";
            return (
              <div
                key={candidate.id}
                className="flex items-center justify-between gap-3 px-4 py-3 border-b border-border last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {bundleName(t, candidate)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {candidate.downloadBytes
                      ? formatFileSize(candidate.downloadBytes)
                      : candidate.estimatedSize}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${statusClass}`}
                >
                  {bundleStatusLabel(candidate)}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {cpuUnsupported && (
        <p id={cpuReasonId} className="text-sm text-muted-foreground max-w-md">
          {t.errors.codes.FEATURE_CPU_UNSUPPORTED}
        </p>
      )}

      {remoteOcrReason && (
        <p id={remoteOcrReasonId} className="text-sm text-muted-foreground max-w-md">
          {remoteOcrReason}
        </p>
      )}

      {remoteGateMessage && (
        <p id={remoteGateReasonId} className="text-sm text-muted-foreground max-w-md">
          {remoteGateMessage}
        </p>
      )}

      {(error || (isRepair && bundle.error)) && (
        <div className="flex items-center gap-2 bg-destructive/10 text-destructive rounded-lg px-4 py-3 max-w-md w-full">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="text-sm flex-1 text-start">
            {error || serverDetailMessage(bundle.error, t.errors.installFailed)}
          </span>
          {error &&
            !cpuUnsupported &&
            !remoteOcrReason &&
            !remoteGateMessage &&
            !pendingPublication && (
              <button
                type="button"
                onClick={handleInstall}
                className="flex items-center gap-1 text-sm font-medium hover:opacity-80"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t.features.retryButton}
              </button>
            )}
        </div>
      )}

      {isInstalling && progress && (
        <div className="w-full max-w-md space-y-2">
          <div className="h-2 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-500"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm text-muted-foreground min-w-0">
              <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              <span className="italic truncate">{progressLine}</span>
            </div>
            {eta && <p className="text-xs text-muted-foreground shrink-0 ms-2">{eta}</p>}
          </div>
        </div>
      )}

      {isQueued && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Clock className="h-5 w-5" />
          <span className="text-sm font-medium">{t.features.queued}</span>
        </div>
      )}

      {!isInstalling && !error && !isQueued && (
        <button
          type="button"
          onClick={handleInstall}
          disabled={
            cpuUnsupported ||
            remoteOcrReason !== null ||
            remoteGateMessage !== null ||
            pendingPublication
          }
          aria-describedby={disabledReasonIds}
          className="px-6 py-2.5 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 font-medium disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-primary"
        >
          {isRepair
            ? format(t.features.repairButton, { name: displayName })
            : format(t.features.enableButton, { name: displayName })}
        </button>
      )}
    </div>
  );
}
