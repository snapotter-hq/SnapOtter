import { FileText, Moon, Mountain, Sparkles, User, UtensilsCrossed, Wand2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { appUrl } from "@/lib/app-url";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type EnhancementMode = "auto" | "portrait" | "landscape" | "low-light" | "food" | "document";

interface AnalysisScores {
  exposure: number;
  contrast: number;
  whiteBalance: number;
  saturation: number;
  sharpness: number;
  noise: number;
}

interface CorrectionParams {
  brightness: number;
  contrast: number;
  temperature: number;
  saturation: number;
  sharpness: number;
  denoise: number;
  backlit?: boolean;
}

interface AnalysisData {
  scores: AnalysisScores;
  corrections: CorrectionParams;
  issues: string[];
  suggestedMode: EnhancementMode;
}

const MODES: { value: EnhancementMode; icon: typeof Sparkles }[] = [
  { value: "auto", icon: Sparkles },
  { value: "portrait", icon: User },
  { value: "landscape", icon: Mountain },
  { value: "low-light", icon: Moon },
  { value: "food", icon: UtensilsCrossed },
  { value: "document", icon: FileText },
];

const PRESET_MULTIPLIERS: Record<EnhancementMode, Record<string, number>> = {
  auto: {
    brightness: 1.0,
    contrast: 1.0,
    temperature: 1.0,
    saturation: 1.0,
    sharpness: 1.0,
    denoise: 1.0,
    clahe: 1.0,
    normalise: 1.0,
  },
  portrait: {
    brightness: 0.8,
    contrast: 0.7,
    temperature: 1.2,
    saturation: 0.6,
    sharpness: 0.5,
    denoise: 1.5,
    clahe: 0.7,
    normalise: 0.8,
  },
  landscape: {
    brightness: 1.0,
    contrast: 1.3,
    temperature: 1.0,
    saturation: 1.4,
    sharpness: 1.5,
    denoise: 0.5,
    clahe: 1.3,
    normalise: 1.2,
  },
  "low-light": {
    brightness: 1.8,
    contrast: 1.5,
    temperature: 1.0,
    saturation: 0.8,
    sharpness: 1.2,
    denoise: 2.0,
    clahe: 1.5,
    normalise: 1.5,
  },
  food: {
    brightness: 0.8,
    contrast: 1.1,
    temperature: 1.3,
    saturation: 1.3,
    sharpness: 1.2,
    denoise: 0.5,
    clahe: 1.1,
    normalise: 1.0,
  },
  document: {
    brightness: 1.5,
    contrast: 2.0,
    temperature: 1.0,
    saturation: 0.0,
    sharpness: 2.0,
    denoise: 2.0,
    clahe: 2.0,
    normalise: 1.5,
  },
};

const ISSUE_TO_TOGGLE: Record<string, string> = {
  underexposed: "exposure",
  overexposed: "exposure",
  "low-contrast": "contrast",
  "color-cast": "whiteBalance",
  desaturated: "saturation",
  "soft-focus": "sharpness",
  noisy: "denoise",
};

/**
 * Mirrors toneAdjustments() in packages/image-engine/src/operations/auto-enhance.ts.
 * Document mode drops a backlit lift and any contrast reduction.
 */
function previewToneAdjustments(
  c: CorrectionParams,
  mode: EnhancementMode,
  intensity: number,
  toggles: Record<string, boolean>,
): { exposure: number; contrast: number } {
  const presets = PRESET_MULTIPLIERS[mode];
  const scale = intensity / 50;
  const document = mode === "document";
  const exposure =
    toggles.exposure && !(document && c.backlit)
      ? c.brightness * (presets.brightness ?? 1) * scale
      : 0;
  const contrast = toggles.contrast ? c.contrast * (presets.contrast ?? 1) * scale : 0;
  return { exposure, contrast: document ? Math.max(0, contrast) : contrast };
}

interface ImageEnhancementControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
  onPreviewFilter?: (filter: string) => void;
}

export function ImageEnhancementControls({
  settings: _initialSettings,
  onChange,
  onPreviewFilter,
}: ImageEnhancementControlsProps) {
  const { t } = useTranslation();
  const modeLabels: Record<EnhancementMode, string> = {
    auto: t.toolSettings.imageEnhancement.auto,
    portrait: t.toolSettings.imageEnhancement.portrait,
    landscape: t.toolSettings.imageEnhancement.landscape,
    "low-light": t.toolSettings.imageEnhancement.lowLight,
    food: t.toolSettings.imageEnhancement.food,
    document: t.toolSettings.imageEnhancement.document,
  };
  const issueLabels: Record<string, string> = {
    underexposed: t.toolSettings.imageEnhancement.issueUnderexposed,
    overexposed: t.toolSettings.imageEnhancement.issueOverexposed,
    "low-contrast": t.toolSettings.imageEnhancement.issueLowContrast,
    "color-cast": t.toolSettings.imageEnhancement.issueColorCast,
    desaturated: t.toolSettings.imageEnhancement.issueDesaturated,
    "soft-focus": t.toolSettings.imageEnhancement.issueSoftFocus,
    noisy: t.toolSettings.imageEnhancement.issueNoisy,
  };
  const { files } = useFileStore();
  const [mode, setMode] = useState<EnhancementMode>("auto");
  const [intensity, setIntensity] = useState(50);
  const [analysis, setAnalysis] = useState<AnalysisData | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [toggles, setToggles] = useState<Record<string, boolean>>({
    exposure: true,
    contrast: true,
    whiteBalance: true,
    saturation: true,
    sharpness: true,
    denoise: true,
  });
  const [deepEnhance, setDeepEnhance] = useState(false);

  const analyzeAbortRef = useRef<AbortController | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Analyze image when files change
  useEffect(() => {
    if (files.length === 0) {
      setAnalysis(null);
      return;
    }

    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    setAnalyzing(true);
    const formData = new FormData();
    formData.append("file", files[0]);

    fetch(appUrl("/api/v1/tools/image/image-enhancement/analyze"), {
      method: "POST",
      body: formData,
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Analysis failed"))))
      .then((data: AnalysisData) => {
        setAnalysis(data);
        if (data.suggestedMode !== "auto") {
          setMode(data.suggestedMode);
        }
      })
      .catch((err) => {
        if (err.name !== "AbortError") {
          console.error("Analysis error:", err);
        }
      })
      .finally(() => setAnalyzing(false));

    return () => controller.abort();
  }, [files]);

  // Emit settings when mode/intensity/toggles change
  useEffect(() => {
    onChangeRef.current?.({ mode, intensity, corrections: toggles, deepEnhance });
  }, [mode, intensity, toggles, deepEnhance]);

  // CSS filter preview
  useEffect(() => {
    if (!onPreviewFilter || !analysis) {
      onPreviewFilter?.("");
      return;
    }

    const presets = PRESET_MULTIPLIERS[mode];
    const scale = intensity / 50;
    const c = analysis.corrections;
    const parts: string[] = [];

    // Same order, gates and clamps as the server's second pass
    // (toneAdjustments in auto-enhance.ts): the exposure curve, then contrast.
    const tone = previewToneAdjustments(c, mode, intensity, toggles);
    if (Math.abs(tone.exposure) > 2) {
      parts.push("url(#snapotter-enhance-exposure-filter)");
    }
    if (Math.abs(tone.contrast) > 2) {
      parts.push(`contrast(${Math.min(3, Math.max(0.2, 1 + tone.contrast / 100))})`);
    }
    if (toggles.saturation && Math.abs(c.saturation) > 2) {
      const adj = c.saturation * (presets.saturation ?? 1) * scale;
      parts.push(`saturate(${1 + adj / 100})`);
    }
    if (toggles.whiteBalance && Math.abs(c.temperature) > 2) {
      parts.push("url(#snapotter-enhance-temp-filter)");
    }
    if (toggles.sharpness && c.sharpness > 2) {
      parts.push("url(#snapotter-enhance-sharpen-filter)");
    }

    onPreviewFilter(parts.join(" "));
  }, [analysis, mode, intensity, toggles, onPreviewFilter]);

  const toggleCorrection = (key: string) => {
    setToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // The server's exposure step is a power curve (Sharp gamma), not a linear
  // gain, so the preview mirrors it with an SVG gamma transfer: exponent 1/g
  // lifts, g darkens, with g = 1 + |adj| / 100 capped at 3 (#4842).
  const exposureAdj = analysis
    ? previewToneAdjustments(analysis.corrections, mode, intensity, toggles).exposure
    : 0;
  const exposureGamma = Math.min(3, 1 + Math.abs(exposureAdj) / 100);
  const exposureExponent = exposureAdj > 0 ? 1 / exposureGamma : exposureGamma;

  const tempAdj = analysis
    ? (analysis.corrections.temperature * (PRESET_MULTIPLIERS[mode].temperature ?? 1) * intensity) /
      50 /
      100
    : 0;
  const sharpAdj = analysis
    ? (analysis.corrections.sharpness * (PRESET_MULTIPLIERS[mode].sharpness ?? 1) * intensity) /
      50 /
      100
    : 0;

  return (
    <>
      {/* Hidden SVG filters for preview */}
      {toggles.exposure && Math.abs(exposureAdj) > 2 && (
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <title>{t.toolSettings["image-enhancement"].exposureFilter}</title>
          <filter id="snapotter-enhance-exposure-filter" colorInterpolationFilters="sRGB">
            <feComponentTransfer>
              <feFuncR type="gamma" amplitude="1" exponent={exposureExponent} offset="0" />
              <feFuncG type="gamma" amplitude="1" exponent={exposureExponent} offset="0" />
              <feFuncB type="gamma" amplitude="1" exponent={exposureExponent} offset="0" />
            </feComponentTransfer>
          </filter>
        </svg>
      )}
      {toggles.whiteBalance && Math.abs(tempAdj) > 0.02 && (
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <title>{t.toolSettings["image-enhancement"].whiteBalanceTemperatureFilter}</title>
          <filter id="snapotter-enhance-temp-filter" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values={`${1 + tempAdj * 0.15} 0 0 0 0  0 ${1 + tempAdj * 0.05} 0 0 0  0 0 ${1 - tempAdj * 0.15} 0 0  0 0 0 1 0`}
            />
          </filter>
        </svg>
      )}
      {toggles.sharpness && sharpAdj > 0.02 && (
        <svg width="0" height="0" style={{ position: "absolute" }}>
          <title>{t.toolSettings["image-enhancement"].sharpenFilter}</title>
          <filter id="snapotter-enhance-sharpen-filter" colorInterpolationFilters="sRGB">
            <feConvolveMatrix
              order="3"
              preserveAlpha="true"
              kernelMatrix={`0 ${-sharpAdj} 0 ${-sharpAdj} ${1 + 4 * sharpAdj} ${-sharpAdj} 0 ${-sharpAdj} 0`}
            />
          </filter>
        </svg>
      )}

      {/* Mode selector */}
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {t.toolSettings.imageEnhancement.enhancementMode}
      </p>
      <div className="grid grid-cols-3 gap-1">
        {MODES.map(({ value, icon: Icon }) => (
          <button
            key={value}
            type="button"
            onClick={() => setMode(value)}
            className={`flex items-center justify-center gap-1 text-xs py-2 rounded transition-colors ${
              mode === value
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-primary/10"
            }`}
          >
            <Icon className="h-3 w-3" />
            {modeLabels[value]}
          </button>
        ))}
      </div>

      {/* Intensity slider */}
      <div className="pt-1">
        <div className="flex justify-between items-center">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t.toolSettings.imageEnhancement.intensity}
          </p>
          <span className="text-xs font-mono text-foreground tabular-nums">{intensity}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={intensity}
          onChange={(e) => setIntensity(Number(e.target.value))}
          className="w-full mt-1"
        />
      </div>

      {/* Deep Enhance toggle */}
      <div className="flex items-center justify-between py-1">
        <div className="flex items-center gap-2">
          <Wand2 className="h-3.5 w-3.5 text-muted-foreground" />
          <div>
            <p className="text-xs font-medium">{t.toolSettings.imageEnhancement.deepEnhance}</p>
            <p className="text-[10px] text-muted-foreground">
              {t.toolSettings["image-enhancement"].removesNoiseAndArtifactsUsing}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={deepEnhance}
          onClick={() => setDeepEnhance(!deepEnhance)}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
            deepEnhance ? "bg-primary" : "bg-muted"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
              deepEnhance ? "translate-x-4.5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {/* Analysis badges */}
      {analyzing && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
          <div className="h-3 w-3 border border-primary border-t-transparent rounded-full animate-spin" />
          {t.toolSettings["image-enhancement"].analyzingImage}
        </div>
      )}

      {analysis && !analyzing && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t.toolSettings.imageEnhancement.detectedIssues}
          </p>
          {analysis.issues.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t.toolSettings["image-enhancement"].imageLooksGoodFineTune}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1">
              {analysis.issues.map((issue) => {
                const toggleKey = ISSUE_TO_TOGGLE[issue];
                const isEnabled = toggleKey ? toggles[toggleKey] !== false : true;
                return (
                  <button
                    key={issue}
                    type="button"
                    onClick={() => toggleKey && toggleCorrection(toggleKey)}
                    className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded-full transition-colors ${
                      isEnabled
                        ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                        : "bg-muted text-muted-foreground line-through"
                    }`}
                  >
                    {issueLabels[issue] || issue}
                    {isEnabled && toggleKey && <X className="h-2.5 w-2.5 opacity-60" />}
                  </button>
                );
              })}
            </div>
          )}

          {/* Score indicators */}
          <div className="grid grid-cols-3 gap-x-3 gap-y-1 pt-1">
            {(
              [
                [t.toolSettings.imageEnhancement.scoreExposure, analysis.scores.exposure],
                [t.toolSettings.imageEnhancement.scoreContrast, analysis.scores.contrast],
                [t.toolSettings.imageEnhancement.scoreWhiteBalance, analysis.scores.whiteBalance],
                [t.toolSettings.imageEnhancement.scoreSaturation, analysis.scores.saturation],
                [t.toolSettings.imageEnhancement.scoreSharpness, analysis.scores.sharpness],
                [t.toolSettings.imageEnhancement.scoreNoise, analysis.scores.noise],
              ] as const
            ).map(([label, score]) => (
              <div key={label} className="flex items-center gap-1.5">
                <div className="flex-1 h-1 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      score < 35 ? "bg-amber-500" : score > 65 ? "bg-blue-500" : "bg-emerald-500"
                    }`}
                    style={{ width: `${score}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground w-10 shrink-0">{label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/**
 * After a batch, says how many files skipped Deep Enhance and, when they all
 * skipped for the same reason, why (#1303). Each entry's resultNotes carries
 * its reason from the batch's per-file notes. A single file has its own notice.
 */
export function DeepEnhanceBatchNote() {
  const { t } = useTranslation();
  const { entries } = useFileStore();
  if (entries.length < 2) return null;
  // Only a settled batch: a note left by an earlier single run would otherwise
  // read "1 of 2" as soon as a second file is added.
  if (entries.some((entry) => entry.status === "pending" || entry.status === "processing")) {
    return null;
  }
  const skipped = entries.filter(
    (entry) => entry.status === "completed" && entry.resultNotes?.deepEnhanceSkipped,
  );
  if (skipped.length === 0) return null;
  const reasons = new Set(skipped.map((entry) => entry.resultNotes?.deepEnhanceSkipped));
  const reason = reasons.size === 1 ? [...reasons][0] : undefined;
  const copy = t.toolSettings.imageEnhancement;
  const template =
    reason === "failed"
      ? copy.batchDeepEnhanceSkippedFailed
      : reason === "unavailable"
        ? copy.batchDeepEnhanceSkippedUnavailable
        : reason === "animated"
          ? copy.batchDeepEnhanceSkippedAnimated
          : copy.batchDeepEnhanceSkipped;
  return (
    <p
      role="status"
      data-testid="image-enhancement-batch-deep-skipped"
      className="text-xs text-amber-700 dark:text-amber-400"
    >
      {format(template, { count: skipped.length, total: entries.length })}
    </p>
  );
}

// Wrapper with process/download flow

export function ImageEnhancementSettings({
  onPreviewFilter,
}: {
  onPreviewFilter?: (filter: string) => void;
}) {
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
    resultPayload,
  } = useToolProcessor("image-enhancement");
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const { applyKey } = useToolPresetBridge("image-enhancement", settings, setSettings);

  const hasFile = files.length > 0;
  // Set by the API when Deep Enhance was requested but the result is the
  // standard pass (#950). Single-file only, like the download link: a batch
  // gets DeepEnhanceBatchNote's summary instead (#1303). resultPayload outlives a file
  // swap while downloadUrl does not, so gating on it keeps the notice attached
  // to the result it describes.
  const skipReason =
    files.length <= 1 && downloadUrl ? resultPayload?.deepEnhanceSkipped : undefined;
  const skipNotice =
    skipReason === "failed"
      ? t.toolSettings.imageEnhancement.deepEnhanceSkippedFailed
      : skipReason === "unavailable"
        ? t.toolSettings.imageEnhancement.deepEnhanceSkippedUnavailable
        : skipReason === "animated"
          ? t.toolSettings.imageEnhancement.deepEnhanceSkippedAnimated
          : null;

  const handleProcess = () => {
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && !processing) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <ImageEnhancementControls
        key={applyKey}
        settings={settings}
        onChange={setSettings}
        onPreviewFilter={onPreviewFilter}
      />

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {skipNotice && !processing && (
        <p
          role="status"
          data-testid="image-enhancement-deep-skipped"
          className="text-xs text-amber-700 dark:text-amber-400"
        >
          {skipNotice}
        </p>
      )}

      {!processing && <DeepEnhanceBatchNote />}

      {originalSize != null && processedSize != null && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            {format(t.toolSettings["image-enhancement"].originalSizeKb, {
              size: (originalSize / 1024).toFixed(1),
            })}
          </p>
          <p>
            {format(t.toolSettings["image-enhancement"].enhancedSizeKb, {
              size: (processedSize / 1024).toFixed(1),
            })}
          </p>
        </div>
      )}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={
            files.length > 1
              ? format(t.toolSettings.imageEnhancement.progressLabelBatch, {
                  count: files.length,
                })
              : t.toolSettings.imageEnhancement.progressLabel
          }
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="image-enhancement-submit"
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {files.length > 1
            ? settings.deepEnhance
              ? format(t.toolSettings.imageEnhancement.submitDeepBatch, { count: files.length })
              : format(t.toolSettings.imageEnhancement.submitBatch, { count: files.length })
            : settings.deepEnhance
              ? t.toolSettings["image-enhancement"].deepEnhance
              : t.toolSettings["image-enhancement"].enhance}
        </button>
      )}

      {downloadUrl && files.length <= 1 && (
        <ResultDownloadLink href={downloadUrl} testId="image-enhancement-download" />
      )}
    </form>
  );
}
