import { ExternalLink, Loader2, MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CollapsibleSection } from "@/components/common/collapsible-section";
import { MetadataGrid } from "@/components/common/metadata-grid";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { failedAnswerMessage, formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format, plural } from "@/lib/format";
import { countDisplayableMetadata } from "@/lib/metadata-utils";
import { useFileStore } from "@/stores/file-store";

interface MetadataResult {
  filename: string;
  fileSize: number;
  exif?: Record<string, unknown> | null;
  exifError?: string | null;
  gps?: Record<string, unknown> | null;
  icc?: Record<string, string> | null;
  xmp?: Record<string, string> | null;
}

function isOptionalRecord(value: unknown): value is Record<string, unknown> | null | undefined {
  return (
    value === undefined || value === null || (typeof value === "object" && !Array.isArray(value))
  );
}

function isOptionalFiniteNumber(value: unknown): value is number | null | undefined {
  return (
    value === undefined || value === null || (typeof value === "number" && Number.isFinite(value))
  );
}

function isMetadataResult(value: unknown): value is MetadataResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.filename === "string" &&
    data.filename.length > 0 &&
    typeof data.fileSize === "number" &&
    Number.isFinite(data.fileSize) &&
    data.fileSize >= 0 &&
    isOptionalRecord(data.exif) &&
    (data.exifError === undefined ||
      data.exifError === null ||
      typeof data.exifError === "string") &&
    isOptionalRecord(data.gps) &&
    (!data.gps ||
      (isOptionalFiniteNumber(data.gps._latitude) &&
        isOptionalFiniteNumber(data.gps._longitude))) &&
    isOptionalRecord(data.icc) &&
    isOptionalRecord(data.xmp)
  );
}

interface StripMetadataControlsProps {
  settings?: Record<string, unknown>;
  onChange?: (settings: Record<string, unknown>) => void;
  /** Passed from parent to preserve field-count badges in checkbox labels */
  metadata?: MetadataResult | null;
  hasExif?: boolean;
  hasGps?: boolean;
}

export function StripMetadataControls({
  settings: initialSettings,
  onChange,
  metadata,
  hasExif,
  hasGps,
}: StripMetadataControlsProps) {
  const { t } = useTranslation();
  const [stripAll, setStripAll] = useState(true);
  const [stripExif, setStripExif] = useState(false);
  const [stripGps, setStripGps] = useState(false);
  const [stripIcc, setStripIcc] = useState(false);
  const [stripXmp, setStripXmp] = useState(false);

  const initializedRef = useRef(false);
  useEffect(() => {
    if (!initialSettings || initializedRef.current) return;
    initializedRef.current = true;
    if (initialSettings.stripAll != null) setStripAll(Boolean(initialSettings.stripAll));
    if (initialSettings.stripExif != null) setStripExif(Boolean(initialSettings.stripExif));
    if (initialSettings.stripGps != null) setStripGps(Boolean(initialSettings.stripGps));
    if (initialSettings.stripIcc != null) setStripIcc(Boolean(initialSettings.stripIcc));
    if (initialSettings.stripXmp != null) setStripXmp(Boolean(initialSettings.stripXmp));
  }, [initialSettings]);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Report settings on change
  useEffect(() => {
    onChangeRef.current?.({ stripAll, stripExif, stripGps, stripIcc, stripXmp });
  }, [stripAll, stripExif, stripGps, stripIcc, stripXmp]);

  const handleStripAllChange = (checked: boolean) => {
    setStripAll(checked);
    if (checked) {
      setStripExif(false);
      setStripGps(false);
      setStripIcc(false);
      setStripXmp(false);
    }
  };

  return (
    <>
      {/* Remove All */}
      <label className="flex items-center gap-2 text-sm text-foreground font-medium">
        <input
          type="checkbox"
          checked={stripAll}
          onChange={(e) => handleStripAllChange(e.target.checked)}
          className="rounded"
        />
        {t.toolSettings["strip-metadata"].removeAllMetadata}
      </label>

      <div className="border-t border-border" />

      {/* Individual options */}
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {t.toolSettings["strip-metadata"].selectSpecific}
        </p>

        <label
          className={`flex items-center gap-2 text-sm ${stripAll ? "text-muted-foreground" : "text-foreground"}`}
        >
          <input
            type="checkbox"
            checked={stripExif}
            onChange={(e) => setStripExif(e.target.checked)}
            disabled={stripAll}
            className="rounded"
          />
          {t.toolSettings["strip-metadata"].stripExif}
          {hasExif && !stripAll && (
            <span className="ms-auto text-[10px] text-muted-foreground">
              {format(t.toolSettings["strip-metadata"].fieldsCount, {
                count: countDisplayableMetadata(metadata?.exif),
              })}
            </span>
          )}
        </label>

        <label
          className={`flex items-center gap-2 text-sm ${stripAll ? "text-muted-foreground" : "text-foreground"}`}
        >
          <input
            type="checkbox"
            checked={stripGps}
            onChange={(e) => setStripGps(e.target.checked)}
            disabled={stripAll}
            className="rounded"
          />
          {t.toolSettings["strip-metadata"].stripGps}
          {hasGps && !stripAll && (
            <span className="ms-auto text-[10px] text-amber-700 dark:text-amber-400">
              {t.toolSettings["strip-metadata"].locationFound}
            </span>
          )}
        </label>

        <label
          className={`flex items-center gap-2 text-sm ${stripAll ? "text-muted-foreground" : "text-foreground"}`}
        >
          <input
            type="checkbox"
            checked={stripIcc}
            onChange={(e) => setStripIcc(e.target.checked)}
            disabled={stripAll}
            className="rounded"
          />
          {t.toolSettings["strip-metadata"].stripIcc}
        </label>

        <label
          className={`flex items-center gap-2 text-sm ${stripAll ? "text-muted-foreground" : "text-foreground"}`}
        >
          <input
            type="checkbox"
            checked={stripXmp}
            onChange={(e) => setStripXmp(e.target.checked)}
            disabled={stripAll}
            className="rounded"
          />
          {t.toolSettings["strip-metadata"].stripXmp}
        </label>
      </div>
    </>
  );
}

export function StripMetadataSettings() {
  const { t, locale } = useTranslation();
  const { entries, selectedIndex, files } = useFileStore();
  const {
    processFiles,
    processAllFiles,
    processing,
    error,
    downloadUrl,
    originalSize,
    processedSize,
    progress,
  } = useToolProcessor("strip-metadata");

  const [stripSettings, setStripSettings] = useState<Record<string, unknown>>({
    stripAll: true,
    stripExif: false,
    stripGps: false,
    stripIcc: false,
    stripXmp: false,
  });
  const { applyKey } = useToolPresetBridge("strip-metadata", stripSettings, setStripSettings);

  // Per-file metadata cache
  const metadataCacheRef = useRef<Map<string, MetadataResult>>(new Map());
  const [metadata, setMetadata] = useState<MetadataResult | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const currentFile = entries[selectedIndex]?.file ?? null;
  const fileKey = currentFile
    ? `${currentFile.name}-${currentFile.size}-${currentFile.lastModified}`
    : null;

  // Auto-fetch metadata for the selected file (with per-file caching)
  // biome-ignore lint/correctness/useExhaustiveDependencies: t only supplies error fallbacks; a locale switch must not refetch
  useEffect(() => {
    if (!currentFile || !fileKey) {
      setInspecting(false);
      setMetadata(null);
      setInspectError(null);
      return;
    }

    // Check cache first
    const cached = metadataCacheRef.current.get(fileKey);
    if (cached) {
      setInspecting(false);
      setInspectError(null);
      setMetadata(cached);
      return;
    }

    const controller = new AbortController();
    (async () => {
      setInspecting(true);
      setInspectError(null);
      setMetadata(null);
      try {
        const formData = new FormData();
        formData.append("file", currentFile);
        const res = await fetch(appUrl("/api/v1/tools/image/strip-metadata/inspect"), {
          method: "POST",
          headers: formatHeaders(),
          body: formData,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (controller.signal.aborted) return;
          throw new Error(
            failedAnswerMessage(
              t,
              body,
              res.status,
              format(t.errors.failedWithStatus, { status: res.status }),
            ),
          );
        }
        const data = await res.json().catch((err: unknown) => {
          if (err instanceof SyntaxError) return null;
          throw err;
        });
        if (controller.signal.aborted) return;
        if (!isMetadataResult(data)) {
          throw new Error(t.errors.invalidServerResponse);
        }
        metadataCacheRef.current.set(fileKey, data);
        setMetadata(data);
      } catch (err) {
        if (controller.signal.aborted || (err as Error)?.name === "AbortError") return;
        setInspectError(
          err instanceof Error && err.message.trim()
            ? err.message
            : t.toolSettings["strip-metadata"].inspectFailed,
        );
      } finally {
        if (!controller.signal.aborted) {
          setInspecting(false);
        }
      }
    })();

    return () => controller.abort();
  }, [currentFile, fileKey]);

  const handleProcess = () => {
    if (files.length > 1) {
      processAllFiles(files, stripSettings);
    } else {
      processFiles(files, stripSettings);
    }
  };

  const hasFile = files.length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasFile && !processing) handleProcess();
  };

  const exifCount = countDisplayableMetadata(metadata?.exif);
  const gpsCount = countDisplayableMetadata(metadata?.gps);
  const iccCount = countDisplayableMetadata(metadata?.icc);
  const xmpCount = countDisplayableMetadata(metadata?.xmp);

  // GPS coordinates for display
  const gpsLat = metadata?.gps?._latitude as number | null | undefined;
  const gpsLon = metadata?.gps?._longitude as number | null | undefined;
  const hasGpsCoords = gpsLat != null && gpsLon != null;

  const hasExif = exifCount > 0;
  const hasGps = gpsCount > 0 || hasGpsCoords;
  const hasIcc = iccCount > 0;
  const hasXmp = xmpCount > 0;
  const exifError = metadata?.exifError?.trim() || null;
  const hasAnyMetadata = hasExif || hasGps || hasIcc || hasXmp;
  const sectionCount = [hasExif, hasGps, hasIcc, hasXmp].filter(Boolean).length;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Metadata Display */}
      {hasFile && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            {t.toolSettings["strip-metadata"].currentMetadata}
          </p>

          {inspecting && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t.toolSettings["strip-metadata"].readingMetadata}
            </div>
          )}

          {inspectError && <p className="text-[10px] text-destructive-ink">{inspectError}</p>}

          {metadata && !hasAnyMetadata && !exifError && !inspecting && (
            <p className="text-xs text-muted-foreground italic py-1">
              {t.toolSettings["strip-metadata"].noMetadataFound}
            </p>
          )}

          {metadata && (hasAnyMetadata || exifError) && (
            <div className="space-y-1.5">
              {/* GPS warning banner. Coordinates render as plain text: no map
                  tiles are fetched, so the photo's location never leaves the
                  browser unless the user clicks the external link below. */}
              {hasGps && gpsLat != null && gpsLon != null && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-amber-500/10 border border-amber-500/20">
                    <MapPin className="h-3 w-3 text-amber-700 dark:text-amber-400 shrink-0" />
                    <span className="text-[10px] text-amber-700 dark:text-amber-400 font-medium">
                      {format(t.toolSettings["strip-metadata"].locationCoords, {
                        lat: gpsLat.toFixed(6),
                        lon: gpsLon.toFixed(6),
                      })}
                    </span>
                  </div>
                  <a
                    href={`https://www.openstreetmap.org/?mlat=${gpsLat}&mlon=${gpsLon}#map=15/${gpsLat}/${gpsLon}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] text-primary-ink hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" />
                    {t.toolSettings["strip-metadata"].viewOnMap}
                  </a>
                  <p className="text-[10px] text-amber-700 dark:text-amber-400">
                    {t.toolSettings["strip-metadata"].locationWarning}
                  </p>
                </div>
              )}

              {hasExif && metadata.exif && (
                <CollapsibleSection
                  title="EXIF"
                  badge={format(t.toolSettings["strip-metadata"].fieldsCount, { count: exifCount })}
                  defaultOpen
                >
                  <MetadataGrid data={metadata.exif} />
                </CollapsibleSection>
              )}

              {exifError && <p className="text-[11px] text-muted-foreground">EXIF: {exifError}</p>}

              {gpsCount > 0 && metadata.gps && (
                <CollapsibleSection
                  title="GPS"
                  warning
                  badge={format(t.toolSettings["strip-metadata"].fieldsCount, { count: gpsCount })}
                >
                  <MetadataGrid data={metadata.gps} />
                </CollapsibleSection>
              )}

              {hasIcc && metadata.icc && (
                <CollapsibleSection
                  title={t.toolSettings["strip-metadata"].iccProfile}
                  badge={format(t.toolSettings["strip-metadata"].fieldsCount, { count: iccCount })}
                >
                  <MetadataGrid data={metadata.icc} />
                </CollapsibleSection>
              )}

              {hasXmp && metadata.xmp && (
                <CollapsibleSection
                  title="XMP"
                  badge={format(t.toolSettings["strip-metadata"].fieldsCount, { count: xmpCount })}
                >
                  <MetadataGrid data={metadata.xmp} />
                </CollapsibleSection>
              )}

              {hasAnyMetadata && (
                <p className="text-[10px] text-muted-foreground">
                  {format(
                    plural(sectionCount, t.toolSettings["strip-metadata"].metadataSections, locale),
                    { count: sectionCount },
                  )}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {hasFile && (hasAnyMetadata || exifError) && <div className="border-t border-border" />}

      <StripMetadataControls
        key={applyKey}
        settings={stripSettings}
        onChange={setStripSettings}
        metadata={metadata}
        hasExif={hasExif}
        hasGps={hasGps}
      />

      {/* Error */}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Size info */}
      {originalSize != null && processedSize != null && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>
            {format(t.toolSettings["strip-metadata"].originalSize, {
              size: (originalSize / 1024).toFixed(1),
            })}
          </p>
          <p>
            {format(t.toolSettings["strip-metadata"].processedSize, {
              size: (processedSize / 1024).toFixed(1),
            })}
          </p>
          <p>
            {format(t.toolSettings["strip-metadata"].metadataRemoved, {
              size: ((originalSize - processedSize) / 1024).toFixed(1),
            })}
          </p>
        </div>
      )}

      {/* Process */}
      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={t.toolSettings["strip-metadata"].progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          data-testid="strip-metadata-submit"
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {t.toolSettings["strip-metadata"].submit}
        </button>
      )}

      {/* Download */}
      {downloadUrl && <ResultDownloadLink href={downloadUrl} testId="strip-metadata-download" />}
    </form>
  );
}
