import {
  EXAM_PRESETS,
  type ExamPreset,
  examPresetPixels,
  MAX_CONTENT_AWARE_RESIZE_PIXELS,
  MAX_IMAGE_DPI,
  MAX_RESIZE_OUTPUT_DIMENSION,
  MAX_RESIZE_PERCENTAGE,
  physicalToPixels,
  RESIZE_UNITS,
  type ResizeUnit,
  SOCIAL_MEDIA_PRESETS,
} from "@snapotter/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { HintIcon } from "@/components/common/hint-icon";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { largestRatioBox, pairedDimension, RESIZE_RATIO_PRESETS } from "@/lib/aspect-ratio";
import {
  isContentAwareAreaWithinLimit,
  isDimensionWithinLimit,
  isResizePercentageWithinLimit,
} from "@/lib/dimension-limits";
import { format } from "@/lib/format";
import { needsServerPreview } from "@/lib/image-preview";
import { socialPresetLabel } from "@/lib/social-preset-label";
import { useFileStore } from "@/stores/file-store";

type ResizeTab = "presets" | "custom" | "scale" | "content-aware";
type FitMode = "cover" | "contain" | "fill";

const FIT_MODES: FitMode[] = ["cover", "contain", "fill"];

// Group presets by platform
const platforms = [...new Set(SOCIAL_MEDIA_PRESETS.map((p) => p.platform))];

export interface ResizeControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
}

export function ResizeControls({ settings: initialSettings, onChange }: ResizeControlsProps) {
  const { t } = useTranslation();
  const { currentEntry, entries } = useFileStore();
  const originalSizeId = useId();
  const [tab, setTab] = useState<ResizeTab>("custom");
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  // Presets fill the canvas by cropping to cover; Fit inside letterboxes with
  // the chosen background colour instead.
  const [presetFit, setPresetFit] = useState<"cover" | "contain">("cover");
  const [presetBackground, setPresetBackground] = useState("#ffffff");
  const [width, setWidth] = useState<string>("");
  const [height, setHeight] = useState<string>("");
  // px keeps the original behaviour; cm, mm and in convert at the chosen DPI.
  const [unit, setUnit] = useState<ResizeUnit>("px");
  const [dpi, setDpi] = useState<string>("300");
  const [percentage, setPercentage] = useState<string>("50");
  // Matches the API default. Cover crops off-ratio sizes, so it's opt-in here (#4824).
  const [fit, setFit] = useState<FitMode>("contain");
  // "free" = independent width/height (default, unchanged behavior). "original" =
  // lock to the source image's ratio. Otherwise a RESIZE_RATIO_PRESETS id (e.g. "16:9").
  const [ratioId, setRatioId] = useState<string>("free");
  const [withoutEnlargement, setWithoutEnlargement] = useState(false);
  const contentAware = tab === "content-aware";
  const [protectFaces, setProtectFaces] = useState(false);
  const [blurRadius, setBlurRadius] = useState(4);
  const [sobelThreshold, setSobelThreshold] = useState(2);
  const [squareMode, setSquareMode] = useState(false);

  const { originalWidth, originalHeight } = currentEntry ?? {};
  const storedWidth = originalWidth && originalWidth > 0 ? originalWidth : undefined;
  const storedHeight = originalHeight && originalHeight > 0 ? originalHeight : undefined;
  // Server previews can be scaled down, so only probe browser-native uploads.
  const nativeImageUrl =
    tab === "custom" &&
    currentEntry &&
    !needsServerPreview(currentEntry.file) &&
    (storedWidth === undefined || storedHeight === undefined)
      ? currentEntry.blobUrl
      : null;
  const [nativeSize, setNativeSize] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);
  useEffect(() => {
    if (!nativeImageUrl) return;
    const image = new Image();
    image.onload = () => {
      const { naturalWidth, naturalHeight } = image;
      if (naturalWidth > 0 && naturalHeight > 0) {
        setNativeSize({ url: nativeImageUrl, width: naturalWidth, height: naturalHeight });
      }
    };
    image.onerror = () => setNativeSize(null);
    image.src = nativeImageUrl;
    return () => {
      image.onload = null;
      image.onerror = null;
    };
  }, [nativeImageUrl]);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.width != null) setWidth(String(initialSettings.width));
    if (initialSettings.height != null) setHeight(String(initialSettings.height));
    if (initialSettings.unit != null && RESIZE_UNITS.includes(initialSettings.unit as ResizeUnit)) {
      setUnit(initialSettings.unit as ResizeUnit);
    }
    if (initialSettings.dpi != null) setDpi(String(initialSettings.dpi));
    if (initialSettings.percentage != null) setPercentage(String(initialSettings.percentage));
    if (initialSettings.fit != null) setFit(initialSettings.fit as FitMode);
    if (initialSettings.withoutEnlargement != null)
      setWithoutEnlargement(Boolean(initialSettings.withoutEnlargement));
    if (initialSettings.protectFaces != null)
      setProtectFaces(Boolean(initialSettings.protectFaces));
    if (initialSettings.blurRadius != null) setBlurRadius(Number(initialSettings.blurRadius));
    if (initialSettings.sobelThreshold != null)
      setSobelThreshold(Number(initialSettings.sobelThreshold));
    if (initialSettings.square != null) setSquareMode(Boolean(initialSettings.square));
    if (initialSettings.background != null) setPresetBackground(String(initialSettings.background));
    if (initialSettings.preset != null) {
      setSelectedPreset(String(initialSettings.preset));
      setTab("presets");
    }
    if (initialSettings.fit === "cover" || initialSettings.fit === "contain") {
      setPresetFit(initialSettings.fit);
    }
    if (initialSettings.contentAware) setTab("content-aware");
    else if (initialSettings.percentage != null) setTab("scale");
    else if (initialSettings.preset != null) setTab("presets");
  }, [initialSettings]);

  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const settings: Record<string, unknown> = {};
    if (contentAware) {
      settings.contentAware = true;
      if (!squareMode) {
        if (width) settings.width = Number(width);
        if (height) settings.height = Number(height);
      }
      settings.protectFaces = protectFaces;
      settings.blurRadius = blurRadius;
      settings.sobelThreshold = sobelThreshold;
      settings.square = squareMode;
    } else if (tab === "scale") {
      settings.percentage = Number(percentage);
    } else if (tab === "presets") {
      // A platform preset carries its own pixel size on the server, so send the
      // id rather than a copy of the numbers. Exam presets have no server
      // canvas, so they keep sending the dimensions they filled in.
      const platformPreset =
        selectedPreset !== null &&
        SOCIAL_MEDIA_PRESETS.some((preset) => preset.id === selectedPreset);
      if (platformPreset) {
        settings.preset = selectedPreset;
        settings.fit = presetFit;
        if (presetFit === "contain") settings.background = presetBackground;
      } else {
        if (width) settings.width = Number(width);
        if (height) settings.height = Number(height);
        // Exam rows keep the presets tab's cover fit, as they did before the
        // platform presets took their own fit control.
        settings.fit = "cover";
      }
      settings.withoutEnlargement = withoutEnlargement;
    } else {
      if (width) settings.width = Number(width);
      if (height) settings.height = Number(height);
      // Only physical mode adds these, so a pixel request keeps its exact
      // payload and output metadata.
      if (unit !== "px") {
        settings.unit = unit;
        settings.dpi = Number(dpi);
      }
      settings.fit = fit;
      settings.withoutEnlargement = withoutEnlargement;
    }
    onChangeRef.current?.(settings);
  }, [
    tab,
    selectedPreset,
    presetFit,
    presetBackground,
    width,
    height,
    unit,
    dpi,
    percentage,
    fit,
    withoutEnlargement,
    protectFaces,
    blurRadius,
    sobelThreshold,
    squareMode,
    contentAware,
  ]);

  // Resolve a chip id to a numeric ratio (width / height), or null when it
  // shouldn't lock (Free, or Original before the source dimensions are known).
  const ratioValueFor = (id: string): number | null => {
    if (id === "free") return null;
    if (id === "original") {
      const w = currentEntry?.originalWidth;
      const h = currentEntry?.originalHeight;
      return w && h ? w / h : null;
    }
    return RESIZE_RATIO_PRESETS.find((p) => p.id === id)?.value ?? null;
  };

  // Linking only applies on the Custom tab; the width/height inputs are shared
  // with the Content-Aware tab, which manages its dimensions independently.
  const handleWidthChange = (raw: string) => {
    setWidth(raw);
    if (tab !== "custom") return;
    const r = ratioValueFor(ratioId);
    const n = Number(raw);
    if (r && raw !== "" && Number.isFinite(n) && n > 0) {
      setHeight(String(pairedDimension(n, r, "width")));
    }
  };

  const handleHeightChange = (raw: string) => {
    setHeight(raw);
    if (tab !== "custom") return;
    const r = ratioValueFor(ratioId);
    const n = Number(raw);
    if (r && raw !== "" && Number.isFinite(n) && n > 0) {
      setWidth(String(pairedDimension(n, r, "height")));
    }
  };

  const handleRatioSelect = (id: string) => {
    setRatioId(id);
    const r = ratioValueFor(id);
    if (!r) return;
    const w = Number(width);
    const h = Number(height);
    if (width !== "" && Number.isFinite(w) && w > 0) {
      // Keep the width the user already has, snap height to the ratio.
      setHeight(String(pairedDimension(w, r, "width")));
    } else if (height !== "" && Number.isFinite(h) && h > 0) {
      setWidth(String(pairedDimension(h, r, "height")));
    } else if (currentEntry?.originalWidth && currentEntry?.originalHeight) {
      // Nothing typed yet: prefill the largest box of this ratio that fits.
      const box = largestRatioBox(currentEntry.originalWidth, currentEntry.originalHeight, r);
      setWidth(String(box.width));
      setHeight(String(box.height));
    }
  };

  const handlePreset = (preset: (typeof SOCIAL_MEDIA_PRESETS)[number]) => {
    if (selectedPreset === preset.id) {
      setSelectedPreset(null);
      setWidth("");
      setHeight("");
    } else {
      setSelectedPreset(preset.id);
      setWidth(String(preset.width));
      setHeight(String(preset.height));
    }
  };

  // Exam presets use the same selection slot as the platform presets, so only
  // one row can be active and clicking the active one clears the box. A portal
  // that publishes no pixel size selects for its KB band and source only; it
  // never invents a box, and Submit stays disabled until one is set.
  const handleExamPreset = (
    preset: ExamPreset,
    pixels: { width: number; height: number } | null,
  ) => {
    const key = `exam:${preset.id}`;
    if (selectedPreset === key) {
      setSelectedPreset(null);
      if (pixels) {
        setWidth("");
        setHeight("");
      }
      return;
    }
    setSelectedPreset(key);
    if (pixels) {
      setWidth(String(pixels.width));
      setHeight(String(pixels.height));
    }
  };

  const selectedExamPreset =
    EXAM_PRESETS.find((preset) => `exam:${preset.id}` === selectedPreset) ?? null;

  const examKindLabel = (preset: ExamPreset) =>
    preset.kind === "photo"
      ? t.toolSettings.examPresets.photo
      : t.toolSettings.examPresets.signature;

  const examKbLabel = (preset: ExamPreset) =>
    preset.minKb === undefined
      ? format(t.toolSettings.examPresets.kbMax, { max: preset.maxKb })
      : format(t.toolSettings.examPresets.kbRange, {
          min: preset.minKb,
          max: preset.maxKb,
        });

  const tabClass = (t: ResizeTab) =>
    `flex-1 text-xs py-1.5 rounded ${tab === t ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`;

  const ratioChips: { id: string; label: string }[] = [
    { id: "free", label: t.toolSettings.resize.ratioFree },
    { id: "original", label: t.toolSettings.resize.ratioOriginal },
    ...RESIZE_RATIO_PRESETS.map((p) => ({ id: p.id, label: p.id })),
  ];

  // Dimensions are only in the payload on the custom and non-square
  // content-aware tabs; presets send their id instead. A leftover over-limit
  // value on another tab must not keep flagging the form.
  const dimensionsInPayload = contentAware ? !squareMode : tab === "custom";
  // Content-aware always works in pixels; the physical unit only applies to the
  // plain resize tool's custom tab.
  const physical = !contentAware && unit !== "px";
  const widthValue = width === "" ? undefined : Number(width);
  const heightValue = height === "" ? undefined : Number(height);
  const dpiValue = dpi === "" ? undefined : Number(dpi);
  const dpiInvalid =
    physical &&
    (dpiValue === undefined ||
      !Number.isInteger(dpiValue) ||
      dpiValue < 1 ||
      dpiValue > MAX_IMAGE_DPI);
  const toPixelSize = (value: number) =>
    physical && dpiValue !== undefined ? physicalToPixels(value, unit, dpiValue) : value;
  const widthPixels = widthValue === undefined ? undefined : toPixelSize(widthValue);
  const heightPixels = heightValue === undefined ? undefined : toPixelSize(heightValue);
  const widthOverLimit =
    dimensionsInPayload && widthPixels !== undefined && !isDimensionWithinLimit(widthPixels);
  const heightOverLimit =
    dimensionsInPayload && heightPixels !== undefined && !isDimensionWithinLimit(heightPixels);
  // Seam carving caps the product at 25 MP, far below the plain resize budget.
  const contentAwareAreaOverLimit =
    contentAware &&
    !squareMode &&
    widthValue !== undefined &&
    heightValue !== undefined &&
    isDimensionWithinLimit(widthValue) &&
    isDimensionWithinLimit(heightValue) &&
    !isContentAwareAreaWithinLimit(widthValue, heightValue);
  const dimensionsOverLimit = widthOverLimit || heightOverLimit || contentAwareAreaOverLimit;
  const physicalHint =
    dimensionsInPayload &&
    physical &&
    !dpiInvalid &&
    widthPixels !== undefined &&
    heightPixels !== undefined
      ? format(t.toolSettings.resize.physicalOutput, {
          width: widthPixels,
          height: heightPixels,
          dpi: dpiValue ?? 300,
        })
      : null;
  const dimensionError = dimensionsOverLimit ? (
    <p id="resize-dimension-error" className="mt-1 text-xs text-destructive-ink">
      {widthOverLimit || heightOverLimit
        ? format(t.toolSettings.resize.maxDimensionExceeded, { max: MAX_RESIZE_OUTPUT_DIMENSION })
        : format(t.toolSettings["content-aware-resize"].areaExceeded, {
            max: MAX_CONTENT_AWARE_RESIZE_PIXELS,
          })}
    </p>
  ) : null;
  const percentageValue = percentage === "" ? undefined : Number(percentage);
  const percentageOverLimit =
    percentageValue !== undefined && !isResizePercentageWithinLimit(percentageValue);

  const selectedNativeSize = nativeSize?.url === nativeImageUrl ? nativeSize : null;
  const sourceWidth = storedWidth ?? selectedNativeSize?.width;
  const sourceHeight = storedHeight ?? selectedNativeSize?.height;
  // A source dimension only helps as a placeholder while both fields are empty.
  // Once one side is typed the server derives the other, so the old source
  // number would mislead.
  const showSourcePlaceholders = width === "" && height === "";
  // Reuse the crop canvas's existing original-dimensions label in every locale.
  const originalSize =
    tab === "custom" && sourceWidth !== undefined && sourceHeight !== undefined
      ? format(t.toolSettings["crop-canvas"].originalSize, {
          width: sourceWidth,
          height: sourceHeight,
        })
      : null;
  const dimensionDescriptions =
    [
      originalSize && originalSizeId,
      dimensionsOverLimit && "resize-dimension-error",
      dpiInvalid && "resize-dpi-error",
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  const dimensionInputs = (
    <div>
      {originalSize && (
        <p id={originalSizeId} className="mb-1 text-xs text-muted-foreground">
          {entries.length > 1 && currentEntry && (
            <>
              <bdi className="break-all">{currentEntry.file.name}</bdi>
              {": "}
            </>
          )}
          {originalSize}
        </p>
      )}
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <label htmlFor="resize-width" className="text-xs text-muted-foreground">
            {physical
              ? format(t.toolSettings.resize.widthUnit, { unit })
              : t.toolSettings.resize.widthPx}
          </label>
          <input
            id="resize-width"
            type="number"
            value={width}
            onChange={(e) => handleWidthChange(e.target.value)}
            placeholder={
              tab === "custom" && !physical && showSourcePlaceholders && sourceWidth !== undefined
                ? String(sourceWidth)
                : t.toolSettings.resize.auto
            }
            disabled={squareMode && contentAware}
            min={physical ? 0.01 : 1}
            max={physical ? undefined : MAX_RESIZE_OUTPUT_DIMENSION}
            step={physical ? "any" : 1}
            aria-invalid={widthOverLimit || undefined}
            aria-describedby={dimensionDescriptions}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground disabled:opacity-50"
          />
        </div>
        <div className="flex-1">
          <label htmlFor="resize-height" className="text-xs text-muted-foreground">
            {physical
              ? format(t.toolSettings.resize.heightUnit, { unit })
              : t.toolSettings.resize.heightPx}
          </label>
          <input
            id="resize-height"
            type="number"
            value={height}
            onChange={(e) => handleHeightChange(e.target.value)}
            placeholder={
              tab === "custom" && !physical && showSourcePlaceholders && sourceHeight !== undefined
                ? String(sourceHeight)
                : t.toolSettings.resize.auto
            }
            disabled={squareMode && contentAware}
            min={physical ? 0.01 : 1}
            max={physical ? undefined : MAX_RESIZE_OUTPUT_DIMENSION}
            step={physical ? "any" : 1}
            aria-invalid={heightOverLimit || undefined}
            aria-describedby={dimensionDescriptions}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground disabled:opacity-50"
          />
        </div>
      </div>
      {dimensionError}
    </div>
  );

  // HintIcon is a button now, so it sits beside the label, not inside it
  // (labels must not contain other interactive elements).
  const enlargementCheckbox = (
    <div className="flex items-center gap-1.5">
      <label className="flex items-center gap-1.5 text-xs text-foreground">
        <input
          type="checkbox"
          checked={withoutEnlargement}
          onChange={(e) => setWithoutEnlargement(e.target.checked)}
          className="rounded"
        />
        <span>{t.toolSettings.resize.limitToOriginalSize}</span>
      </label>
      <HintIcon text={t.toolSettings.resize.limitToOriginalSizeHint} />
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Tab selector */}
      <div>
        <div className="flex gap-1">
          <button type="button" onClick={() => setTab("custom")} className={tabClass("custom")}>
            {t.toolSettings.resize.customSize}
          </button>
          <button type="button" onClick={() => setTab("scale")} className={tabClass("scale")}>
            {t.toolSettings.resize.scale}
          </button>
          <button type="button" onClick={() => setTab("presets")} className={tabClass("presets")}>
            {t.toolSettings.resize.presets}
          </button>
          <button
            type="button"
            onClick={() => setTab("content-aware")}
            className={tabClass("content-aware")}
          >
            {t.toolSettings.resize.contentAware}
          </button>
        </div>
      </div>

      {/* Presets tab */}
      {tab === "presets" && (
        <div className="space-y-3 max-h-[50dvh] overflow-y-auto pe-1">
          {presetFit === "cover" && (
            <p className="text-xs text-muted-foreground">{t.toolSettings.resize.presetsCropNote}</p>
          )}
          {dimensionError}

          {/* Government exam and portal photo/signature specs (#1073) */}
          <div>
            <p className="text-xs font-medium text-muted-foreground mb-1.5">
              {t.toolSettings.examPresets.title}
            </p>
            <p className="text-[10px] text-muted-foreground mb-1.5">
              {t.toolSettings.examPresets.note}
            </p>
            <div className="space-y-1">
              {EXAM_PRESETS.map((preset) => {
                const pixels = examPresetPixels(preset);
                const name = `${preset.authority} · ${examKindLabel(preset)}`;
                const body = (
                  <>
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate">{name}</span>
                      <span className="text-xs tabular-nums whitespace-nowrap">
                        {pixels
                          ? `${pixels.width} x ${pixels.height}`
                          : t.toolSettings.examPresets.noPixels}
                      </span>
                    </span>
                    <span className="block text-[10px] text-muted-foreground tabular-nums">
                      {examKbLabel(preset)}
                    </span>
                  </>
                );
                // A row is selectable whether or not it publishes a pixel box:
                // selecting a KB-only row shows its ceiling and source, which
                // is the whole spec, and leaves the width and height alone.
                const isSelected = selectedPreset === `exam:${preset.id}`;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`exam-preset-${preset.id}`}
                    aria-pressed={isSelected}
                    onClick={() => handleExamPreset(preset, pixels)}
                    className={`w-full text-start px-2.5 py-1.5 rounded border text-sm transition-colors ${
                      isSelected
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
                    }`}
                  >
                    {body}
                  </button>
                );
              })}
            </div>
            {selectedExamPreset && (
              <p
                data-testid="exam-preset-source"
                className="mt-1.5 text-[10px] text-muted-foreground"
              >
                {t.toolSettings.examPresets.source}{" "}
                <a
                  href={selectedExamPreset.source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline hover:text-foreground"
                >
                  {selectedExamPreset.source.label}
                </a>{" "}
                ·{" "}
                {format(t.toolSettings.examPresets.checked, {
                  date: selectedExamPreset.source.lastChecked,
                })}
              </p>
            )}
          </div>

          {platforms.map((platform) => (
            <div key={platform}>
              <p className="text-xs font-medium text-muted-foreground mb-1.5">{platform}</p>
              <div className="space-y-1">
                {SOCIAL_MEDIA_PRESETS.filter((p) => p.platform === platform).map((preset) => {
                  const isSelected = selectedPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handlePreset(preset)}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded border text-sm transition-colors ${
                        isSelected
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
                      }`}
                    >
                      <span>{socialPresetLabel(t, preset)}</span>
                      <span className="text-xs tabular-nums">
                        {preset.width} x {preset.height}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div>
            <p className="text-xs text-muted-foreground">{t.toolSettings.resize.fitMode}</p>
            <div className="flex gap-1 mt-1">
              {(["cover", "contain"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPresetFit(mode)}
                  aria-pressed={presetFit === mode}
                  className={`flex-1 text-xs py-1.5 rounded ${
                    presetFit === mode
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {mode === "cover"
                    ? t.toolSettings.resize.cropToFit
                    : t.toolSettings.resize.fitInside}
                </button>
              ))}
            </div>
          </div>

          {presetFit === "contain" && (
            <div>
              <label htmlFor="resize-preset-background" className="text-xs text-muted-foreground">
                {t.toolSettings["image-pad"].color}
              </label>
              <input
                id="resize-preset-background"
                type="color"
                value={presetBackground}
                onChange={(e) => setPresetBackground(e.target.value)}
                className="mt-0.5 h-8 w-16 rounded border border-border bg-background"
              />
            </div>
          )}

          {enlargementCheckbox}
        </div>
      )}

      {/* Custom Size tab */}
      {tab === "custom" && (
        <div className="space-y-3">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label htmlFor="resize-unit" className="text-xs text-muted-foreground">
                {t.toolSettings.resize.unit}
              </label>
              <select
                id="resize-unit"
                value={unit}
                onChange={(e) => setUnit(e.target.value as ResizeUnit)}
                className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
              >
                {RESIZE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            {unit !== "px" && (
              <div className="flex-1">
                <label htmlFor="resize-dpi" className="text-xs text-muted-foreground">
                  {t.toolSettings.resize.dpi}
                </label>
                <input
                  id="resize-dpi"
                  type="number"
                  value={dpi}
                  onChange={(e) => setDpi(e.target.value)}
                  min={1}
                  max={MAX_IMAGE_DPI}
                  step={1}
                  aria-invalid={dpiInvalid || undefined}
                  aria-describedby={dpiInvalid ? "resize-dpi-error" : undefined}
                  className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
                />
              </div>
            )}
          </div>
          {dpiInvalid && (
            <p id="resize-dpi-error" className="text-xs text-destructive-ink">
              {format(t.toolSettings.resize.maxDpiExceeded, { max: MAX_IMAGE_DPI })}
            </p>
          )}

          {dimensionInputs}
          {physicalHint && <p className="text-xs text-muted-foreground">{physicalHint}</p>}

          {/* Aspect ratio */}
          <div>
            <p className="text-xs text-muted-foreground">{t.toolSettings.resize.aspectRatio}</p>
            <div className="flex flex-wrap gap-1 mt-1">
              {ratioChips.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => handleRatioSelect(chip.id)}
                  aria-pressed={ratioId === chip.id}
                  className={`px-2.5 py-1 rounded text-xs ${
                    ratioId === chip.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* Fit mode */}
          <div>
            <p className="text-xs text-muted-foreground">{t.toolSettings.resize.fitMode}</p>
            <div className="flex gap-1 mt-1">
              {FIT_MODES.map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFit(f)}
                  aria-pressed={fit === f}
                  className={`flex-1 text-xs py-1.5 rounded ${fit === f ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}
                >
                  {f === "cover"
                    ? t.toolSettings.resize.cropToFit
                    : f === "contain"
                      ? t.toolSettings.resize.fitInside
                      : t.toolSettings.resize.stretch}
                </button>
              ))}
            </div>
          </div>

          {enlargementCheckbox}
        </div>
      )}

      {/* Scale tab */}
      {tab === "scale" && (
        <div className="space-y-3">
          <div>
            <label htmlFor="resize-scale" className="text-xs text-muted-foreground">
              {t.toolSettings.resize.scalePercent}
            </label>
            <input
              id="resize-scale"
              type="number"
              value={percentage}
              onChange={(e) => setPercentage(e.target.value)}
              min={1}
              max={MAX_RESIZE_PERCENTAGE}
              aria-invalid={percentageOverLimit || undefined}
              aria-describedby={percentageOverLimit ? "resize-percentage-error" : undefined}
              className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
            />
            {percentageOverLimit && (
              <p id="resize-percentage-error" className="mt-1 text-xs text-destructive-ink">
                {format(t.toolSettings.resize.maxPercentageExceeded, {
                  max: MAX_RESIZE_PERCENTAGE,
                })}
              </p>
            )}
          </div>
          <div className="flex gap-1">
            {[25, 50, 75].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => setPercentage(String(pct))}
                className={`flex-1 text-xs py-1.5 rounded ${
                  percentage === String(pct)
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground"
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Content-aware tab */}
      {contentAware && (
        <div className="space-y-3">
          {dimensionInputs}

          {/* Square mode */}
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={squareMode}
              onChange={(e) => setSquareMode(e.target.checked)}
              className="rounded"
            />
            {t.toolSettings.resize.resizeToSquare}
          </label>

          {/* Face protection */}
          <label className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={protectFaces}
              onChange={(e) => setProtectFaces(e.target.checked)}
              className="rounded"
            />
            {t.toolSettings.resize.protectFaces}
          </label>

          {/* Blur radius */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="blur-radius" className="text-xs text-muted-foreground">
                {t.toolSettings.resize.smoothing}
              </label>
              <span className="text-xs tabular-nums text-muted-foreground">{blurRadius}</span>
            </div>
            <input
              id="blur-radius"
              type="range"
              min={0}
              max={20}
              value={blurRadius}
              onChange={(e) => setBlurRadius(Number(e.target.value))}
              className="w-full mt-1 h-1.5 rounded-full appearance-none bg-muted accent-primary"
            />
          </div>

          {/* Sobel threshold */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="sobel-threshold" className="text-xs text-muted-foreground">
                {t.toolSettings.resize.edgeSensitivity}
              </label>
              <span className="text-xs tabular-nums text-muted-foreground">{sobelThreshold}</span>
            </div>
            <input
              id="sobel-threshold"
              type="range"
              min={1}
              max={20}
              value={sobelThreshold}
              onChange={(e) => setSobelThreshold(Number(e.target.value))}
              className="w-full mt-1 h-1.5 rounded-full appearance-none bg-muted accent-primary"
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function ResizeSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const standardResize = useToolProcessor("resize");
  const contentAwareResize = useToolProcessor("content-aware-resize");

  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [isContentAware, setIsContentAware] = useState(false);

  const handleSettingsChange = useCallback((newSettings: Record<string, unknown>) => {
    setSettings(newSettings);
    setIsContentAware(!!newSettings.contentAware);
  }, []);
  const { applyKey } = useToolPresetBridge("resize", settings, handleSettingsChange);

  const active = isContentAware ? contentAwareResize : standardResize;
  const { processFiles, processAllFiles, processing, error, downloadUrl, progress } = active;

  const handleProcess = () => {
    if (files.length > 1) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const hasFile = files.length > 0;
  const tab = settings.percentage !== undefined ? "scale" : "other";
  const hasPreset = typeof settings.preset === "string" && settings.preset.length > 0;
  const settingsUnit: ResizeUnit =
    settings.unit === "cm" || settings.unit === "mm" || settings.unit === "in"
      ? settings.unit
      : "px";
  const settingsDpi = typeof settings.dpi === "number" ? settings.dpi : 300;
  const toSettingsPixels = (value: number) =>
    settingsUnit === "px" ? value : physicalToPixels(value, settingsUnit, settingsDpi);
  const dimensionInvalid = [settings.width, settings.height].some(
    (value) => typeof value === "number" && !isDimensionWithinLimit(toSettingsPixels(value)),
  );
  const dpiInvalid =
    settingsUnit !== "px" &&
    (typeof settings.dpi !== "number" ||
      !Number.isInteger(settings.dpi) ||
      settings.dpi < 1 ||
      settings.dpi > MAX_IMAGE_DPI);
  const areaInvalid =
    isContentAware &&
    typeof settings.width === "number" &&
    typeof settings.height === "number" &&
    isDimensionWithinLimit(settings.width) &&
    isDimensionWithinLimit(settings.height) &&
    !isContentAwareAreaWithinLimit(settings.width, settings.height);
  const percentageInvalid =
    !isContentAware &&
    tab === "scale" &&
    typeof settings.percentage === "number" &&
    !isResizePercentageWithinLimit(settings.percentage);
  const canProcess =
    hasFile &&
    !processing &&
    !dpiInvalid &&
    !dimensionInvalid &&
    !areaInvalid &&
    !percentageInvalid &&
    (isContentAware
      ? Boolean(settings.width) || Boolean(settings.height) || Boolean(settings.square)
      : tab === "scale"
        ? Number(settings.percentage) > 0
        : Boolean(settings.width) || Boolean(settings.height) || hasPreset);

  // Only name a reason when a file is loaded; before that the dropzone is the
  // obvious next step and a second instruction is noise.
  const disabledReason = !hasFile
    ? undefined
    : dpiInvalid
      ? format(t.toolSettings.resize.maxDpiExceeded, { max: MAX_IMAGE_DPI })
      : dimensionInvalid
        ? t.toolSubmit.invalidDimensions
        : areaInvalid
          ? t.toolSubmit.areaTooLarge
          : percentageInvalid
            ? typeof settings.percentage === "number" && settings.percentage > MAX_RESIZE_PERCENTAGE
              ? t.toolSubmit.percentageTooLarge
              : t.toolSubmit.enterPercentage
            : isContentAware && !settings.square && !settings.width && !settings.height
              ? t.toolSubmit.enterContentAwareSize
              : tab !== "scale" &&
                  !isContentAware &&
                  !settings.width &&
                  !settings.height &&
                  !hasPreset
                ? t.toolSubmit.enterWidthOrHeight
                : undefined;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (canProcess) handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <ResizeControls key={applyKey} settings={settings} onChange={handleSettingsChange} />

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Process button */}
      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings.resize.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <ToolSubmitButton
          disabled={!canProcess}
          disabledReason={disabledReason}
          processing={processing}
          testId="resize-submit"
        >
          {files.length > 1
            ? format(t.toolSettings.resize.submitBatch, { count: files.length })
            : t.toolSettings.resize.submit}
        </ToolSubmitButton>
      )}

      {/* Download */}
      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="resize-download" />}
    </form>
  );
}
