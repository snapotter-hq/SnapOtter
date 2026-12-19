import { Download, Loader2 } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { format, plural } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";
import {
  applyPdfToImagePresetSettings,
  isPdfFile,
  pdfToImagePresetSettings,
  usePdfToImageStore,
} from "@/stores/pdf-to-image-store";
import { claimToolResult, pdfToImageResultKey } from "@/stores/tool-result-claims";

const FORMAT_OPTIONS = [
  { value: "png", label: "PNG" },
  { value: "jpg", label: "JPEG" },
  { value: "webp", label: "WebP" },
  { value: "avif", label: "AVIF" },
  { value: "tiff", label: "TIFF" },
  { value: "gif", label: "GIF" },
  { value: "heic", label: "HEIC" },
  { value: "heif", label: "HEIF" },
  { value: "jxl", label: "JXL" },
];

const DPI_PRESETS = [
  { value: 72, label: "72" },
  { value: 150, label: "150" },
  { value: 300, label: "300" },
  { value: 600, label: "600" },
];

const DPI_LABEL_KEYS: Record<number, "dpiScreen" | "dpiStandard" | "dpiPrint" | "dpiHighQuality"> =
  {
    72: "dpiScreen",
    150: "dpiStandard",
    300: "dpiPrint",
    600: "dpiHighQuality",
  };

const COLOR_MODE_OPTIONS = [
  { value: "color", labelKey: "colorModeColor" },
  { value: "grayscale", labelKey: "colorModeGrayscale" },
  { value: "bw", labelKey: "colorModeBw" },
] as const;

const LOSSY_FORMATS = ["jpg", "webp", "avif", "heic", "heif", "jxl"];

export function PdfToImageSettings() {
  const { t, locale } = useTranslation();
  const store = usePdfToImageStore();
  const file = useFileStore((s) => s.entries[s.selectedIndex]?.file);
  const presetSettings = useMemo(
    () =>
      pdfToImagePresetSettings({
        format: store.format,
        dpi: store.dpi,
        customDpi: store.customDpi,
        quality: store.quality,
        colorMode: store.colorMode,
      }),
    [store.format, store.dpi, store.customDpi, store.quality, store.colorMode],
  );
  useToolPresetBridge("pdf-to-image", presetSettings, applyPdfToImagePresetSettings);

  useEffect(() => {
    const state = useFileStore.getState();
    const activeFile = state.entries[state.selectedIndex]?.file;
    if (!file || activeFile !== file) return;
    if (!isPdfFile(file)) {
      if (store.file !== null) store.setFile(null);
      return;
    }
    if (file !== store.file) {
      store.setFile(file);
      store.loadPreview(file, t);
    }
  }, [file, store, t]);

  const isLossy = LOSSY_FORMATS.includes(store.format);
  const selectedCount = store.selectedPages.size;

  return (
    <div className="space-y-4">
      {/* PDF info */}
      {store.file && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-muted">
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{store.file.name}</p>
            <p className="text-xs text-muted-foreground">
              {store.loadingPreview ? (
                <span className="flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t.toolSettings["pdf-to-image"].readingPdf}
                </span>
              ) : store.pageCount !== null ? (
                format(plural(store.pageCount, t.toolSettings["pdf-to-image"].pageCount, locale), {
                  count: store.pageCount,
                })
              ) : null}
            </p>
          </div>
        </div>
      )}

      {/* Output Format - grid buttons */}
      <div>
        <p className="text-xs text-muted-foreground mb-1.5">
          {t.toolSettings["pdf-to-image"].outputFormat}
        </p>
        <div className="grid grid-cols-4 gap-1">
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => store.setFormat(opt.value)}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                store.format === opt.value
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Quality slider (lossy formats only) */}
      {isLossy && (
        <div>
          <div className="flex justify-between items-center">
            <p className="text-xs text-muted-foreground">
              {t.toolSettings["pdf-to-image"].quality}
            </p>
            <span className="text-xs font-mono text-foreground">{store.quality}</span>
          </div>
          <input
            type="range"
            min={1}
            max={100}
            value={store.quality}
            onChange={(e) => store.setQuality(Number(e.target.value))}
            className="w-full mt-1"
          />
        </div>
      )}

      {/* DPI presets + custom */}
      <div>
        <p className="text-xs text-muted-foreground mb-1.5">
          {t.toolSettings["pdf-to-image"].resolutionDpi}
        </p>
        <div className="grid grid-cols-5 gap-1">
          {DPI_PRESETS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                store.setDpi(opt.value);
                store.setCustomDpi(false);
              }}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                store.dpi === opt.value && !store.customDpi
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              {opt.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => store.setCustomDpi(true)}
            className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
              store.customDpi
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-muted/80"
            }`}
          >
            {t.toolSettings["pdf-to-image"].custom}
          </button>
        </div>
        {store.customDpi ? (
          <input
            type="number"
            min={36}
            max={1200}
            value={store.dpi}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (v >= 36 && v <= 1200) store.setDpi(v);
            }}
            className="w-full mt-1.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          />
        ) : (
          <p className="text-xs text-muted-foreground mt-1">
            {store.dpi in DPI_LABEL_KEYS
              ? t.toolSettings["pdf-to-image"][DPI_LABEL_KEYS[store.dpi]]
              : ""}
          </p>
        )}
      </div>

      {/* Color Mode */}
      <div>
        <p className="text-xs text-muted-foreground mb-1.5">
          {t.toolSettings["pdf-to-image"].colorMode}
        </p>
        <div className="grid grid-cols-3 gap-1">
          {COLOR_MODE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => store.setColorMode(opt.value)}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                store.colorMode === opt.value
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}
            >
              {t.toolSettings["pdf-to-image"][opt.labelKey]}
            </button>
          ))}
        </div>
      </div>

      {/* Page range input */}
      <div>
        <label htmlFor="pdf-pages" className="text-xs text-muted-foreground">
          {t.toolSettings["pdf-to-image"].pages}
        </label>
        <input
          id="pdf-pages"
          type="text"
          value={store.pages}
          onChange={(e) => store.setPages(e.target.value)}
          placeholder={t.toolSettings["pdf-to-image"].allPages}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground placeholder:text-muted-foreground"
        />
        {store.pageCount !== null && (
          <p className="text-xs text-muted-foreground mt-1">
            {format(t.toolSettings["pdf-to-image"].pagesHint, { count: store.pageCount })}
          </p>
        )}
      </div>

      {/* Error */}
      {store.error && <p className="text-xs text-destructive-ink">{store.error}</p>}

      {/* Convert button */}
      <button
        type="button"
        data-testid="pdf-to-image-submit"
        onClick={() => store.convert(t)}
        disabled={!store.file || !store.pageCount || store.processing || selectedCount === 0}
        className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
      >
        {store.processing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {store.processing
          ? t.toolSettings["pdf-to-image"].converting
          : format(plural(selectedCount, t.toolSettings["pdf-to-image"].submit, locale), {
              count: selectedCount,
            })}
      </button>

      {/* Download ZIP */}
      {store.zipUrl && (
        <a
          href={store.zipUrl}
          download="pdf-pages.zip"
          data-testid="pdf-to-image-download"
          onClick={() =>
            claimToolResult("pdf-to-image", pdfToImageResultKey(store.results, store.zipUrl))
          }
          className="w-full py-2.5 rounded-lg border border-primary text-primary-ink font-medium flex items-center justify-center gap-2 hover:bg-primary/5"
        >
          <Download className="h-4 w-4" />
          {t.toolSettings["pdf-to-image"].downloadAllZip}
          {store.zipSize != null && (
            <span className="text-xs opacity-70">
              {store.zipSize < 1024 * 1024
                ? `${(store.zipSize / 1024).toFixed(0)} KB`
                : `${(store.zipSize / (1024 * 1024)).toFixed(1)} MB`}
            </span>
          )}
        </a>
      )}
    </div>
  );
}
