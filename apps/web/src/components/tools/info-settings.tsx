import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useSettleOnUnmount } from "@/hooks/use-settle-on-unmount";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

interface ImageInfoData {
  filename: string;
  fileSize: number;
  width: number;
  height: number;
  format: string;
  channels: number;
  hasAlpha: boolean;
  colorSpace: string;
  density: number | null;
  isProgressive: boolean;
  orientation: number | null;
  hasProfile: boolean;
  hasExif: boolean;
  hasIcc: boolean;
  hasXmp: boolean;
  bitDepth: string | null;
  pages: number;
  histogram: Array<{
    channel: string;
    min: number;
    max: number;
    mean: number;
    stdev: number;
  }>;
}

function isHistogramEntry(value: unknown): value is ImageInfoData["histogram"][number] {
  if (!value || typeof value !== "object") return false;
  const ch = value as Record<string, unknown>;
  return (
    typeof ch.channel === "string" &&
    ch.channel.length > 0 &&
    typeof ch.min === "number" &&
    Number.isFinite(ch.min) &&
    typeof ch.max === "number" &&
    Number.isFinite(ch.max) &&
    typeof ch.mean === "number" &&
    Number.isFinite(ch.mean)
  );
}

function isImageInfoData(value: unknown): value is ImageInfoData {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.format === "string" &&
    data.format.length > 0 &&
    typeof data.width === "number" &&
    Number.isFinite(data.width) &&
    data.width >= 0 &&
    typeof data.height === "number" &&
    Number.isFinite(data.height) &&
    data.height >= 0 &&
    typeof data.fileSize === "number" &&
    Number.isFinite(data.fileSize) &&
    data.fileSize >= 0 &&
    typeof data.channels === "number" &&
    Number.isFinite(data.channels) &&
    data.channels >= 0 &&
    typeof data.colorSpace === "string" &&
    data.colorSpace.length > 0 &&
    (data.density === undefined ||
      data.density === null ||
      (typeof data.density === "number" && Number.isFinite(data.density))) &&
    typeof data.pages === "number" &&
    Number.isFinite(data.pages) &&
    data.pages >= 0 &&
    Array.isArray(data.histogram) &&
    data.histogram.every(isHistogramEntry)
  );
}

export function InfoSettings() {
  const { t } = useTranslation();
  const { files, processing, error, setProcessing, setError } = useFileStore();
  const selectedIndex = useFileStore((s) => s.selectedIndex);
  const [info, setInfo] = useState<ImageInfoData | null>(null);
  const cacheRef = useRef<Map<string, ImageInfoData>>(new Map());
  const autoFetchRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const fetchInfo = useCallback(
    async (index: number) => {
      const entry = useFileStore.getState().entries[index];
      if (!entry) return;
      const { id: entryId, file } = entry;

      const cached = cacheRef.current.get(entryId);
      if (cached) {
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
          setProcessing(false);
        }
        setError(null);
        setInfo(cached);
        return;
      }

      track(ANALYTICS_EVENTS.TOOL_STARTED, {
        tool_id: "info",
        is_batch: false,
        file_count: 1,
      });

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setProcessing(true);
      setError(null);
      setInfo(null);

      try {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(appUrl("/api/v1/tools/image/info"), {
          method: "POST",
          headers: formatHeaders(),
          body: formData,
          signal: controller.signal,
        });

        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(failedAnswerMessage(t, body, res.status, t.errors.failedWithStatus));
        }

        const data = await res.json().catch((err: unknown) => {
          if (err instanceof SyntaxError) return null;
          throw err;
        });
        const state = useFileStore.getState();
        if (!autoFetchRef.current || !state.entries.some((e) => e.id === entryId)) return;
        if (!isImageInfoData(data)) {
          throw new Error(t.errors.invalidServerResponse);
        }
        cacheRef.current.set(entryId, data);
        if (!controller.signal.aborted && state.entries[state.selectedIndex]?.id === entryId) {
          setInfo(data);
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        const state = useFileStore.getState();
        if (state.entries[state.selectedIndex]?.id === entryId) {
          setError(userErrorMessage(t, err, t.toolSettings.info.failedToRead));
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          if (!controller.signal.aborted) {
            setProcessing(false);
          }
        }
      }
    },
    [setProcessing, setError, t],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: files is the reset trigger
  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setProcessing(false);
    }
    cacheRef.current.clear();
    autoFetchRef.current = false;
    setError(null);
    setInfo(null);
  }, [files]);

  useEffect(() => {
    if (!autoFetchRef.current || files.length === 0) return;
    fetchInfo(selectedIndex);
  }, [selectedIndex, fetchInfo, files.length]);

  // A fetch the unmount aborts is not "superseded by a newer one", so the finally
  // above leaves `processing` set; end the run here (#2304).
  useSettleOnUnmount(
    () => abortRef.current !== null,
    () => abortRef.current?.abort(),
  );

  const handleProcess = () => {
    if (files.length === 0) return;
    autoFetchRef.current = true;
    setInfo(null);
    fetchInfo(selectedIndex);
  };

  const hasFile = files.length > 0;
  const channelColors: Record<string, string> = {
    red: "bg-red-500",
    green: "bg-green-500",
    blue: "bg-blue-500",
    alpha: "bg-gray-500",
  };

  const ts = t.toolSettings.info;

  return (
    <div className="space-y-4">
      <button
        type="button"
        data-testid="info-submit"
        onClick={handleProcess}
        disabled={!hasFile || processing}
        className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {processing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {processing ? ts.reading : ts.readInfo}
      </button>

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {info && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1 text-xs">
            <div className="text-muted-foreground">{ts.dimensions}</div>
            <div className="text-foreground font-mono">
              {info.width} x {info.height}
            </div>
            <div className="text-muted-foreground">{ts.format}</div>
            <div className="text-foreground font-mono">{info.format}</div>
            <div className="text-muted-foreground">{ts.fileSize}</div>
            <div className="text-foreground font-mono">{(info.fileSize / 1024).toFixed(1)} KB</div>
            <div className="text-muted-foreground">{ts.channels}</div>
            <div className="text-foreground font-mono">{info.channels}</div>
            <div className="text-muted-foreground">{ts.colorSpace}</div>
            <div className="text-foreground font-mono">{info.colorSpace}</div>
            <div className="text-muted-foreground">{ts.hasAlpha}</div>
            <div className="text-foreground font-mono">{info.hasAlpha ? ts.yes : ts.no}</div>
            <div className="text-muted-foreground">{ts.density}</div>
            <div className="text-foreground font-mono">
              {info.density != null
                ? format(ts.dpiValue, { dpi: Math.round(info.density) })
                : ts.na}
            </div>
            {info.density != null && info.width > 0 && info.height > 0 && (
              <>
                <div className="text-muted-foreground">{ts.printSize}</div>
                <div className="text-foreground font-mono">
                  {format(ts.printSizeValue, {
                    widthIn: (info.width / info.density).toFixed(1),
                    heightIn: (info.height / info.density).toFixed(1),
                    widthCm: ((info.width / info.density) * 2.54).toFixed(1),
                    heightCm: ((info.height / info.density) * 2.54).toFixed(1),
                  })}
                </div>
              </>
            )}
            <div className="text-muted-foreground">{ts.progressive}</div>
            <div className="text-foreground font-mono">{info.isProgressive ? ts.yes : ts.no}</div>
            <div className="text-muted-foreground">{ts.hasIcc}</div>
            <div className="text-foreground font-mono">{info.hasIcc ? ts.yes : ts.no}</div>
            <div className="text-muted-foreground">{ts.hasExif}</div>
            <div className="text-foreground font-mono">{info.hasExif ? ts.yes : ts.no}</div>
            <div className="text-muted-foreground">{ts.hasXmp}</div>
            <div className="text-foreground font-mono">{info.hasXmp ? ts.yes : ts.no}</div>
            <div className="text-muted-foreground">{ts.pages}</div>
            <div className="text-foreground font-mono">{info.pages}</div>
          </div>

          {/* Histogram */}
          <div>
            <p className="text-xs font-medium text-muted-foreground">{ts.channelStats}</p>
            <div className="mt-1 space-y-1.5">
              {info.histogram.map((ch) => (
                <div key={ch.channel} className="space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <div
                      className={`w-2 h-2 rounded-full ${channelColors[ch.channel] ?? "bg-gray-400"}`}
                    />
                    <span className="text-xs text-foreground capitalize">{ch.channel}</span>
                  </div>
                  <div className="flex gap-2 text-[10px] text-muted-foreground font-mono">
                    <span>{format(ts.minValue, { value: ch.min })}</span>
                    <span>{format(ts.maxValue, { value: ch.max })}</span>
                    <span>{format(ts.meanValue, { value: ch.mean })}</span>
                  </div>
                  <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${channelColors[ch.channel] ?? "bg-gray-400"}`}
                      style={{ width: `${(ch.mean / 255) * 100}%`, opacity: 0.7 }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
