import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { ResultDownloadLink, SOLID_CLASS_NAME } from "@/components/common/result-download-link";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

const LANGUAGE_CODES = ["en", "de", "fr", "es", "zh", "ja", "ko", "id", "th", "vi"] as const;

const FORMAT_OPTIONS = [
  { value: "srt", label: "SRT" },
  { value: "vtt", label: "WebVTT" },
] as const;

export function AutoSubtitlesSettings() {
  const { t } = useTranslation();
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, warning, downloadUrl, progress } =
    useToolProcessor("auto-subtitles");

  const [language, setLanguage] = useState("auto");
  const [subtitleFormat, setSubtitleFormat] = useState("srt");

  const presetSettings = useMemo(
    () => ({ language, format: subtitleFormat }),
    [language, subtitleFormat],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.language === "string") setLanguage(next.language);
    if (typeof next.format === "string") setSubtitleFormat(next.format);
  }, []);
  useToolPresetBridge("auto-subtitles", presetSettings, applyPreset);

  const ts = t.toolSettings["auto-subtitles"];
  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleProcess();
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Language */}
      <div>
        <label htmlFor="as-language" className="mb-1.5 block text-sm font-medium">
          {ts.language}
        </label>
        <select
          id="as-language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <option value="auto">{ts.autoDetect}</option>
          {LANGUAGE_CODES.map((code) => (
            <option key={code} value={code}>
              {t.commonUi.languageNames[code]}
            </option>
          ))}
        </select>
      </div>

      {/* Subtitle Format */}
      <div>
        <label htmlFor="as-format" className="mb-1.5 block text-sm font-medium">
          {ts.format}
        </label>
        <select
          id="as-format"
          value={subtitleFormat}
          onChange={(e) => setSubtitleFormat(e.target.value)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          {FORMAT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Progress / Submit */}
      {processing && progress ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={ts.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="submit"
          disabled={!hasFile || processing}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted w-full rounded-md px-4 py-2 text-sm font-medium disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(ts.submitBatch, { count: files.length }) : ts.submit}
        </button>
      )}

      {/* Error */}
      {error && (
        <div className="text-destructive rounded-md bg-red-50 p-3 text-sm dark:bg-red-950">
          {error}
        </div>
      )}

      {/* The server's English warning means no speech was found; show it translated. */}
      {downloadUrl && warning && (
        <p className="text-xs text-amber-700 dark:text-amber-400">{ts.noSpeechDetected}</p>
      )}

      {/* Download */}
      {downloadUrl && (
        <ResultDownloadLink
          href={downloadUrl}
          toolId="auto-subtitles"
          className={SOLID_CLASS_NAME}
        />
      )}
    </form>
  );
}
