export const DEFAULT_GENERATED_JOB_TIMEOUT_MS = 120_000;

// Tools whose own deadline is longer than the default wait. content-aware-resize
// carves seams one at a time over the whole frame: the matrix default of width
// 50 on the 8 MP sample.dng takes about 67 s on a fast host and more on a shared
// runner, and its documented deadline is CONTENT_AWARE_TIMEOUT_S_PER_MP (20 in
// the CI lanes) x source MP. Waiting less than that fails a healthy job (#6295).
const GENERATED_JOB_TIMEOUT_MS_BY_TOOL: Readonly<Record<string, number>> = {
  "content-aware-resize": 300_000,
};

/** How long a generated-matrix case waits for an accepted job of this tool. */
export function generatedJobTimeoutMs(toolId: string): number {
  return GENERATED_JOB_TIMEOUT_MS_BY_TOOL[toolId] ?? DEFAULT_GENERATED_JOB_TIMEOUT_MS;
}
