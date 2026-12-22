import type { TranslationKeys } from "@snapotter/shared";
import { format } from "@/lib/format";

type StageKey =
  | "stageDownloadingModel"
  | "stageLoadingModel"
  | "stageSaving"
  | "stageAnalyzing"
  | "stagePreparing"
  | "stageProcessing";

// Matched in order against the English stage lines the API and the Python
// sidecars send, so the more specific phrases come first.
const STAGE_PATTERNS: ReadonlyArray<readonly [RegExp, StageKey]> = [
  [/^downloading\b/i, "stageDownloadingModel"],
  [/^loading\b.*\b(model|colorizer)\b/i, "stageLoadingModel"],
  [/^(saving|writing|encoding|finalizing)\b/i, "stageSaving"],
  [/^(analyzing|detecting|scanning|extracting key points)\b/i, "stageAnalyzing"],
  [
    /^(preparing|preprocessing|opening|reading|loading|initializing|starting|resuming)\b/i,
    "stagePreparing",
  ],
  [/^(extracting\b|processing\W*$)/i, "stageProcessing"],
];

const COUNT = /(\d+)\s*(?:\/|\bof\b)\s*(\d+)/i;

/**
 * Text for a progress stage the server sent. Stages are free-form English, so
 * the English UI shows them as they are. Other languages get the closest
 * translated stage, or nothing: the caller's own label is already translated.
 */
export function serverStageText(
  t: TranslationKeys,
  locale: string,
  stage: string | undefined,
): string | undefined {
  if (!stage || locale === "en") return stage;
  const labels = t.tools.processing;
  const count = COUNT.exec(stage);
  if (count) {
    return format(labels.stageProcessingCount, { current: count[1], total: count[2] });
  }
  const match = STAGE_PATTERNS.find(([pattern]) => pattern.test(stage));
  return match && labels[match[1]];
}

/** Text for a batch frame: which file is being worked on and how far along the batch is. */
export function batchStageText(
  t: TranslationKeys,
  frame: { currentFile?: string; completedFiles: number; totalFiles: number },
): string {
  const labels = t.tools.processing;
  const counts = { current: frame.completedFiles, total: frame.totalFiles };
  return frame.currentFile
    ? format(labels.stageProcessingFile, { name: frame.currentFile, ...counts })
    : format(labels.stageProcessingCount, counts);
}
