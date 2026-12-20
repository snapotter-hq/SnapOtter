import { FEATURE_BUNDLES } from "@snapotter/shared";
import { Download, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import {
  bundleName,
  featureIncompatibleMessage,
  isRemoteGateReason,
  remoteWorkerGateMessage,
} from "@/lib/bundle-i18n";
import { format, formatFileSize } from "@/lib/format";
import { useFeaturesStore } from "@/stores/features-store";
import { useFileStore } from "@/stores/file-store";

const COLORIZE_BUNDLE_ID = "object-eraser-colorize";

export interface RestorePhotoControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function RestorePhotoControls({
  settings: initialSettings,
  onChange,
}: RestorePhotoControlsProps) {
  const { t } = useTranslation();
  const [scratchRemoval, setScratchRemoval] = useState(true);
  const [faceEnhancement, setFaceEnhancement] = useState(true);
  const [fidelity, setFidelity] = useState(70);
  const [denoise, setDenoise] = useState(true);
  const [denoiseStrength, setDenoiseStrength] = useState(25);
  const [colorize, setColorize] = useState(false);
  const [colorizeStrength, setColorizeStrength] = useState(85);

  // Auto-Colorize is backed by the optional object-eraser-colorize bundle
  // (DDColor). Mirrors the Object Eraser HQ pack: pick the feature, and if the
  // pack is missing show the standard install prompt instead of silently
  // returning a B&W image.
  const { hasPermission } = useAuth();
  const colorizeBundle = useFeaturesStore((s) =>
    s.bundles.find((b) => b.id === COLORIZE_BUNDLE_ID),
  );
  const colorizeInstalled = colorizeBundle?.status === "installed";
  const installBundle = useFeaturesStore((s) => s.installBundle);
  const colorizeInstalling = useFeaturesStore((s) => s.installing[COLORIZE_BUNDLE_ID]);
  const colorizeQueued = useFeaturesStore((s) => s.queued.includes(COLORIZE_BUNDLE_ID));
  const colorizeInstallError = useFeaturesStore((s) => s.errors[COLORIZE_BUNDLE_ID]);
  const colorizeIncompatible = colorizeBundle?.compatibility === "incompatible";
  const colorizeRemoteGateReason = isRemoteGateReason(colorizeBundle?.compatibilityReason)
    ? colorizeBundle.compatibilityReason
    : null;
  const colorizeRemoteGateMessage =
    colorizeBundle && colorizeRemoteGateReason
      ? remoteWorkerGateMessage(t, colorizeRemoteGateReason, colorizeBundle)
      : null;
  const colorizeDisplayedError =
    colorizeInstallError ??
    (!colorizeIncompatible && !colorizeRemoteGateReason ? colorizeBundle?.error : null);
  const needsColorizePack = colorize && !colorizeInstalled;
  const isAdmin = hasPermission("features:manage");
  const colorizeSizeBytes = colorizeBundle?.missingDownloadBytes ?? colorizeBundle?.downloadBytes;
  const colorizeSize = colorizeSizeBytes
    ? formatFileSize(colorizeSizeBytes)
    : (colorizeBundle?.estimatedSize ??
      FEATURE_BUNDLES[COLORIZE_BUNDLE_ID]?.estimatedSize ??
      "1-2 GB");
  const colorizeBundleLabel = bundleName(
    t,
    colorizeBundle ?? {
      id: COLORIZE_BUNDLE_ID,
      name: FEATURE_BUNDLES[COLORIZE_BUNDLE_ID]?.name ?? "Object Eraser & Colorize",
    },
  );

  // One-time init from pipeline settings
  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.scratchRemoval != null)
      setScratchRemoval(Boolean(initialSettings.scratchRemoval));
    if (initialSettings.faceEnhancement != null)
      setFaceEnhancement(Boolean(initialSettings.faceEnhancement));
    if (initialSettings.fidelity != null) setFidelity(Number(initialSettings.fidelity) * 100);
    if (initialSettings.denoise != null) setDenoise(Boolean(initialSettings.denoise));
    if (initialSettings.denoiseStrength != null)
      setDenoiseStrength(Number(initialSettings.denoiseStrength));
    if (initialSettings.colorize != null) setColorize(Boolean(initialSettings.colorize));
    if (initialSettings.colorizeStrength != null)
      setColorizeStrength(Number(initialSettings.colorizeStrength));
  }, [initialSettings]);

  // Emit settings on change
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    onChangeRef.current?.({
      scratchRemoval,
      faceEnhancement,
      fidelity: fidelity / 100,
      denoise,
      denoiseStrength,
      colorize,
      colorizeStrength,
    });
  }, [
    scratchRemoval,
    faceEnhancement,
    fidelity,
    denoise,
    denoiseStrength,
    colorize,
    colorizeStrength,
  ]);

  return (
    <div className="space-y-4">
      {/* Feature toggles */}
      <div className="space-y-3">
        {/* Scratch Removal */}
        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <p className="text-sm font-medium">{t.toolSettings["restore-photo"].scratchRemoval}</p>
            <p className="text-[10px] text-muted-foreground">
              {t.toolSettings["restore-photo"].scratchRemovalDesc}
            </p>
          </div>
          <input
            type="checkbox"
            checked={scratchRemoval}
            onChange={(e) => setScratchRemoval(e.target.checked)}
            className="h-4 w-4 rounded border-muted-foreground accent-primary"
          />
        </label>

        {/* Face Enhancement */}
        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <p className="text-sm font-medium">{t.toolSettings["restore-photo"].faceEnhancement}</p>
            <p className="text-[10px] text-muted-foreground">
              {t.toolSettings["restore-photo"].faceEnhancementDesc}
            </p>
          </div>
          <input
            type="checkbox"
            checked={faceEnhancement}
            onChange={(e) => setFaceEnhancement(e.target.checked)}
            className="h-4 w-4 rounded border-muted-foreground accent-primary"
          />
        </label>

        {/* Fidelity slider (only when face enhancement is on) */}
        {faceEnhancement && (
          <div className="ps-2 border-s-2 border-primary/20">
            <div className="flex justify-between items-center">
              <p className="text-xs text-muted-foreground">
                {t.toolSettings["restore-photo"].faceFidelity}
              </p>
              <span className="text-xs font-mono tabular-nums">{fidelity}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={fidelity}
              onChange={(e) => setFidelity(Number(e.target.value))}
              className="w-full h-1.5 rounded-full appearance-none bg-muted accent-primary"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>{t.toolSettings["restore-photo"].enhanced}</span>
              <span>{t.toolSettings["restore-photo"].faithful}</span>
            </div>
          </div>
        )}

        {/* Noise Reduction */}
        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <p className="text-sm font-medium">{t.toolSettings["restore-photo"].noiseReduction}</p>
            <p className="text-[10px] text-muted-foreground">
              {t.toolSettings["restore-photo"].noiseReductionDesc}
            </p>
          </div>
          <input
            type="checkbox"
            checked={denoise}
            onChange={(e) => setDenoise(e.target.checked)}
            className="h-4 w-4 rounded border-muted-foreground accent-primary"
          />
        </label>

        {/* Denoise strength slider */}
        {denoise && (
          <div className="ps-2 border-s-2 border-primary/20">
            <div className="flex justify-between items-center">
              <p className="text-xs text-muted-foreground">
                {t.toolSettings["restore-photo"].denoiseStrength}
              </p>
              <span className="text-xs font-mono tabular-nums">{denoiseStrength}</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={denoiseStrength}
              onChange={(e) => setDenoiseStrength(Number(e.target.value))}
              className="w-full h-1.5 rounded-full appearance-none bg-muted accent-primary"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>{t.toolSettings["restore-photo"].subtle}</span>
              <span>{t.toolSettings["restore-photo"].strong}</span>
            </div>
          </div>
        )}

        <div className="border-t border-border pt-3" />

        {/* Auto-Colorize */}
        <label className="flex items-center justify-between cursor-pointer">
          <div>
            <p className="text-sm font-medium">{t.toolSettings["restore-photo"].autoColorize}</p>
            <p className="text-[10px] text-muted-foreground">
              {t.toolSettings["restore-photo"].autoColorizeDesc}
            </p>
          </div>
          <input
            type="checkbox"
            checked={colorize}
            onChange={(e) => setColorize(e.target.checked)}
            className="h-4 w-4 rounded border-muted-foreground accent-primary"
          />
        </label>

        {needsColorizePack && (
          <div
            data-testid="restore-photo-colorize-gate"
            className="rounded-lg border border-border bg-muted/40 p-3 text-start"
          >
            <p className="text-xs text-muted-foreground">
              {colorizeRemoteGateMessage ??
                (colorizeIncompatible
                  ? (colorizeBundle?.error ??
                    featureIncompatibleMessage(t, {
                      feature: colorizeBundle?.id ?? COLORIZE_BUNDLE_ID,
                      featureName:
                        colorizeBundle?.name ??
                        FEATURE_BUNDLES[COLORIZE_BUNDLE_ID]?.name ??
                        "Object Eraser & Colorize",
                      compatibilityReason: colorizeBundle?.compatibilityReason ?? undefined,
                    }))
                  : format(t.features.requiresDownload, { size: colorizeSize }))}
            </p>
            {!colorizeIncompatible &&
              !colorizeRemoteGateMessage &&
              (isAdmin ? (
                <button
                  type="button"
                  data-testid="restore-photo-install-colorize"
                  onClick={() => installBundle(COLORIZE_BUNDLE_ID)}
                  disabled={!!colorizeInstalling || colorizeQueued}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-50"
                >
                  {colorizeInstalling || colorizeQueued ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  {colorizeInstalling || colorizeQueued
                    ? t.settings.aiFeatures.installing
                    : format(t.features.enableButton, { name: colorizeBundleLabel })}
                </button>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">
                  {t.features.notEnabledDescription}
                </p>
              ))}
            {colorizeDisplayedError && (
              <p className="mt-1 text-xs text-destructive">{colorizeDisplayedError}</p>
            )}
          </div>
        )}

        {/* Colorize strength slider */}
        {colorize && (
          <div className="ps-2 border-s-2 border-primary/20">
            <div className="flex justify-between items-center">
              <p className="text-xs text-muted-foreground">
                {t.toolSettings["restore-photo"].colorizeStrength}
              </p>
              <span className="text-xs font-mono tabular-nums">{colorizeStrength}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={colorizeStrength}
              onChange={(e) => setColorizeStrength(Number(e.target.value))}
              className="w-full h-1.5 rounded-full appearance-none bg-muted accent-primary"
            />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>{t.toolSettings["restore-photo"].subtle}</span>
              <span>{t.toolSettings["restore-photo"].vivid}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function RestorePhotoSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const {
    processFiles,
    processAllFiles,
    processing,
    error,
    downloadUrl,
    originalSize,
    processedSize,
    progress,
  } = useToolProcessor("restore-photo");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("restore-photo", settings, setSettings);
  const colorizeBundle = useFeaturesStore((s) =>
    s.bundles.find((b) => b.id === COLORIZE_BUNDLE_ID),
  );
  const needsColorizePack = settings.colorize === true && colorizeBundle?.status !== "installed";

  const handleProcess = () => {
    if (needsColorizePack) return;
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  return (
    <div className="space-y-4">
      <RestorePhotoControls key={applyKey} settings={settings} onChange={setSettings} />

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Size info */}
      {originalSize != null && processedSize != null && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            {format(t.toolSettings["restore-photo"].originalKb, {
              size: (originalSize / 1024).toFixed(1),
            })}
          </p>
          <p>
            {format(t.toolSettings["restore-photo"].restoredKb, {
              size: (processedSize / 1024).toFixed(1),
            })}
          </p>
        </div>
      )}

      {/* Process button / progress */}
      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={
            hasMultiple
              ? format(t.toolSettings["restore-photo"].progressLabelBatch, { count: files.length })
              : t.toolSettings["restore-photo"].progressLabel
          }
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="restore-photo-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing || needsColorizePack}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {hasMultiple
            ? format(t.toolSettings["restore-photo"].submitBatch, { count: files.length })
            : t.toolSettings["restore-photo"].submit}
        </button>
      )}

      {/* Download (single file) */}
      {!hasMultiple && downloadUrl && (
        <ResultDownloadLink href={downloadUrl} testId="restore-photo-download" />
      )}
    </div>
  );
}
