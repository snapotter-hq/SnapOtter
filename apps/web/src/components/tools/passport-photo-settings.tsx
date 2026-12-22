import {
  ANALYTICS_EVENTS,
  PASSPORT_SPECS,
  type PassportDocumentSpec,
  type PassportRegion,
  type PassportSpec,
} from "@snapotter/shared";
import {
  Check,
  ChevronDown,
  Download,
  Loader2,
  Move,
  RotateCcw,
  Search,
  UserCheck,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { track } from "@/lib/analytics";
import { failedAnswerMessage, formatHeaders, userErrorMessage } from "@/lib/api";
import { appUrl, resolveServerUrls } from "@/lib/app-url";
import { cancelAbandonedJob } from "@/lib/cancel-abandoned-job";
import {
  acceptedJobId,
  followQueuedJob,
  QueuedJobFailed,
  QueuedJobStalled,
} from "@/lib/follow-queued-job";
import { format } from "@/lib/format";
import { progressUrlFromPayload } from "@/lib/job-progress-url";
import { passportCountryName, passportDocLabel } from "@/lib/passport-i18n";
import { failedFrameMessage } from "@/lib/progress-frames";
import { safeRandomUUID } from "@/lib/uuid";
import { useFileStore } from "@/stores/file-store";
import {
  type AnalyzeResult,
  beginPassportAnalyzeRun,
  beginPassportGenerateRun,
  type FaceLandmarks,
  type GenerateResult,
  passportFileKey,
  usePassportPhotoStore,
} from "@/stores/passport-photo-store";
import { claimToolResult, passportPhotoResultKey } from "@/stores/tool-result-claims";

// ── Types ──────────────────────────────────────────────────────────

type ComplianceCheckId = "faceCentered" | "headLevel" | "lookingStraight" | "faceSize";

interface ComplianceCheck {
  id: ComplianceCheckId;
  pass: boolean;
}

function isLandmarkPoint(value: unknown): value is { x: number; y: number } {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.x === "number" &&
    Number.isFinite(p.x) &&
    typeof p.y === "number" &&
    Number.isFinite(p.y)
  );
}

function isFaceLandmarks(value: unknown): value is FaceLandmarks {
  if (!value || typeof value !== "object") return false;
  const lm = value as Record<string, unknown>;
  return (
    isLandmarkPoint(lm.leftEye) &&
    isLandmarkPoint(lm.rightEye) &&
    isLandmarkPoint(lm.eyeCenter) &&
    isLandmarkPoint(lm.chin) &&
    isLandmarkPoint(lm.forehead) &&
    isLandmarkPoint(lm.crown) &&
    isLandmarkPoint(lm.nose) &&
    typeof lm.faceCenterX === "number" &&
    Number.isFinite(lm.faceCenterX)
  );
}

function isAnalyzeResult(value: unknown): value is AnalyzeResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.preview === "string" &&
    r.preview.length > 0 &&
    isFaceLandmarks(r.landmarks) &&
    typeof r.imageWidth === "number" &&
    Number.isFinite(r.imageWidth) &&
    r.imageWidth > 0 &&
    typeof r.imageHeight === "number" &&
    Number.isFinite(r.imageHeight) &&
    r.imageHeight > 0 &&
    typeof r.jobId === "string" &&
    r.jobId.length > 0 &&
    typeof r.filename === "string" &&
    r.filename.length > 0
  );
}

function isGenerateResult(value: unknown): value is GenerateResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return typeof r.downloadUrl === "string" && r.downloadUrl.length > 0;
}

// ── Region groups ──────────────────────────────────────────────────

const REGION_ORDER: PassportRegion[] = [
  "americas",
  "europe",
  "asia",
  "middle-east",
  "africa",
  "oceania",
];

function groupByRegion(): Map<PassportRegion, PassportSpec[]> {
  const groups = new Map<PassportRegion, PassportSpec[]>();
  for (const r of REGION_ORDER) groups.set(r, []);
  for (const spec of PASSPORT_SPECS) {
    const list = groups.get(spec.region);
    if (list) list.push(spec);
  }
  return groups;
}

// ── Helpers ────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground pt-1">
      {children}
    </p>
  );
}

// Display text comes from the countryCUSTOM / docCUSTOM i18n keys (see
// passportCountryName / passportDocLabel), so name and label stay empty here.
const CUSTOM_SPEC: PassportSpec = {
  code: "CUSTOM",
  name: "",
  flag: "\u2699\uFE0F",
  region: "americas",
  documents: [
    {
      type: "passport",
      label: "",
      width: 35,
      height: 45,
      dpi: 300,
      headHeightMin: 0.7,
      headHeightMax: 0.8,
      eyeLineFromBottom: 0.63,
      bgColor: "#FFFFFF",
      bgColors: ["#FFFFFF"],
    },
  ],
};

function getDocSpec(
  countryCode: string,
  documentType: string,
  customW: number | null,
  customH: number | null,
  dpi: number,
): PassportDocumentSpec {
  if (countryCode === "CUSTOM" && customW && customH) {
    return { ...CUSTOM_SPEC.documents[0], width: customW, height: customH, dpi };
  }
  const spec = PASSPORT_SPECS.find((s) => s.code === countryCode) ?? PASSPORT_SPECS[0];
  const doc = spec.documents.find((d) => d.type === documentType) ?? spec.documents[0];
  return { ...doc, dpi };
}

function getCountrySpec(countryCode: string): PassportSpec {
  if (countryCode === "CUSTOM") return CUSTOM_SPEC;
  return PASSPORT_SPECS.find((s) => s.code === countryCode) ?? PASSPORT_SPECS[0];
}

function formatDimensions(doc: PassportDocumentSpec): string {
  return `${doc.width}x${doc.height}mm`;
}

function getPixelDimensions(doc: PassportDocumentSpec): { w: number; h: number } {
  const MM_PER_INCH = 25.4;
  return {
    w: Math.round((doc.width / MM_PER_INCH) * doc.dpi),
    h: Math.round((doc.height / MM_PER_INCH) * doc.dpi),
  };
}

// ── File size presets ─────────────────────────────────────────────

// "No limit" (value 0) resolves via i18n at render time; the rest are unit values.
const FILE_SIZE_PRESETS = [
  { label: null, value: 0 },
  { label: "50 KB", value: 50 },
  { label: "100 KB", value: 100 },
  { label: "200 KB", value: 200 },
  { label: "500 KB", value: 500 },
];

// ── Common background colors for passport photos ──────────────────

type BgColorId = "white" | "offWhite" | "lightGray" | "lightBlue" | "red";

const COMMON_BG_COLORS: { color: string; id: BgColorId }[] = [
  { color: "#FFFFFF", id: "white" },
  { color: "#F0F0F0", id: "offWhite" },
  { color: "#D4D4D4", id: "lightGray" },
  { color: "#BFDBFE", id: "lightBlue" },
  { color: "#EF4444", id: "red" },
];

// ── Canvas helpers ─────────────────────────────────────────────────

function computeCropRegion(
  doc: PassportDocumentSpec,
  landmarks: FaceLandmarks,
  imageWidth: number,
  imageHeight: number,
  adjustX: number,
  adjustY: number,
) {
  const targetHeadRatio = (doc.headHeightMin + doc.headHeightMax) / 2;

  const crownYPx = (landmarks.crown.y + adjustY) * imageHeight;
  const chinYPx = (landmarks.chin.y + adjustY) * imageHeight;
  const eyeYPx = (landmarks.eyeCenter.y + adjustY) * imageHeight;
  const faceCenterXPx = (landmarks.faceCenterX + adjustX) * imageWidth;

  const headHeightPx = chinYPx - crownYPx;
  const photoHeightPx = headHeightPx / targetHeadRatio;
  const photoWidthPx = photoHeightPx * (doc.width / doc.height);

  const topY = eyeYPx - photoHeightPx * (1 - doc.eyeLineFromBottom);
  const leftX = faceCenterXPx - photoWidthPx / 2;

  return { leftX, topY, photoWidthPx, photoHeightPx };
}

function runComplianceChecks(landmarks: FaceLandmarks): ComplianceCheck[] {
  // 1. Face centered - is the face horizontally centered in the source photo?
  const centerOk = Math.abs(landmarks.faceCenterX - 0.5) < 0.08;

  // 2. Head level - are the eyes at the same height (no tilt)?
  const eyeTilt = Math.abs(landmarks.leftEye.y - landmarks.rightEye.y);
  const levelOk = eyeTilt < 0.02;

  // 3. Looking straight - is the nose centered between the eyes (not turned)?
  const eyeMidX = (landmarks.leftEye.x + landmarks.rightEye.x) / 2;
  const noseOffset = Math.abs(landmarks.nose.x - eyeMidX);
  const straightOk = noseOffset < 0.03;

  // 4. Face size - is the face large enough for a quality crop?
  const faceHeight = landmarks.chin.y - landmarks.crown.y;
  const sizeOk = faceHeight > 0.15;

  return [
    { id: "faceCentered", pass: centerOk },
    { id: "headLevel", pass: levelOk },
    { id: "lookingStraight", pass: straightOk },
    { id: "faceSize", pass: sizeOk },
  ];
}

// ── Country option item ────────────────────────────────────────────

function CountryOption({
  spec,
  selected,
  onSelect,
}: {
  spec: PassportSpec;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const doc = spec.documents[0];
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors ${
        selected ? "bg-primary/10 text-primary-ink" : "text-foreground hover:bg-muted"
      }`}
    >
      <span>{spec.flag}</span>
      <span className="flex-1 text-start">{passportCountryName(t, spec)}</span>
      <span className="text-muted-foreground tabular-nums text-[10px]">
        {formatDimensions(doc)}
      </span>
      {selected && <Check className="h-3 w-3 text-primary shrink-0" />}
    </button>
  );
}

// ── Settings panel (left side) ─────────────────────────────────────

export function PassportPhotoSettings() {
  const { t } = useTranslation();
  const { files, entries } = useFileStore();
  const currentEntryId = entries[0]?.id;
  const { error } = useToolProcessor("passport-photo");

  const {
    countryCode,
    setCountryCode,
    documentType,
    setDocumentType,
    bgColor,
    setBgColor,
    maxFileSizeKb,
    setMaxFileSizeKb,
    dpi,
    setDpi,
    customWidthMm,
    customHeightMm,
    setCustomDimensions,
    analyzeResult,
    setAnalyzeResult,
    analyzeError,
    setAnalyzeError,
    generateResult,
    setGenerateResult,
    generateError,
    setGenerateError,
    analyzing,
    setAnalyzing,
    generating,
    setGenerating,
    zoom,
    adjustX,
    adjustY,
  } = usePassportPhotoStore();

  // Country search
  const [searchQuery, setSearchQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number }>({
    top: 0,
    left: 0,
    width: 0,
  });

  // Custom inputs
  const [customSizeInput, setCustomSizeInput] = useState("");
  const [customWInput, setCustomWInput] = useState("");
  const [customHInput, setCustomHInput] = useState("");

  const presetSettings = useMemo<Record<string, unknown>>(
    () => ({
      countryCode,
      documentType,
      bgColor,
      maxFileSizeKb,
      dpi,
      customWidthMm,
      customHeightMm,
    }),
    [countryCode, documentType, bgColor, maxFileSizeKb, dpi, customWidthMm, customHeightMm],
  );
  const applyPreset = useCallback(
    (next: Record<string, unknown>) => {
      if (typeof next.countryCode === "string") setCountryCode(next.countryCode);
      if (typeof next.documentType === "string") setDocumentType(next.documentType);
      if (typeof next.bgColor === "string") setBgColor(next.bgColor);
      if (next.maxFileSizeKb != null) setMaxFileSizeKb(Number(next.maxFileSizeKb));
      if (next.dpi != null) setDpi(Number(next.dpi));
      if (next.customWidthMm !== undefined || next.customHeightMm !== undefined) {
        setCustomDimensions(
          typeof next.customWidthMm === "number" ? next.customWidthMm : null,
          typeof next.customHeightMm === "number" ? next.customHeightMm : null,
        );
      }
    },
    [setCountryCode, setDocumentType, setBgColor, setMaxFileSizeKb, setDpi, setCustomDimensions],
  );
  useToolPresetBridge("passport-photo", presetSettings, applyPreset);

  // Derived state
  const selectedSpec = getCountrySpec(countryCode);
  const isCustom = countryCode === "CUSTOM";
  const docSpec = getDocSpec(countryCode, documentType, customWidthMm, customHeightMm, dpi);
  const hasFile = files.length > 0;
  const uniqueDocTypes = [...new Set(selectedSpec.documents.map((d) => d.type))];
  const pxDims = getPixelDimensions(docSpec);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) {
      document.addEventListener("mousedown", handleClick);
      return () => document.removeEventListener("mousedown", handleClick);
    }
  }, [dropdownOpen]);

  // Auto-select bg color when country changes
  const prevDocBgColorRef = useRef(docSpec.bgColor);
  useEffect(() => {
    if (prevDocBgColorRef.current !== docSpec.bgColor) {
      prevDocBgColorRef.current = docSpec.bgColor;
      setBgColor(docSpec.bgColor);
    }
  }, [docSpec.bgColor, setBgColor]);

  // Ensure valid documentType when country changes
  useEffect(() => {
    if (!selectedSpec.documents.some((d) => d.type === documentType)) {
      setDocumentType(selectedSpec.documents[0].type);
    }
  }, [selectedSpec, documentType, setDocumentType]);

  // Analyze
  const runAnalyze = useCallback(
    async (file: File) => {
      const controller = new AbortController();
      const run = beginPassportAnalyzeRun(() => controller.abort());
      const unsubscribeFiles = useFileStore.subscribe((state) => {
        if (state.files[0] !== file) {
          controller.abort();
        }
      });
      const isCurrent = () =>
        run.isCurrent() && !controller.signal.aborted && useFileStore.getState().files[0] === file;

      setAnalyzing(true);
      setAnalyzeError(null);
      setAnalyzeResult(null);
      setGenerateResult(null);
      usePassportPhotoStore.setState({ adjustX: 0, adjustY: 0 });

      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("settings", JSON.stringify({}));

        const headers = formatHeaders();
        const response = await fetch(appUrl("/api/v1/tools/image/passport-photo/analyze"), {
          method: "POST",
          headers,
          body: formData,
          signal: controller.signal,
        });

        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(
            failedAnswerMessage(
              t,
              body,
              response.status,
              format(t.toolSettings["passport-photo"].analysisFailedWithStatus, {
                status: response.status,
              }),
            ),
          );
        }

        const raw = await response.json().catch((err: unknown) => {
          if (err instanceof SyntaxError) return null;
          throw err;
        });
        if (!isCurrent()) return;
        const result = resolveServerUrls(raw);
        if (!isAnalyzeResult(result)) {
          throw new Error(t.errors.invalidServerResponse);
        }
        setAnalyzeResult(result);
      } catch (err) {
        if (!isCurrent() || (err instanceof DOMException && err.name === "AbortError")) return;
        setAnalyzeError(
          userErrorMessage(t, err, t.toolSettings["passport-photo"].faceAnalysisFailed),
        );
      } finally {
        unsubscribeFiles();
        run.end();
        if (run.isCurrent()) {
          setAnalyzing(false);
        }
      }
    },
    [setAnalyzing, setAnalyzeError, setAnalyzeResult, setGenerateResult, t],
  );

  // Auto-analyze when files change
  useEffect(() => {
    const store = usePassportPhotoStore.getState();
    if (!hasFile) {
      if (
        store.analyzedFileKey !== null ||
        store.analyzeResult !== null ||
        store.generateResult !== null ||
        store.analyzeError !== null ||
        store.generateError !== null
      ) {
        store.setAnalyzedFileKey(null);
        store.setAnalyzeResult(null);
        store.setGenerateResult(null);
        store.setAnalyzeError(null);
        store.setGenerateError(null);
      }
      return;
    }
    const file = files[0];
    const fileKey = passportFileKey(file, currentEntryId);
    if (store.analyzedFileKey === fileKey) return;
    store.setAnalyzedFileKey(fileKey);
    if (store.analyzing || store.generating) return;
    setGenerateError(null);
    runAnalyze(file);
  }, [hasFile, files, currentEntryId, runAnalyze, setGenerateError]);

  // Generate
  const handleGenerate = useCallback(async () => {
    if (!analyzeResult) return;

    track(ANALYTICS_EVENTS.TOOL_STARTED, {
      tool_id: "passport-photo",
      is_batch: false,
      file_count: 1,
    });

    const controller = new AbortController();
    // Until the answer is read, the server may already have queued the job,
    // and a cancel sent at the stop could land before the route stamps its
    // alias (#886). A stop then leaves the request open, and the check after
    // the answer cancels a 202 by clientJobId (#5115).
    let awaitingAnswer = false;
    const run = beginPassportGenerateRun(() => {
      if (!awaitingAnswer) controller.abort();
    });
    const targetAnalysis = analyzeResult;
    const isCurrent = () =>
      run.isCurrent() &&
      !controller.signal.aborted &&
      usePassportPhotoStore.getState().analyzeResult === targetAnalysis;

    setGenerating(true);
    setGenerateError(null);
    setGenerateResult(null);
    // Names the job before the server answers. A 202 body names the stream to
    // follow; this id is the fallback when it doesn't.
    const clientJobId = safeRandomUUID();
    // Set while the server holds a queued job this run is following, so a run
    // that stops following it (reset, a new file, a stall) cancels it.
    let followedJobId: string | null = null;

    try {
      const headers = formatHeaders({ "Content-Type": "application/json" });
      const body: Record<string, unknown> = {
        jobId: analyzeResult.jobId,
        filename: analyzeResult.filename,
        countryCode: isCustom ? "US" : countryCode,
        documentType,
        bgColor,
        maxFileSizeKb,
        dpi,
        zoom,
        adjustX,
        adjustY,
        landmarks: analyzeResult.landmarks,
        ...(isCustom && customWidthMm ? { customWidthMm } : {}),
        ...(isCustom && customHeightMm ? { customHeightMm } : {}),
        imageWidth: analyzeResult.imageWidth,
        imageHeight: analyzeResult.imageHeight,
        clientJobId,
      };

      awaitingAnswer = true;
      const response = await fetch(appUrl("/api/v1/tools/image/passport-photo/generate"), {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => null);
        // The server no longer holds this analysis's background-removed image
        // (#1674). Analyze the same file again so generate has one to read.
        if (errBody?.code === "ANALYSIS_EXPIRED" && files[0]) {
          if (!isCurrent()) return;
          // The note only holds while that analysis runs: once it settles the
          // Generate button (or the analysis error) says what happens next.
          setGenerateError(t.toolSettings["passport-photo"].analysisExpired);
          void runAnalyze(files[0]).finally(() => {
            if (run.isCurrent()) setGenerateError(null);
          });
          return;
        }
        throw new Error(
          failedAnswerMessage(
            t,
            errBody,
            response.status,
            format(t.toolSettings["passport-photo"].generationFailedWithStatus, {
              status: response.status,
            }),
          ),
        );
      }

      let raw = await response.json().catch((err: unknown) => {
        if (err instanceof SyntaxError) return null;
        throw err;
      });
      awaitingAnswer = false;
      if (!isCurrent()) {
        if (response.status === 202) void cancelAbandonedJob(clientJobId, "passport-photo");
        return;
      }
      // The generate job outlasted the sync window: the server queued it and
      // the result arrives on the job's progress stream.
      if (response.status === 202) {
        followedJobId = acceptedJobId(raw) ?? clientJobId;
        const progressUrl = progressUrlFromPayload(raw);
        raw = await followQueuedJob(followedJobId, controller.signal, () => {}, progressUrl);
        followedJobId = null;
        if (!isCurrent()) return;
      }
      const result = resolveServerUrls(raw);
      if (!isGenerateResult(result)) {
        throw new Error(t.errors.invalidServerResponse);
      }
      setGenerateResult(result);
    } catch (err) {
      // A failed frame settled the job; anything else left it running with
      // nobody to collect it.
      if (followedJobId && !(err instanceof QueuedJobFailed)) {
        void cancelAbandonedJob(followedJobId, "passport-photo");
      }
      if (!isCurrent() || (err instanceof DOMException && err.name === "AbortError")) return;
      if (err instanceof QueuedJobFailed) {
        setGenerateError(
          failedFrameMessage(
            err.frame,
            t.toolSettings["passport-photo"].photoGenerationFailed,
            t.errors.canceled,
          ),
        );
        return;
      }
      if (err instanceof QueuedJobStalled) {
        setGenerateError(t.errors.jobTrackingFailed);
        return;
      }
      setGenerateError(
        userErrorMessage(t, err, t.toolSettings["passport-photo"].photoGenerationFailed),
      );
    } finally {
      awaitingAnswer = false;
      run.end();
      if (run.isCurrent()) {
        setGenerating(false);
      }
    }
  }, [
    t,
    analyzeResult,
    files,
    runAnalyze,
    countryCode,
    documentType,
    bgColor,
    maxFileSizeKb,
    dpi,
    zoom,
    isCustom,
    customWidthMm,
    customHeightMm,
    adjustX,
    adjustY,
    setGenerating,
    setGenerateError,
    setGenerateResult,
  ]);

  // Filtered countries
  const filteredSpecs = searchQuery
    ? PASSPORT_SPECS.filter(
        (s) =>
          s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.code.toLowerCase().includes(searchQuery.toLowerCase()),
      )
    : null;

  const regionGroups = groupByRegion();

  const regionLabels: Record<PassportRegion, string> = {
    americas: t.toolSettings["passport-photo"].regionAmericas,
    europe: t.toolSettings["passport-photo"].regionEurope,
    asia: t.toolSettings["passport-photo"].regionAsia,
    "middle-east": t.toolSettings["passport-photo"].regionMiddleEast,
    africa: t.toolSettings["passport-photo"].regionAfrica,
    oceania: t.toolSettings["passport-photo"].regionOceania,
  };

  const bgColorLabels: Record<BgColorId, string> = {
    white: t.toolSettings["passport-photo"].bgWhite,
    offWhite: t.toolSettings["passport-photo"].bgOffWhite,
    lightGray: t.toolSettings["passport-photo"].bgLightGray,
    lightBlue: t.toolSettings["passport-photo"].bgLightBlue,
    red: t.toolSettings["passport-photo"].bgRed,
  };

  return (
    <div className="space-y-4">
      {/* Country selector */}
      <SectionLabel>{t.toolSettings["passport-photo"].country}</SectionLabel>
      <div ref={dropdownRef} className="relative">
        <button
          ref={buttonRef}
          type="button"
          onClick={() => {
            if (!dropdownOpen && buttonRef.current) {
              const rect = buttonRef.current.getBoundingClientRect();
              setDropdownPos({ top: rect.bottom + 4, left: rect.left, width: rect.width });
            }
            setDropdownOpen(!dropdownOpen);
          }}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border border-border bg-background text-sm text-foreground hover:border-primary/50 transition-colors"
        >
          <span>{selectedSpec.flag}</span>
          <span className="flex-1 text-start truncate">
            {passportCountryName(t, selectedSpec)}
            <span className="text-muted-foreground ms-1.5 text-xs">
              {formatDimensions(docSpec)}
            </span>
          </span>
          <ChevronDown
            className={`h-4 w-4 text-muted-foreground transition-transform ${dropdownOpen ? "rotate-180" : ""}`}
          />
        </button>

        {dropdownOpen && (
          <div
            className="fixed max-h-64 overflow-auto rounded-lg border border-border shadow-xl bg-background"
            style={{
              zIndex: 9999,
              top: dropdownPos.top,
              left: dropdownPos.left,
              width: dropdownPos.width,
            }}
          >
            {/* Search input */}
            <div className="sticky top-0 p-2 border-b border-border bg-background">
              <div className="relative">
                <Search className="absolute start-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <input
                  ref={(el) => el?.focus()}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.toolSettings["passport-photo"].searchCountries}
                  className="w-full ps-7 pe-2 py-1.5 rounded border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-ring"
                />
              </div>
            </div>

            {/* Country list */}
            <div className="py-1">
              {/* Custom option */}
              {!filteredSpecs && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomDimensions(customWidthMm ?? 35, customHeightMm ?? 45);
                    setDropdownOpen(false);
                    setSearchQuery("");
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors border-b border-border ${
                    isCustom ? "bg-primary/10 text-primary-ink" : "text-foreground hover:bg-muted"
                  }`}
                >
                  <span>{"\u2699\uFE0F"}</span>
                  <span className="flex-1 text-start">
                    {t.toolSettings["passport-photo"].customDimensions}
                  </span>
                  {isCustom && <Check className="h-3 w-3 text-primary shrink-0" />}
                </button>
              )}

              {filteredSpecs ? (
                filteredSpecs.length > 0 ? (
                  filteredSpecs.map((spec) => (
                    <CountryOption
                      key={spec.code}
                      spec={spec}
                      selected={spec.code === countryCode}
                      onSelect={() => {
                        setCountryCode(spec.code);
                        setDropdownOpen(false);
                        setSearchQuery("");
                      }}
                    />
                  ))
                ) : (
                  <p className="px-3 py-2 text-xs text-muted-foreground">
                    {t.toolSettings["passport-photo"].noCountriesFound}
                  </p>
                )
              ) : (
                REGION_ORDER.map((region) => {
                  const specs = regionGroups.get(region);
                  if (!specs || specs.length === 0) return null;
                  return (
                    <div key={region}>
                      <p className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {regionLabels[region]}
                      </p>
                      {specs.map((spec) => (
                        <CountryOption
                          key={spec.code}
                          spec={spec}
                          selected={spec.code === countryCode}
                          onSelect={() => {
                            setCountryCode(spec.code);
                            setDropdownOpen(false);
                            setSearchQuery("");
                          }}
                        />
                      ))}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Document type toggle */}
      {uniqueDocTypes.length > 1 && (
        <>
          <SectionLabel>{t.toolSettings["passport-photo"].documentType}</SectionLabel>
          <div className="grid grid-cols-3 gap-1.5">
            {uniqueDocTypes.map((type) => (
              <button
                key={type}
                type="button"
                onClick={() => setDocumentType(type)}
                className={`py-2 px-2 rounded-lg border text-xs font-medium transition-colors capitalize ${
                  documentType === type
                    ? "border-primary bg-primary/10 text-primary-ink"
                    : "border-border text-muted-foreground hover:border-primary/50"
                }`}
              >
                {type}
              </button>
            ))}
          </div>
        </>
      )}

      {/* Custom dimensions input */}
      {isCustom && (
        <>
          <SectionLabel>{t.toolSettings["passport-photo"].dimensionsMm}</SectionLabel>
          <div className="flex items-center gap-2">
            <input
              type="number"
              value={customWInput || String(customWidthMm ?? 35)}
              onChange={(e) => {
                setCustomWInput(e.target.value);
                const v = Number.parseInt(e.target.value, 10);
                if (v > 0) setCustomDimensions(v, customHeightMm ?? 45);
              }}
              placeholder={t.toolSettings["passport-photo"].width}
              min="10"
              max="200"
              className="flex-1 px-2 py-1.5 rounded border border-border bg-background text-xs text-foreground"
            />
            <span className="text-muted-foreground text-xs">{"\u00D7"}</span>
            <input
              type="number"
              value={customHInput || String(customHeightMm ?? 45)}
              onChange={(e) => {
                setCustomHInput(e.target.value);
                const v = Number.parseInt(e.target.value, 10);
                if (v > 0) setCustomDimensions(customWidthMm ?? 35, v);
              }}
              placeholder={t.toolSettings["passport-photo"].height}
              min="10"
              max="200"
              className="flex-1 px-2 py-1.5 rounded border border-border bg-background text-xs text-foreground"
            />
            <span className="text-muted-foreground text-xs">mm</span>
          </div>
        </>
      )}

      {/* DPI */}
      <SectionLabel>{t.toolSettings["passport-photo"].dpi}</SectionLabel>
      <div className="flex items-center gap-2">
        <input
          type="number"
          value={dpi}
          onChange={(e) => {
            const v = Number.parseInt(e.target.value, 10);
            if (v >= 72 && v <= 600) setDpi(v);
          }}
          min="72"
          max="600"
          className="w-20 px-2 py-1.5 rounded border border-border bg-background text-xs text-foreground"
        />
        <span className="text-xs text-muted-foreground">
          {t.toolSettings["passport-photo"].pixelsPerInch}
        </span>
      </div>

      {/* Background color */}
      <SectionLabel>{t.toolSettings["passport-photo"].backgroundColor}</SectionLabel>
      <div className="space-y-2">
        <div className="flex gap-1.5 flex-wrap">
          {COMMON_BG_COLORS.map(({ color, id }) => (
            <button
              key={color}
              type="button"
              onClick={() => setBgColor(color)}
              className={`w-7 h-7 rounded border-2 transition-all ${
                bgColor === color ? "border-primary scale-110" : "border-border"
              }`}
              style={{ backgroundColor: color }}
              title={bgColorLabels[id]}
            />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="color"
            value={bgColor}
            onChange={(e) => setBgColor(e.target.value)}
            className="w-7 h-7 rounded border border-border cursor-pointer"
          />
          <input
            type="text"
            value={bgColor}
            onChange={(e) => setBgColor(e.target.value)}
            placeholder="#FFFFFF"
            className="flex-1 px-2 py-1 rounded border border-border bg-background text-xs text-foreground"
          />
        </div>
      </div>

      {/* File size limit */}
      <SectionLabel>{t.toolSettings["passport-photo"].maxFileSize}</SectionLabel>
      <div className="space-y-2">
        <div className="flex gap-1.5 flex-wrap">
          {FILE_SIZE_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => {
                setMaxFileSizeKb(preset.value);
                setCustomSizeInput("");
              }}
              className={`py-1.5 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                maxFileSizeKb === preset.value
                  ? "border-primary bg-primary/10 text-primary-ink"
                  : "border-border text-muted-foreground hover:border-primary/50"
              }`}
            >
              {preset.label ?? t.toolSettings["passport-photo"].noLimit}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="number"
            value={customSizeInput}
            onChange={(e) => {
              setCustomSizeInput(e.target.value);
              const val = Number.parseInt(e.target.value, 10);
              if (val > 0) setMaxFileSizeKb(val);
            }}
            placeholder={t.toolSettings["passport-photo"].customKb}
            min="10"
            className="flex-1 px-2 py-1 rounded border border-border bg-background text-xs text-foreground placeholder:text-muted-foreground"
          />
          <span className="text-xs text-muted-foreground">KB</span>
        </div>
      </div>

      {/* Spec info bar */}
      <div className="text-[11px] text-muted-foreground space-y-0.5 bg-muted/50 rounded-lg px-3 py-2">
        <p className="font-medium text-foreground">
          {passportDocLabel(t, getCountrySpec(countryCode))}
        </p>
        <p>
          {format(t.toolSettings["passport-photo"].dimensionsSummary, {
            width: docSpec.width,
            height: docSpec.height,
            pxWidth: pxDims.w,
            pxHeight: pxDims.h,
            dpi: docSpec.dpi,
          })}
        </p>
        {maxFileSizeKb > 0 && (
          <p>
            {t.toolSettings["passport-photo"].maxFileSize2} {maxFileSizeKb} KB
          </p>
        )}
      </div>

      {/* Errors */}
      {analyzeError && <p className="text-xs text-destructive-ink">{analyzeError}</p>}
      {generateError && <p className="text-xs text-destructive-ink">{generateError}</p>}
      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {/* Analyze progress */}
      {analyzing && (
        <ProgressCard
          active
          phase="processing"
          label={t.toolSettings["passport-photo"].analyzingFace}
          stage={t.toolSettings["passport-photo"].detectingLandmarksShort}
          percent={50}
          elapsed={0}
        />
      )}

      {/* Generate button */}
      {analyzeResult && !generating && !generateResult && (
        <button
          type="button"
          data-testid="passport-photo-generate"
          onClick={handleGenerate}
          disabled={generating}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          <UserCheck className="h-4 w-4" />
          {t.toolSettings["passport-photo"].generatePassportPhoto}
        </button>
      )}

      {/* Generating progress */}
      {generating && (
        <div className="flex items-center justify-center gap-2 py-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t.toolSettings["passport-photo"].generating}
        </div>
      )}

      {/* Download button */}
      {generateResult && (
        <a
          href={generateResult.downloadUrl}
          download
          onClick={() => claimToolResult("passport-photo", passportPhotoResultKey(generateResult))}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium flex items-center justify-center gap-2 hover:bg-primary/90"
        >
          <Download className="h-4 w-4" />
          {t.toolSettings["passport-photo"].downloadPhoto}
        </a>
      )}
    </div>
  );
}

// ── Preview panel (right side) ────────────────────────────────────

export function PassportPhotoPreview() {
  const { t } = useTranslation();
  const {
    analyzeResult,
    countryCode,
    documentType,
    bgColor,
    dpi,
    customWidthMm,
    customHeightMm,
    adjustX,
    adjustY,
    setAdjustX,
    setAdjustY,
    zoom,
    setZoom,
    analyzing,
    generateResult,
  } = usePassportPhotoStore();

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);

  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; ax: number; ay: number } | null>(null);

  const docSpec = getDocSpec(countryCode, documentType, customWidthMm, customHeightMm, dpi);
  const pxDims = getPixelDimensions(docSpec);

  // Compliance checks
  const complianceChecks = analyzeResult ? runComplianceChecks(analyzeResult.landmarks) : [];
  const complianceText: Record<ComplianceCheckId, { label: string; detail: string }> = {
    faceCentered: {
      label: t.toolSettings["passport-photo"].faceCentered,
      detail: t.toolSettings["passport-photo"].faceCenteredDetail,
    },
    headLevel: {
      label: t.toolSettings["passport-photo"].headLevel,
      detail: t.toolSettings["passport-photo"].headLevelDetail,
    },
    lookingStraight: {
      label: t.toolSettings["passport-photo"].lookingStraight,
      detail: t.toolSettings["passport-photo"].lookingStraightDetail,
    },
    faceSize: {
      label: t.toolSettings["passport-photo"].faceSize,
      detail: t.toolSettings["passport-photo"].faceSizeDetail,
    },
  };

  // Render canvas
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const img = previewImgRef.current;
    const container = containerRef.current;
    if (!canvas || !img || !analyzeResult || !container) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { landmarks, imageWidth, imageHeight } = analyzeResult;

    // Use container width to size the canvas, respecting passport aspect ratio
    const containerWidth = container.clientWidth;
    const containerHeight = container.clientHeight;
    const aspectRatio = docSpec.width / docSpec.height;

    // Calculate the max canvas size that fits in the container with correct aspect ratio
    let canvasDisplayWidth: number;
    let canvasDisplayHeight: number;

    if (containerWidth / containerHeight > aspectRatio) {
      // Container is wider, constrain by height
      canvasDisplayHeight = Math.min(containerHeight - 40, 700);
      canvasDisplayWidth = Math.round(canvasDisplayHeight * aspectRatio);
    } else {
      // Container is taller, constrain by width
      canvasDisplayWidth = Math.min(containerWidth - 40, 600);
      canvasDisplayHeight = Math.round(canvasDisplayWidth / aspectRatio);
    }

    // Canvas always shows exactly what will be downloaded - no zoom distortion
    canvas.width = canvasDisplayWidth;
    canvas.height = canvasDisplayHeight;

    // Fill background
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvasDisplayWidth, canvasDisplayHeight);

    // Compute crop region in original image coords
    const crop = computeCropRegion(docSpec, landmarks, imageWidth, imageHeight, adjustX, adjustY);

    // Map crop region from original image coords to preview image coords
    const scaleX = img.naturalWidth / imageWidth;
    const scaleY = img.naturalHeight / imageHeight;

    // When zoom > 1, show a zoomed-in sub-region for visual inspection.
    // The download always uses the full crop (zoom=1).
    const zoomedW = crop.photoWidthPx / zoom;
    const zoomedH = crop.photoHeightPx / zoom;
    const zoomedLeft = crop.leftX + (crop.photoWidthPx - zoomedW) / 2;
    const zoomedTop = crop.topY + (crop.photoHeightPx - zoomedH) / 2;

    const srcX = zoomedLeft * scaleX;
    const srcY = zoomedTop * scaleY;
    const srcW = zoomedW * scaleX;
    const srcH = zoomedH * scaleY;

    ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, canvasDisplayWidth, canvasDisplayHeight);

    // Compliance overlay
    const checks = runComplianceChecks(landmarks);
    const centerOk = checks[0].pass;
    const levelOk = checks[1].pass;

    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5;

    // Helper: convert original-image coords to canvas coords (zoom-aware)
    const toCanvasY = (origY: number) => ((origY - zoomedTop) / zoomedH) * canvasDisplayHeight;
    const toCanvasX = (origX: number) => ((origX - zoomedLeft) / zoomedW) * canvasDisplayWidth;

    // Center line (vertical) - face centered check
    const centerXCanvas = toCanvasX((landmarks.faceCenterX + adjustX) * imageWidth);
    ctx.strokeStyle = centerOk ? "#f59e0b" : "#ef4444";
    ctx.beginPath();
    ctx.moveTo(centerXCanvas, 0);
    ctx.lineTo(centerXCanvas, canvasDisplayHeight);
    ctx.stroke();

    // Eye-level indicator - line connecting left eye to right eye
    const leftEyeX = toCanvasX((landmarks.leftEye.x + adjustX) * imageWidth);
    const leftEyeY = toCanvasY((landmarks.leftEye.y + adjustY) * imageHeight);
    const rightEyeX = toCanvasX((landmarks.rightEye.x + adjustX) * imageWidth);
    const rightEyeY = toCanvasY((landmarks.rightEye.y + adjustY) * imageHeight);
    ctx.strokeStyle = levelOk ? "#22c55e" : "#ef4444";
    ctx.beginPath();
    ctx.moveTo(leftEyeX, leftEyeY);
    ctx.lineTo(rightEyeX, rightEyeY);
    ctx.stroke();

    ctx.setLineDash([]);
  }, [analyzeResult, docSpec, bgColor, adjustX, adjustY, zoom]);

  // Load preview image when analyzeResult changes
  useEffect(() => {
    if (!analyzeResult?.preview) {
      previewImgRef.current = null;
      return;
    }
    const img = new Image();
    img.onload = () => {
      previewImgRef.current = img;
      renderCanvas();
    };
    img.src = `data:image/png;base64,${analyzeResult.preview}`;
  }, [analyzeResult?.preview, renderCanvas]);

  // Re-render canvas when settings change
  useEffect(() => {
    renderCanvas();
  }, [renderCanvas]);

  // Re-render on container resize
  useEffect(() => {
    const observer = new ResizeObserver(() => renderCanvas());
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [renderCanvas]);

  // Drag to adjust
  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!analyzeResult) return;
      setDragging(true);
      dragStartRef.current = { x: e.clientX, y: e.clientY, ax: adjustX, ay: adjustY };
    },
    [analyzeResult, adjustX, adjustY],
  );

  useEffect(() => {
    if (!dragging) return;

    function handleMouseMove(e: MouseEvent) {
      if (!dragStartRef.current) return;
      const dx = (e.clientX - dragStartRef.current.x) * 0.001;
      const dy = (e.clientY - dragStartRef.current.y) * 0.001;
      setAdjustX(Math.max(-0.3, Math.min(0.3, dragStartRef.current.ax - dx)));
      setAdjustY(Math.max(-0.3, Math.min(0.3, dragStartRef.current.ay - dy)));
    }

    function handleMouseUp() {
      setDragging(false);
      dragStartRef.current = null;
    }

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [dragging, setAdjustX, setAdjustY]);

  // Wheel zoom (visual inspection only, does not affect download)
  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      setZoom(Math.max(0.5, Math.min(5, zoom + (e.deltaY > 0 ? -0.1 : 0.1))));
    },
    [zoom, setZoom],
  );

  // No file / no analysis state
  if (!analyzeResult && !analyzing) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 text-center p-8">
        <div className="w-20 h-20 rounded-2xl bg-muted/50 flex items-center justify-center">
          <UserCheck className="h-10 w-10 text-muted-foreground/40" />
        </div>
        <div>
          <p className="text-sm font-medium text-foreground">
            {t.toolSettings["passport-photo"].uploadPortrait}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {t.toolSettings["passport-photo"].uploadHint}
          </p>
        </div>
      </div>
    );
  }

  // Analyzing state
  if (analyzing) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-4 text-center p-8">
        <Loader2 className="h-10 w-10 text-primary animate-spin" />
        <div>
          <p className="text-sm font-medium text-foreground">
            {t.toolSettings["passport-photo"].analyzingPhoto}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {t.toolSettings["passport-photo"].detectingLandmarks}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="flex flex-col items-center h-full w-full p-4 gap-3">
      {/* Output dimensions */}
      {/* Zoom controls + dimensions */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setZoom(Math.max(0.5, zoom - 0.25))}
          className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          title={t.a11y.zoomOut}
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        <span className="text-xs text-muted-foreground w-12 text-center tabular-nums">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom(Math.min(5, zoom + 0.25))}
          className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          title={t.a11y.zoomIn}
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        {zoom !== 1 && (
          <button
            type="button"
            onClick={() => setZoom(1)}
            className="p-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            title={t.toolSettings["passport-photo"].resetTo100}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
        <span className="text-[10px] text-muted-foreground ms-auto">
          {pxDims.w}x{pxDims.h}px
        </span>
      </div>

      <p className="text-[10px] text-muted-foreground text-center -mt-2">
        {t.toolSettings["passport-photo"].whatYouSee}
      </p>

      {/* Canvas preview */}
      <div className="flex-1 flex items-center justify-center overflow-auto min-h-0 w-full">
        <div className="relative">
          <canvas
            ref={canvasRef}
            className={`rounded-lg border border-border shadow-md ${dragging ? "cursor-grabbing" : "cursor-grab"}`}
            onMouseDown={handleMouseDown}
            onWheel={handleWheel}
          />
          <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between">
            <div className="flex items-center gap-1 bg-black/50 text-white text-[10px] px-2 py-1 rounded-md">
              <Move className="h-3 w-3" />
              {t.toolSettings["passport-photo"].dragToAdjust}
            </div>
            <div className="bg-black/50 text-white text-[10px] px-2 py-1 rounded-md">
              {t.toolSettings["passport-photo"].scrollToZoom}
            </div>
          </div>
        </div>
      </div>

      {/* Compliance checklist */}
      {complianceChecks.length > 0 && (
        <div className="flex flex-wrap items-center gap-4 shrink-0 py-2">
          {complianceChecks.map((check) => (
            <div key={check.id} className="flex items-center gap-1.5 text-xs">
              {check.pass ? (
                <Check className="h-3.5 w-3.5 text-success-ink shrink-0" />
              ) : (
                <X className="h-3.5 w-3.5 text-destructive-ink shrink-0" />
              )}
              <span className={check.pass ? "text-foreground" : "text-destructive-ink"}>
                {complianceText[check.id].label}
              </span>
              {!check.pass && (
                <span className="text-muted-foreground text-[10px]">
                  - {complianceText[check.id].detail}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Generated result notification */}
      {generateResult && (
        <div className="flex items-center gap-2 text-xs text-success-ink bg-emerald-50 dark:bg-emerald-900/20 px-3 py-2 rounded-lg shrink-0">
          <Check className="h-4 w-4" />
          {t.toolSettings["passport-photo"].photoGenerated}
        </div>
      )}
    </div>
  );
}
