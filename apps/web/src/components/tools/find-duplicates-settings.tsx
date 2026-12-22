import { ANALYTICS_EVENTS } from "@snapotter/shared";
import { Download, FolderArchive, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { track } from "@/lib/analytics";
import {
  failedAnswerMessage,
  formatHeaders,
  serverDetailMessage,
  userErrorMessage,
} from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { quietImport } from "@/lib/chunk-reload";
import { formatFileSize } from "@/lib/download";
import { format, plural } from "@/lib/format";
import { createXhrWatchdog } from "@/lib/xhr-watchdog";
import type {
  DuplicateFileInfo,
  DuplicateGroup,
  DuplicateResult,
  SkippedFile,
} from "@/stores/duplicate-store";
import { useDuplicateStore } from "@/stores/duplicate-store";
import { useFileStore } from "@/stores/file-store";
import { claimToolResult, duplicateResultKey } from "@/stores/tool-result-claims";

type Preset = "exact" | "similar" | "loose";
const PRESET_THRESHOLDS: Record<Preset, number> = { exact: 2, similar: 8, loose: 14 };

function isDuplicateFileInfo(value: unknown): value is DuplicateFileInfo {
  if (!value || typeof value !== "object") return false;
  const f = value as Record<string, unknown>;
  return (
    typeof f.filename === "string" &&
    f.filename.length > 0 &&
    typeof f.similarity === "number" &&
    Number.isFinite(f.similarity) &&
    typeof f.width === "number" &&
    Number.isFinite(f.width) &&
    f.width >= 0 &&
    typeof f.height === "number" &&
    Number.isFinite(f.height) &&
    f.height >= 0 &&
    typeof f.fileSize === "number" &&
    Number.isFinite(f.fileSize) &&
    f.fileSize >= 0 &&
    typeof f.format === "string" &&
    typeof f.isBest === "boolean" &&
    (f.thumbnail === null || typeof f.thumbnail === "string")
  );
}

function isDuplicateGroup(value: unknown): value is DuplicateGroup {
  if (!value || typeof value !== "object") return false;
  const g = value as Record<string, unknown>;
  return (
    typeof g.groupId === "number" &&
    Number.isFinite(g.groupId) &&
    Array.isArray(g.files) &&
    g.files.length > 0 &&
    g.files.every(isDuplicateFileInfo)
  );
}

function isSkippedFile(value: unknown): value is SkippedFile {
  if (!value || typeof value !== "object") return false;
  const sf = value as Record<string, unknown>;
  return (
    typeof sf.filename === "string" &&
    sf.filename.length > 0 &&
    typeof sf.reason === "string" &&
    sf.reason.length > 0
  );
}

function isDuplicateResult(value: unknown): value is DuplicateResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const data = value as Record<string, unknown>;
  return (
    typeof data.totalImages === "number" &&
    Number.isFinite(data.totalImages) &&
    data.totalImages >= 0 &&
    typeof data.uniqueImages === "number" &&
    Number.isFinite(data.uniqueImages) &&
    data.uniqueImages >= 0 &&
    typeof data.spaceSaveable === "number" &&
    Number.isFinite(data.spaceSaveable) &&
    data.spaceSaveable >= 0 &&
    Array.isArray(data.duplicateGroups) &&
    data.duplicateGroups.every(isDuplicateGroup) &&
    (data.skippedFiles === undefined ||
      (Array.isArray(data.skippedFiles) && data.skippedFiles.every(isSkippedFile)))
  );
}

export function FindDuplicatesSettings() {
  const { t, locale } = useTranslation();
  const { files } = useFileStore();
  const {
    results,
    scanning,
    error,
    bestOverrides,
    setResults,
    setScanning,
    setError,
    reset: resetDuplicates,
  } = useDuplicateStore();

  const [preset, setPreset] = useState<Preset | null>("similar");
  const [threshold, setThreshold] = useState(8);

  const presetSettings = useMemo<Record<string, unknown>>(
    () => ({ preset, threshold }),
    [preset, threshold],
  );
  const applySavedPreset = useCallback((next: Record<string, unknown>) => {
    if (next.preset === "exact" || next.preset === "similar" || next.preset === "loose") {
      setPreset(next.preset);
    } else if (next.preset === null) {
      setPreset(null);
    }
    if (next.threshold != null) setThreshold(Number(next.threshold));
  }, []);
  useToolPresetBridge("find-duplicates", presetSettings, applySavedPreset);
  const [uploadProgress, setUploadProgress] = useState(0);
  const mountedRef = useRef(false);

  // New files mean new results. A mount keeps a scan that is still out, though: the
  // panel remounts when the window crosses the layout breakpoint, and the scan, its
  // results and its error all live in the store, so wiping them there threw away a
  // scan the user had started (#2314). The page resets the store on tool entry.
  // biome-ignore lint/correctness/useExhaustiveDependencies: files is a store value that triggers reset when changed
  useEffect(() => {
    const firstRun = !mountedRef.current;
    mountedRef.current = true;
    if (firstRun && useDuplicateStore.getState().scanning) return;
    resetDuplicates();
    setUploadProgress(0);
  }, [files, resetDuplicates]);

  const handlePreset = (p: Preset) => {
    setPreset(p);
    setThreshold(PRESET_THRESHOLDS[p]);
  };

  const handleSlider = (val: number) => {
    setThreshold(val);
    const match = (Object.entries(PRESET_THRESHOLDS) as [Preset, number][]).find(
      ([, t]) => t === val,
    );
    setPreset(match ? match[0] : null);
  };

  const handleScan = () => {
    if (files.length < 2) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "find-duplicates",
      is_batch: false,
      file_count: files.length,
    });

    setScanning(true);
    setError(null);
    setResults(null);
    setUploadProgress(0);

    const formData = new FormData();
    for (const file of files) {
      formData.append("file", file);
    }
    formData.append("threshold", String(threshold));

    // The scan is not aborted when the panel unmounts: it finishes in the
    // background and lands in the store. Its answer is only taken while the files
    // it was sent for are still loaded (#2314).
    const sentFiles = files;
    let canceled = false;
    const stillLoaded = () => {
      if (canceled) return false;
      const now = useFileStore.getState().files;
      return now.length === sentFiles.length && now.every((f, i) => f === sentFiles[i]);
    };
    const xhr = new XMLHttpRequest();
    const watchdog = createXhrWatchdog(
      xhr,
      300_000,
      () => stillLoaded() && useDuplicateStore.getState().scanning,
    );
    const unwatchFiles = useFileStore.subscribe(() => {
      if (!stillLoaded()) {
        canceled = true;
        cleanup();
        try {
          resetDuplicates();
        } finally {
          xhr.abort();
        }
      }
    });
    const unwatchDuplicates = useDuplicateStore.subscribe((state) => {
      if (!state.scanning) {
        canceled = true;
        cleanup();
        xhr.abort();
      }
    });
    function cleanup() {
      unwatchFiles();
      unwatchDuplicates();
      watchdog.clear();
    }

    xhr.upload.onprogress = (e) => {
      if (!stillLoaded()) {
        cleanup();
        return;
      }
      watchdog.onUploadProgress(e);
      if (e.lengthComputable) {
        setUploadProgress(Math.round((e.loaded / e.total) * 100));
      }
    };

    xhr.upload.onload = () => {
      if (!stillLoaded()) {
        cleanup();
        return;
      }
      watchdog.onUploadLoad();
    };

    xhr.onload = () => {
      cleanup();
      if (!stillLoaded()) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        let data: unknown;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
        if (isDuplicateResult(data)) {
          setResults(data);
        } else {
          setError(t.errors.invalidServerResponse);
        }
      } else {
        try {
          const body = JSON.parse(xhr.responseText);
          setError(
            failedAnswerMessage(
              t,
              body,
              xhr.status,
              format(t.errors.failedWithStatus, { status: xhr.status }),
            ),
          );
        } catch {
          setError(
            failedAnswerMessage(
              t,
              null,
              xhr.status,
              format(t.errors.failedWithStatus, { status: xhr.status }),
            ),
          );
        }
      }
      setScanning(false);
    };

    xhr.onerror = () => {
      cleanup();
      if (!stillLoaded()) return;
      setError(t.toolSettings["find-duplicates"].networkErrorUpload);
      setScanning(false);
    };

    xhr.ontimeout = () => {
      cleanup();
      if (!stillLoaded()) return;
      setError(t.toolSettings["find-duplicates"].requestTimedOut);
      setScanning(false);
    };

    try {
      xhr.open("POST", appUrl("/api/v1/tools/image/find-duplicates"));
      const headers = formatHeaders();
      headers.forEach((value, key) => {
        xhr.setRequestHeader(key, value);
      });
      watchdog.send(formData);
    } catch (err) {
      cleanup();
      if (!stillLoaded()) return;
      try {
        setError(userErrorMessage(t, err, t.toolSettings["find-duplicates"].networkErrorUpload));
      } finally {
        setScanning(false);
      }
    }
  };

  const handleDownloadUnique = useCallback(async () => {
    if (!results) return;

    const fflate = await quietImport(() => import("fflate")).catch(() => null);
    if (!fflate) {
      toast.error(t.errors.staleVersionReload);
      return;
    }
    const { zipSync } = fflate;

    const duplicateFilenames = new Set<string>();
    const bestFilenames = new Set<string>();
    for (let gi = 0; gi < results.duplicateGroups.length; gi++) {
      const group = results.duplicateGroups[gi];
      const bestIdx =
        gi in bestOverrides ? bestOverrides[gi] : group.files.findIndex((f) => f.isBest);
      for (let fi = 0; fi < group.files.length; fi++) {
        duplicateFilenames.add(group.files[fi].filename);
        if (fi === bestIdx) bestFilenames.add(group.files[fi].filename);
      }
    }

    const filesToInclude = files.filter(
      (f) => !duplicateFilenames.has(f.name) || bestFilenames.has(f.name),
    );

    const zipData: Record<string, Uint8Array> = {};
    for (const file of filesToInclude) {
      const buf = await file.arrayBuffer();
      zipData[file.name] = new Uint8Array(buf);
    }

    const zipped = zipSync(zipData);
    const blob = new Blob([zipped as Uint8Array<ArrayBuffer>], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "unique-files.zip";
    a.click();
    URL.revokeObjectURL(url);
    claimToolResult("find-duplicates", duplicateResultKey(results));
  }, [files, results, bestOverrides, t]);

  const handleDownloadGrouped = useCallback(async () => {
    if (!results || results.duplicateGroups.length === 0) return;

    const fflate = await quietImport(() => import("fflate")).catch(() => null);
    if (!fflate) {
      toast.error(t.errors.staleVersionReload);
      return;
    }
    const { zipSync } = fflate;

    const duplicateFilenames = new Set<string>();
    const zipData: Record<string, Uint8Array> = {};
    const usedPaths = new Set<string>();

    const uniquePath = (dir: string, name: string): string => {
      let path = `${dir}/${name}`;
      if (!usedPaths.has(path)) {
        usedPaths.add(path);
        return path;
      }
      const dot = name.lastIndexOf(".");
      const base = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      let i = 2;
      while (usedPaths.has(path)) {
        path = `${dir}/${base}-${i}${ext}`;
        i++;
      }
      usedPaths.add(path);
      return path;
    };

    for (let gi = 0; gi < results.duplicateGroups.length; gi++) {
      const group = results.duplicateGroups[gi];
      const similarity = Math.max(...group.files.map((f) => f.similarity));
      const folderName = `group-${gi + 1}-${similarity}pct`;

      for (const gf of group.files) {
        duplicateFilenames.add(gf.filename);
        const file = files.find((f) => f.name === gf.filename);
        if (!file) continue;
        const buf = await file.arrayBuffer();
        zipData[uniquePath(folderName, file.name)] = new Uint8Array(buf);
      }
    }

    const uniqueFiles = files.filter((f) => !duplicateFilenames.has(f.name));
    for (const file of uniqueFiles) {
      const buf = await file.arrayBuffer();
      zipData[uniquePath("unique", file.name)] = new Uint8Array(buf);
    }

    const zipped = zipSync(zipData);
    const blob = new Blob([zipped as Uint8Array<ArrayBuffer>], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "duplicates-grouped.zip";
    a.click();
    URL.revokeObjectURL(url);
    claimToolResult("find-duplicates", duplicateResultKey(results));
  }, [files, results, t]);

  const hasFiles = files.length >= 2;
  const presetDescriptions: Record<Preset, string> = {
    exact: t.toolSettings["find-duplicates"].exactDesc,
    similar: t.toolSettings["find-duplicates"].similarDesc,
    loose: t.toolSettings["find-duplicates"].looseDesc,
  };
  const activeDesc = preset ? presetDescriptions[preset] : null;

  const presetBtnClass = (p: Preset) =>
    `flex-1 text-xs py-1.5 rounded ${preset === p ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`;

  return (
    <div className="space-y-4">
      {/* Sensitivity presets */}
      <div>
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["find-duplicates"].detectionMode}
        </span>
        <div className="flex gap-1 mt-1">
          <button
            type="button"
            onClick={() => handlePreset("exact")}
            className={presetBtnClass("exact")}
          >
            {t.toolSettings["find-duplicates"].exact}
          </button>
          <button
            type="button"
            onClick={() => handlePreset("similar")}
            className={presetBtnClass("similar")}
          >
            {t.toolSettings["find-duplicates"].similar}
          </button>
          <button
            type="button"
            onClick={() => handlePreset("loose")}
            className={presetBtnClass("loose")}
          >
            {t.toolSettings["find-duplicates"].loose}
          </button>
        </div>
      </div>

      {/* Sensitivity slider */}
      <div>
        <div className="flex justify-between items-center">
          <label htmlFor="dup-threshold" className="text-xs text-muted-foreground">
            {t.toolSettings["find-duplicates"].sensitivity}
          </label>
          <span className="text-xs text-muted-foreground tabular-nums">{threshold} / 128</span>
        </div>
        <input
          id="dup-threshold"
          type="range"
          min={0}
          max={20}
          value={threshold}
          onChange={(e) => handleSlider(Number(e.target.value))}
          className="w-full mt-1"
        />
        <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
          <span>{t.toolSettings["find-duplicates"].strictMatch}</span>
          <span>{t.toolSettings["find-duplicates"].broadMatch}</span>
        </div>
      </div>

      {activeDesc && <p className="text-[10px] text-muted-foreground">{activeDesc}</p>}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Scan button + progress */}
      {!results && (
        <>
          <button
            type="button"
            data-testid="find-duplicates-submit"
            onClick={handleScan}
            disabled={!hasFiles || scanning}
            className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {scanning && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {scanning
              ? uploadProgress < 100
                ? format(t.toolSettings["find-duplicates"].uploadingPercent, {
                    percent: uploadProgress,
                  })
                : t.toolSettings["find-duplicates"].analyzing
              : format(t.toolSettings["find-duplicates"].scanImages, { count: files.length })}
          </button>
          {scanning && (
            <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-all duration-300"
                style={{ width: `${uploadProgress < 100 ? uploadProgress : 100}%` }}
              />
            </div>
          )}
        </>
      )}

      {/* Results: summary + actions */}
      {results && (
        <div className="space-y-3">
          {/* Summary stats */}
          <div className="p-3 rounded-lg bg-muted text-xs space-y-1.5">
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {t.toolSettings["find-duplicates"].totalScanned}
              </span>
              <span className="text-foreground font-medium">{results.totalImages}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {t.toolSettings["find-duplicates"].duplicateGroups}
              </span>
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                {results.duplicateGroups.length}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {t.toolSettings["find-duplicates"].uniqueImages}
              </span>
              <span className="text-success-ink font-medium">{results.uniqueImages}</span>
            </div>
            {results.spaceSaveable > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  {t.toolSettings["find-duplicates"].spaceSaveable}
                </span>
                <span className="text-primary-ink font-medium">
                  {formatFileSize(results.spaceSaveable)}
                </span>
              </div>
            )}
            {results.skippedFiles && results.skippedFiles.length > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  {t.toolSettings["find-duplicates"].skipped}
                </span>
                <span className="text-amber-700 dark:text-amber-400 font-medium">
                  {results.skippedFiles.length}
                </span>
              </div>
            )}
          </div>

          {results.skippedFiles && results.skippedFiles.length > 0 && (
            <details className="text-xs">
              <summary className="text-amber-700 dark:text-amber-400 cursor-pointer">
                {format(
                  plural(
                    results.skippedFiles.length,
                    t.toolSettings["find-duplicates"].skippedFile,
                    locale,
                  ),
                  { count: results.skippedFiles.length },
                )}
              </summary>
              <ul className="mt-1.5 space-y-0.5 text-muted-foreground">
                {results.skippedFiles.map((sf) => (
                  <li
                    key={sf.filename}
                    className="truncate"
                    title={`${sf.filename}: ${serverDetailMessage(sf.reason, t.errors.processingFailedNoDetail)}`}
                  >
                    {sf.filename}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {/* Download actions */}
          {results.duplicateGroups.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleDownloadGrouped}
                className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium flex items-center justify-center gap-2"
              >
                <FolderArchive className="h-4 w-4" />
                {t.toolSettings["find-duplicates"].downloadGrouped}
              </button>
              <button
                type="button"
                onClick={handleDownloadUnique}
                className="w-full py-2.5 rounded-lg border border-primary text-primary-ink font-medium flex items-center justify-center gap-2 hover:bg-primary/5"
              >
                <Download className="h-4 w-4" />
                {t.toolSettings["find-duplicates"].downloadUniqueOnly}
              </button>
            </>
          )}

          {/* Re-scan */}
          <button
            type="button"
            onClick={() => {
              resetDuplicates();
              setError(null);
              setUploadProgress(0);
            }}
            className="w-full py-2 rounded-lg border border-border text-muted-foreground text-xs hover:text-foreground hover:border-foreground/20"
          >
            {t.toolSettings["find-duplicates"].reScanWithDifferentSettings}
          </button>
        </div>
      )}
    </div>
  );
}
