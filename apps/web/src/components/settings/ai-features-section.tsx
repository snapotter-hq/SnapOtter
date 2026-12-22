import {
  type FeatureBundleState,
  type FeatureInstallProgress,
  sanitizeFeatureVersion,
  type Tool,
} from "@snapotter/shared";
import {
  AlertTriangle,
  Clock,
  Download,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import {
  apiGet,
  failedAnswerMessage,
  formatHeaders,
  serverDetailMessage,
  userErrorMessage,
} from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import {
  bundleDescription,
  bundleName,
  isRemoteGateReason,
  remoteOcrCompatibilityMessage,
  remoteWorkerGateMessage,
} from "@/lib/bundle-i18n";
import { readyToolsForBundle } from "@/lib/bundle-install-handoff";
import { formatTimeRemaining } from "@/lib/feature-eta";
import { format, formatFileSize } from "@/lib/format";
import { serverStageText } from "@/lib/server-stage";
import { getToolName } from "@/lib/tool-i18n";
import { useFeaturesStore } from "@/stores/features-store";
import { useSettingsStore } from "@/stores/settings-store";

export { formatTimeRemaining } from "@/lib/feature-eta";

export function AiFeaturesSection({ onNavigate }: { onNavigate?: () => void } = {}) {
  const { t } = useTranslation();
  const {
    bundles,
    bundlesStale,
    fetch,
    installing,
    errors,
    queued,
    canceling,
    installAllActive,
    downloadEtaMs,
    installBundle,
    uninstallBundle,
    cancelInstall,
    reinstallBundle,
    installAll,
    resetEnvironment,
    resetError,
    resetVenvKept,
    canReseedVenv,
  } = useFeaturesStore();
  const aiToolsDisabled = useSettingsStore((s) => s.settings.disableAiTools === "true");
  const [diskUsage, setDiskUsage] = useState<number | null>(null);
  const installableBundles = bundles.filter(
    (bundle) =>
      bundle.compatibility !== "incompatible" &&
      !bundle.pendingPublication &&
      !isRemoteGateReason(bundle.compatibilityReason),
  );

  const loadDiskUsage = useCallback(async () => {
    try {
      const data = await apiGet<{ totalBytes: number }>("/v1/admin/features/disk-usage");
      setDiskUsage(data.totalBytes);
    } catch {}
  }, []);

  useEffect(() => {
    if (aiToolsDisabled) return;
    void fetch();
    void loadDiskUsage();
  }, [aiToolsDisabled, fetch, loadDiskUsage]);

  const prevInstallingKeys = useRef(new Set(Object.keys(installing)));
  useEffect(() => {
    const currentKeys = new Set(Object.keys(installing));
    for (const key of prevInstallingKeys.current) {
      if (!currentKeys.has(key)) {
        loadDiskUsage();
        break;
      }
    }
    prevInstallingKeys.current = currentKeys;
  }, [installing, loadDiskUsage]);

  if (aiToolsDisabled) {
    return (
      <div className="space-y-5">
        <div>
          <h3 className="text-lg font-semibold text-foreground">{t.settings.aiFeatures.title}</h3>
          <p role="status" className="text-sm text-muted-foreground mt-1">
            {t.settings.aiFeatures.disabledByEnv}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-foreground">{t.settings.aiFeatures.title}</h3>
          <p className="text-sm text-muted-foreground mt-1">{t.settings.aiFeatures.description}</p>
        </div>
        <button
          type="button"
          onClick={installAll}
          disabled={
            installAllActive || installableBundles.every((bundle) => bundle.status === "installed")
          }
          className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors disabled:opacity-50"
        >
          <Download className="h-4 w-4" />
          {t.settings.aiFeatures.installAll}
        </button>
      </div>

      <div className="space-y-3">
        {bundlesStale && (
          <p role="status" className="text-sm text-muted-foreground">
            {t.settings.aiFeatures.statusStale}
          </p>
        )}
        {bundles.map((bundle) => (
          <BundleCard
            key={bundle.id}
            bundle={bundle}
            progress={installing[bundle.id] ?? null}
            error={errors[bundle.id] ?? null}
            onInstall={() => installBundle(bundle.id)}
            onUninstall={() => uninstallBundle(bundle.id)}
            onReinstall={() => reinstallBundle(bundle.id)}
            onCancel={() => cancelInstall(bundle.id)}
            isInstalling={!!installing[bundle.id]}
            isQueued={queued.includes(bundle.id)}
            isCanceling={canceling.includes(bundle.id)}
            etaMs={downloadEtaMs(bundle.id)}
            readyTools={readyToolsForBundle(bundle.id, bundles)}
            onNavigate={onNavigate}
          />
        ))}
      </div>

      {diskUsage !== null && (
        <p className="text-xs text-muted-foreground pt-2 border-t border-border">
          {format(t.settings.aiFeatures.diskUsage, { size: formatFileSize(diskUsage) })}
        </p>
      )}

      <ImportBundleSection
        onImported={() => {
          fetch();
          loadDiskUsage();
        }}
      />

      <ResetEnvironmentSection
        onReset={resetEnvironment}
        error={resetError}
        venvKept={resetVenvKept}
        canReseedVenv={canReseedVenv}
        onResetDone={loadDiskUsage}
      />
    </div>
  );
}

function ResetEnvironmentSection({
  onReset,
  error,
  venvKept,
  canReseedVenv,
  onResetDone,
}: {
  onReset: () => Promise<void>;
  error: string | null;
  venvKept: boolean;
  canReseedVenv: boolean;
  onResetDone: () => void;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleReset = async () => {
    setConfirming(false);
    setResetting(true);
    try {
      await onReset();
      onResetDone();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="pt-4 border-t border-border space-y-2">
      <div className="flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
        <div>
          <h4 className="text-sm font-medium text-foreground">
            {t.settings.aiFeatures.resetTitle}
          </h4>
          <p className="text-xs text-muted-foreground mt-0.5">
            {canReseedVenv
              ? t.settings.aiFeatures.resetDescription
              : t.settings.aiFeatures.resetDescriptionPartial}
          </p>
        </div>
      </div>

      {!confirming && (
        <button
          type="button"
          disabled={resetting}
          onClick={() => setConfirming(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-destructive/10 hover:text-destructive transition-colors disabled:opacity-50"
        >
          {resetting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          {t.settings.aiFeatures.resetButton}
        </button>
      )}

      {confirming && (
        <div className="space-y-2">
          <p className="text-xs text-destructive">
            {canReseedVenv
              ? t.settings.aiFeatures.resetConfirmMessage
              : t.settings.aiFeatures.resetConfirmMessagePartial}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleReset}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-sm font-medium hover:bg-destructive/90 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t.common.confirm}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:bg-muted transition-colors"
            >
              {t.common.cancel}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="text-xs text-destructive">
          {format(t.settings.aiFeatures.resetFailed, { error })}
        </p>
      )}

      {!error && venvKept && (
        <p role="status" className="text-xs text-muted-foreground">
          {t.settings.aiFeatures.resetVenvKept}
        </p>
      )}
    </div>
  );
}

function ImportBundleSection({ onImported }: { onImported: () => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"ocr" | "legacy">("ocr");
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; message: string } | null>(
    null,
  );
  const [ocrIndex, setOcrIndex] = useState<File | null>(null);
  const [ocrArchive, setOcrArchive] = useState<File | null>(null);
  const [legacyArchive, setLegacyArchive] = useState<File | null>(null);
  const indexRef = useRef<HTMLInputElement>(null);
  const ocrArchiveRef = useRef<HTMLInputElement>(null);
  const legacyArchiveRef = useRef<HTMLInputElement>(null);
  const canImport = mode === "ocr" ? !!ocrIndex && !!ocrArchive : !!legacyArchive;

  const handleImport = async () => {
    if (!canImport) return;
    setImporting(true);
    setFeedback(null);

    const formData = new FormData();
    if (mode === "ocr" && ocrIndex && ocrArchive) {
      formData.append("index", ocrIndex);
      formData.append("archive", ocrArchive);
    } else if (mode === "legacy" && legacyArchive) {
      formData.append("file", legacyArchive);
    }

    try {
      const res = await fetch(appUrl("/api/v1/admin/features/import"), {
        method: "POST",
        headers: formatHeaders(),
        body: formData,
      });

      // These two refusals are fixed by their status alone, so they get their
      // own translated line (#1445).
      if (res.status === 409 || res.status === 507) {
        setFeedback({
          type: "error",
          message:
            res.status === 409
              ? t.settings.aiFeatures.importBusy
              : t.settings.aiFeatures.importNoSpace,
        });
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(failedAnswerMessage(t, body, res.status, t.errors.failedWithStatus));
      }

      setFeedback({ type: "success", message: t.settings.aiFeatures.importSuccess });
      setOcrIndex(null);
      setOcrArchive(null);
      setLegacyArchive(null);
      for (const input of [indexRef.current, ocrArchiveRef.current, legacyArchiveRef.current]) {
        if (input) input.value = "";
      }
      onImported();
    } catch (err) {
      // The import's reasons are specific and technical (a bad signature, a
      // missing file in the archive) and carry no code to translate, so the
      // detail stays inside the translated sentence.
      const msg = userErrorMessage(t, err, t.errors.generic);
      setFeedback({
        type: "error",
        message: format(t.settings.aiFeatures.importError, { error: msg }),
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="pt-4 border-t border-border space-y-2">
      <div>
        <h4 className="text-sm font-medium text-foreground">
          {t.settings.aiFeatures.importBundle}
        </h4>
        <p className="text-xs text-muted-foreground mt-0.5">
          {t.settings.aiFeatures.importDescription}
        </p>
      </div>
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium text-foreground">
          {t.settings.aiFeatures.importType}
        </legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="radio"
              name="ai-bundle-import-type"
              value="ocr"
              checked={mode === "ocr"}
              onChange={() => {
                setMode("ocr");
                setFeedback(null);
              }}
            />
            {t.settings.aiFeatures.importOcr}
          </label>
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="radio"
              name="ai-bundle-import-type"
              value="legacy"
              checked={mode === "legacy"}
              onChange={() => {
                setMode("legacy");
                setFeedback(null);
              }}
            />
            {t.settings.aiFeatures.importLegacy}
          </label>
        </div>
      </fieldset>

      {mode === "ocr" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-medium text-foreground">
            <span>{t.settings.aiFeatures.importOcrIndex}</span>
            <input
              ref={indexRef}
              type="file"
              accept=".json,application/json"
              disabled={importing}
              onChange={(event) => setOcrIndex(event.target.files?.[0] ?? null)}
              className="block w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-muted-foreground file:me-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium file:text-foreground"
            />
          </label>
          <label className="space-y-1 text-xs font-medium text-foreground">
            <span>{t.settings.aiFeatures.importOcrArchive}</span>
            <input
              ref={ocrArchiveRef}
              type="file"
              accept=".tar.gz,.tgz,application/gzip"
              disabled={importing}
              onChange={(event) => setOcrArchive(event.target.files?.[0] ?? null)}
              className="block w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-muted-foreground file:me-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium file:text-foreground"
            />
          </label>
        </div>
      ) : (
        <label className="block space-y-1 text-xs font-medium text-foreground">
          <span>{t.settings.aiFeatures.importLegacyArchive}</span>
          <input
            ref={legacyArchiveRef}
            type="file"
            accept=".tar.gz,.tgz,application/gzip"
            disabled={importing}
            onChange={(event) => setLegacyArchive(event.target.files?.[0] ?? null)}
            className="block w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs text-muted-foreground file:me-2 file:rounded file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium file:text-foreground"
          />
        </label>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={importing || !canImport}
          onClick={handleImport}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-50"
        >
          {importing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Upload className="h-3.5 w-3.5" />
          )}
          {importing ? t.settings.aiFeatures.importing : t.settings.aiFeatures.importButton}
        </button>
      </div>
      {feedback && (
        <p
          role={feedback.type === "error" ? "alert" : "status"}
          aria-live="polite"
          className={`text-xs ${feedback.type === "success" ? "text-success-ink" : "text-destructive"}`}
        >
          {feedback.message}
        </p>
      )}
    </div>
  );
}

function BundleCard({
  bundle,
  progress,
  error,
  onInstall,
  onUninstall,
  onReinstall,
  onCancel,
  isInstalling,
  isQueued,
  isCanceling,
  etaMs,
  readyTools,
  onNavigate,
}: {
  bundle: FeatureBundleState;
  progress: FeatureInstallProgress | null;
  error: string | null;
  onInstall: () => void;
  onUninstall: () => void;
  onReinstall: () => void;
  onCancel: () => void;
  isInstalling: boolean;
  isQueued: boolean;
  isCanceling: boolean;
  etaMs: number | null;
  readyTools: Tool[];
  onNavigate?: () => void;
}) {
  const { t, locale } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const incompatible = bundle.compatibility === "incompatible";
  const cpuUnsupported = incompatible && bundle.compatibilityReason === "cpu-no-avx";
  const remoteOcrReason = incompatible
    ? remoteOcrCompatibilityMessage(t, bundle.compatibilityReason)
    : null;
  const remoteGateReason = isRemoteGateReason(bundle.compatibilityReason)
    ? bundle.compatibilityReason
    : null;
  const remoteGateMessage = remoteGateReason
    ? remoteWorkerGateMessage(t, remoteGateReason, bundle)
    : null;
  const pendingPublication = bundle.pendingPublication === true;
  const cpuReasonId = `bundle-${bundle.id}-cpu-reason`;
  const remoteOcrReasonId = `bundle-${bundle.id}-remote-ocr-reason`;
  const remoteGateReasonId = `bundle-${bundle.id}-remote-gate-reason`;
  const pendingReasonId = `bundle-${bundle.id}-pending-reason`;
  const disabledReasonIds =
    [
      cpuUnsupported ? cpuReasonId : null,
      remoteOcrReason ? remoteOcrReasonId : null,
      remoteGateMessage ? remoteGateReasonId : null,
      pendingPublication ? pendingReasonId : null,
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  const displayedError =
    error ??
    (remoteGateReason || !bundle.error
      ? null
      : serverDetailMessage(bundle.error, t.errors.installFailed));
  const [messageIndex, setMessageIndex] = useState(() =>
    Math.floor(Math.random() * t.features.progressMessages.length),
  );
  const status = isQueued ? "queued" : isInstalling ? "installing" : bundle.status;
  const cancelable = status === "queued" || status === "installing";
  const remoteInstalledVersion = sanitizeFeatureVersion(bundle.remoteInstalledVersion) ?? null;
  const localInstalledVersion = sanitizeFeatureVersion(bundle.localInstalledVersion) ?? null;
  const servesFromWorker = bundle.remoteInstalled ?? remoteInstalledVersion !== null;
  // A local install that cannot run has no version but is still there to
  // repair or remove (#6522). Older responses omit both fields, so only a
  // known absence hides local actions.
  const showLocalControls = bundle.localInstallPresent ?? bundle.localInstalledVersion !== null;
  // A non-OCR bundle can also lack a version while its install is fine, so the
  // broken-local-copy line is keyed on OCR (#6534). It explains the local
  // controls, which only sit on an installed card.
  const localOcrCopyUnusable =
    status === "installed" &&
    bundle.id === "ocr" &&
    bundle.localInstallPresent === true &&
    localInstalledVersion === null;
  const localUninstallLabel = servesFromWorker
    ? t.settings.aiFeatures.uninstallLocal
    : t.settings.aiFeatures.uninstall;

  useEffect(() => {
    if (!showLocalControls || (status !== "installed" && status !== "error")) {
      setConfirming(false);
    }
  }, [showLocalControls, status]);

  useEffect(() => {
    if (!isInstalling) return;
    const interval = setInterval(() => {
      setMessageIndex((prev) => (prev + 1) % t.features.progressMessages.length);
    }, 3000);
    return () => clearInterval(interval);
  }, [isInstalling, t]);

  // The stage text is the only real information once the download ends; a
  // parked stage percent cannot be extrapolated into a time (#1050).
  const progressLine =
    progress?.bytes !== undefined
      ? t.features.progressMessages[messageIndex]
      : serverStageText(t, locale, progress?.stage) || t.features.progressMessages[messageIndex];
  const eta = etaMs === null ? null : formatTimeRemaining(etaMs, t, locale);

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="flex items-center justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">{bundleName(t, bundle)}</p>
          <p className="text-xs text-muted-foreground">
            {bundleDescription(t, bundle)} (~
            {bundle.downloadBytes ? formatFileSize(bundle.downloadBytes) : bundle.estimatedSize}
            {bundle.installedBytes
              ? `, ${format(t.settings.aiFeatures.sizeOnDisk, {
                  size: formatFileSize(bundle.installedBytes),
                })}`
              : ""}
            )
          </p>
          {servesFromWorker && status !== "installed" && (
            <p className="text-xs text-muted-foreground mt-1">
              {t.settings.aiFeatures.installedOnWorker}
            </p>
          )}
          {remoteInstalledVersion !== null && (
            <p className="text-xs text-muted-foreground mt-1">
              {format(t.settings.aiFeatures.workerVersion, { version: remoteInstalledVersion })}
            </p>
          )}
          {localInstalledVersion !== null && (
            <p className="text-xs text-muted-foreground mt-1">
              {format(t.settings.aiFeatures.localVersion, { version: localInstalledVersion })}
            </p>
          )}
          {localOcrCopyUnusable && (
            <p className="text-xs text-muted-foreground mt-1">
              {bundle.localInstallBlocked === true
                ? t.settings.aiFeatures.localCopyUnusableBlocked
                : t.settings.aiFeatures.localCopyUnusable}
            </p>
          )}
          {cpuUnsupported && (
            <p id={cpuReasonId} className="text-xs text-muted-foreground mt-1">
              {t.errors.codes.FEATURE_CPU_UNSUPPORTED}
            </p>
          )}
          {remoteOcrReason && (
            <p id={remoteOcrReasonId} className="text-xs text-muted-foreground mt-1">
              {remoteOcrReason}
            </p>
          )}
          {remoteGateMessage && (
            <p id={remoteGateReasonId} className="text-xs text-muted-foreground mt-1">
              {remoteGateMessage}
            </p>
          )}
          {pendingPublication && (
            <p id={pendingReasonId} className="text-xs text-muted-foreground mt-1">
              {t.settings.aiFeatures.notPublished}
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0 ms-4">
          <div className="flex items-center gap-1.5">
            {status === "installed" && (
              <>
                <span className="bg-green-500 rounded-full h-2 w-2" />
                <span className="text-xs text-muted-foreground">
                  {servesFromWorker
                    ? t.settings.aiFeatures.installedOnWorker
                    : t.settings.aiFeatures.installed}
                </span>
              </>
            )}
            {status === "not_installed" && !displayedError && (
              <>
                <span className="bg-muted-foreground rounded-full h-2 w-2" />
                <span className="text-xs text-muted-foreground">
                  {t.settings.aiFeatures.notInstalled}
                </span>
              </>
            )}
            {status === "queued" && (
              <>
                <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">
                  {t.settings.aiFeatures.queued}
                </span>
              </>
            )}
            {status === "installing" && progress && (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                <span className="text-xs text-muted-foreground">{progress.percent}%</span>
              </>
            )}
            {(status === "error" || displayedError) && (
              <>
                <span className="bg-destructive rounded-full h-2 w-2" />
                {displayedError && (
                  <span className="text-xs text-destructive truncate max-w-[120px]">
                    {displayedError}
                  </span>
                )}
              </>
            )}
          </div>

          {status === "not_installed" &&
            !displayedError &&
            (cpuUnsupported || remoteOcrReason || remoteGateMessage || pendingPublication) && (
              <button
                type="button"
                disabled
                aria-describedby={disabledReasonIds}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium opacity-50 cursor-not-allowed"
              >
                <Download className="h-3.5 w-3.5" />
                {t.settings.aiFeatures.install}
              </button>
            )}
          {status === "not_installed" &&
            !displayedError &&
            !incompatible &&
            !remoteGateMessage &&
            !pendingPublication && (
              <button
                type="button"
                onClick={onInstall}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                {t.settings.aiFeatures.install}
              </button>
            )}
          {status === "installed" && !confirming && showLocalControls && (
            <div className="flex items-center gap-2">
              {/* Repair reinstalls, and the server refuses that install here,
                  so it would only leave the bundle uninstalled (#4680, #6522). */}
              {!cpuUnsupported &&
                !remoteGateReason &&
                !pendingPublication &&
                bundle.localInstallBlocked !== true && (
                  <button
                    type="button"
                    onClick={onReinstall}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:bg-muted transition-colors"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    {servesFromWorker
                      ? t.settings.aiFeatures.repairLocal
                      : t.settings.aiFeatures.repair}
                  </button>
                )}
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {localUninstallLabel}
              </button>
            </div>
          )}
          {(status === "installed" || status === "error") && confirming && showLocalControls && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirming(false);
                  onUninstall();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-destructive text-destructive-foreground text-sm font-medium hover:bg-destructive/90 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t.common.confirm}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:bg-muted transition-colors"
              >
                {t.common.cancel}
              </button>
            </div>
          )}
          {status === "installing" && (
            <button
              type="button"
              disabled
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium opacity-50"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {t.settings.aiFeatures.installing}
            </button>
          )}
          {cancelable && (
            <button
              type="button"
              onClick={onCancel}
              disabled={isCanceling}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:bg-muted transition-colors disabled:opacity-50"
            >
              {isCanceling ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t.common.cancel}
            </button>
          )}
          {(status === "error" || displayedError) &&
            !isInstalling &&
            !isQueued &&
            !confirming &&
            !incompatible &&
            !remoteGateReason &&
            !pendingPublication &&
            bundle.localInstallBlocked !== true && (
              <button
                type="button"
                onClick={onInstall}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t.common.retry}
              </button>
            )}
          {status === "error" && !confirming && showLocalControls && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {localUninstallLabel}
            </button>
          )}
        </div>
      </div>
      {status === "installed" && readyTools.length > 0 && (
        <ReadyToolLinks tools={readyTools} onNavigate={onNavigate} />
      )}
      {status === "installing" && progress && (
        <div className="mt-3 space-y-1.5">
          <div className="h-1.5 bg-muted rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all duration-500"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground italic">{progressLine}</p>
            {eta && <p className="text-xs text-muted-foreground shrink-0 ms-2">{eta}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

const READY_TOOLS_SHOWN = 3;

function ReadyToolLinks({ tools, onNavigate }: { tools: Tool[]; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const hidden = tools.length - READY_TOOLS_SHOWN;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>{t.settings.aiFeatures.readyTools}</span>
      {tools.slice(0, READY_TOOLS_SHOWN).map((tool) => (
        <Link
          key={tool.id}
          to={tool.route}
          onClick={onNavigate}
          className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
        >
          {getToolName(t, tool.id, tool.name)}
        </Link>
      ))}
      {hidden > 0 && <span>{format(t.toolPage.andMore, { count: hidden })}</span>}
    </p>
  );
}
