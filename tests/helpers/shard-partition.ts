/**
 * Weight-aware partitioning for `vitest --shard`.
 *
 * Vitest's BaseSequencer shards by SHA1 of the file path, sorted, then sliced
 * into equal FILE COUNTS (see `BaseSequencer.shard`). That is blind to how long
 * a file takes, so the split is effectively a coin toss. Measured on CI run
 * 30206780088 it put the four costliest generated matrix specs in one shard:
 *
 *   shard 1  3m47s   shard 2  5m13s   shard 3  16m04s   shard 4  24m47s
 *
 * The pipeline is gated by the slowest shard, so that cost the whole run ~20
 * minutes of idle. Partitioning by measured cost instead lands every shard near
 * the mean.
 *
 * A spec is never split across shards, so no shard can finish faster than the
 * single costliest file (format-matrix-exotic, ~250s of test time). That is the
 * floor for any shard count, and it only holds if that file starts first:
 * vitest sorts each shard's files after sharding, and its default sort put a
 * ~240s spec 173s into its shard's run (CI run 41043484659, shard 6/8, 415s).
 */

/**
 * Total test time per spec in seconds, averaged over the green PR runs
 * 40986384901, 41043484659, and 41044674435 (2026-10-30). Only the expensive
 * tail is listed; everything else is close enough to the default that ranking
 * it adds no value. Unit specs are listed too since the unit job is sharded.
 *
 * These are load hints, not assertions. A stale number costs balance, never
 * correctness: the partition stays total and disjoint whatever the weights say.
 * Refresh by parsing per-test durations out of the Unit and Integration job logs.
 */
export const FILE_COST_SECONDS: Record<string, number> = {
  "tests/integration/generated/format-matrix-exotic.test.ts": 248,
  "tests/integration/generated/format-matrix-multimodal.test.ts": 246,
  "tests/integration/generated/format-matrix-generated-3.test.ts": 242,
  "tests/integration/generated/format-matrix-expanded.test.ts": 216,
  "tests/integration/generated/format-matrix-generated-1.test.ts": 212,
  "tests/integration/generated/format-matrix-4.test.ts": 197,
  "tests/integration/generated/format-matrix-3.test.ts": 194,
  "tests/integration/generated/format-matrix-comprehensive-3.test.ts": 189,
  "tests/integration/generated/format-matrix-comprehensive-2.test.ts": 179,
  "tests/integration/generated/format-matrix-comprehensive-4.test.ts": 142,
  "tests/integration/generated/format-matrix-2.test.ts": 137,
  "tests/integration/generated/format-matrix-comprehensive-1.test.ts": 129,
  "tests/integration/tools/image/image-enhancement.test.ts": 121,
  "tests/integration/generated/format-matrix-generated-2.test.ts": 120,
  "tests/integration/generated/format-matrix-1.test.ts": 104,
  "tests/integration/generated/settings-pairwise.test.ts": 78,
  "tests/integration/generated/settings-matrix.test.ts": 64,
  "tests/integration/platform/worker-timeout.test.ts": 52,
  "tests/integration/generated/new-formats.test.ts": 52,
  "tests/integration/security/adversarial-coverage-gaps.test.ts": 48,
  "tests/integration/platform/scim.test.ts": 46,
  "tests/integration/platform/redis-consumer-recovery.test.ts": 40,
  "tests/integration/security/hostile-inputs.test.ts": 39,
  "tests/integration/platform/batch.test.ts": 34,
  "tests/integration/tools/image/compress.test.ts": 32,
  "tests/integration/tools/image/collage.test.ts": 30,
  "tests/integration/tools/image/info.test.ts": 29,
  "tests/integration/tools/image/passport-photo.test.ts": 26,
  "tests/integration/platform/auth-edge-cases.test.ts": 26,
  "tests/integration/tools/image/edit-metadata.test.ts": 24,
  "tests/integration/security/adversarial-final-gaps.test.ts": 22,
  "tests/integration/platform/batch-cancel.test.ts": 22,
  "tests/integration/security/adversarial-matrix.test.ts": 20,
  "tests/integration/security/adversarial-extended.test.ts": 20,
  "tests/integration/generated/convert-formats.test.ts": 20,
  "tests/integration/tools/image/beautify.test.ts": 18,
  "tests/integration/tools/compress-presets.test.ts": 18,
  "tests/integration/tools/image/vectorize.test.ts": 16,
  "tests/integration/platform/worker-branches.test.ts": 16,
  "tests/integration/tools/conversion-presets.test.ts": 15,
  "tests/unit/web/automate-import-errors.test.tsx": 61,
  "tests/unit/infra/apt-install-script.test.ts": 28,
  "tests/unit/e2e-harness-contract.test.ts": 26,
  "tests/unit/api/format-decoders.test.ts": 22,
  "tests/unit/api/svg-decompress-sanitize-custom-routes.test.ts": 22,
  "tests/unit/web/automate-page-file-reset.test.tsx": 18,
  "tests/unit/web/features-store.test.ts": 16,
  "tests/unit/features/feature-status.test.ts": 15,
};

/**
 * Total test time per spec in seconds inside the docker test-unit container,
 * summed from the verbose test durations in nightly run 49298660827 (2026-12-14,
 * three shards). The container's cost profile differs enough from host CI that
 * reusing the host weights clustered the heaviest files into shard 2
 * (20m45s / 32m46s / 26m30s): format-matrix-multimodal takes ~657s there
 * against ~246s on host CI. Only entries measured at 4s or more are listed.
 * Refresh from a nightly shard log with the same per-test duration sum.
 */
export const DOCKER_FILE_COST_SECONDS: Record<string, number> = {
  "tests/integration/generated/format-matrix-multimodal.test.ts": 657,
  "tests/integration/generated/settings-matrix.test.ts": 104,
  "tests/integration/generated/format-matrix-comprehensive-2.test.ts": 98,
  "tests/integration/generated/format-matrix-generated-1.test.ts": 85,
  "tests/integration/generated/format-matrix-generated-3.test.ts": 80,
  "tests/integration/generated/format-matrix-expanded.test.ts": 78,
  "tests/integration/generated/format-matrix-3.test.ts": 71,
  "tests/integration/generated/format-matrix-exotic.test.ts": 65,
  "tests/integration/generated/format-matrix-1.test.ts": 64,
  "tests/integration/generated/format-matrix-2.test.ts": 64,
  "tests/integration/generated/format-matrix-generated-2.test.ts": 64,
  "tests/integration/generated/format-matrix-comprehensive-3.test.ts": 60,
  "tests/integration/generated/format-matrix-comprehensive-4.test.ts": 58,
  "tests/integration/tools/image/image-enhancement.test.ts": 55,
  "tests/integration/platform/worker-timeout.test.ts": 51,
  "tests/integration/generated/format-matrix-4.test.ts": 46,
  "tests/integration/platform/redis-consumer-recovery.test.ts": 41,
  "tests/integration/generated/format-matrix-comprehensive-1.test.ts": 33,
  "tests/integration/tools/conversion-presets.test.ts": 29,
  "tests/unit/web/automate-import-errors.test.tsx": 26,
  "tests/integration/platform/scim.test.ts": 25,
  "tests/integration/security/hostile-inputs.test.ts": 25,
  "tests/unit/infra/apt-install-script.test.ts": 24,
  "tests/integration/generated/new-formats.test.ts": 21,
  "tests/integration/platform/batch-cancel.test.ts": 21,
  "tests/integration/security/adversarial-coverage-gaps.test.ts": 21,
  "tests/integration/generated/settings-pairwise.test.ts": 19,
  "tests/integration/tools/image/collage.test.ts": 17,
  "tests/unit/web/features-store.test.ts": 16,
  "tests/integration/platform/auth-edge-cases.test.ts": 14,
  "tests/integration/platform/batch.test.ts": 14,
  "tests/integration/tools/lean-ffmpeg-encoders.test.ts": 14,
  "tests/unit/security/embedded-mode.test.ts": 14,
  "tests/integration/platform/worker-branches.test.ts": 13,
  "tests/unit/web/analytics-posthog-optout-retry.test.ts": 13,
  "tests/integration/platform/progress-stream-access.test.ts": 12,
  "tests/integration/generated/convert-formats.test.ts": 11,
  "tests/integration/platform/single-tool-cancel.test.ts": 11,
  "tests/unit/scripts/cli-entry-guard.test.ts": 11,
  "tests/integration/security/adversarial-matrix.test.ts": 10,
  "tests/integration/tools/image/passport-photo.test.ts": 10,
  "tests/unit/api/optimize-svg.test.ts": 10,
  "tests/unit/e2e-harness-contract.test.ts": 10,
  "tests/integration/security/adversarial-final-gaps.test.ts": 9,
  "tests/integration/tools/image/compress.test.ts": 9,
  "tests/unit/api/openapi-i18n.test.ts": 9,
  "tests/unit/web/sign-pdf-store-reporting.test.tsx": 9,
  "tests/integration/fixtures/video-depth.test.ts": 8,
  "tests/integration/tools/document/ocr-pdf-searchable.test.ts": 8,
  "tests/integration/tools/image/edit-metadata.test.ts": 8,
  "tests/unit/ai/bridge.test.ts": 8,
  "tests/unit/web/settings-api-errors.test.tsx": 8,
  "tests/integration/platform/api.test.ts": 7,
  "tests/integration/tools/compress-presets.test.ts": 7,
  "tests/integration/tools/image/beautify.test.ts": 7,
  "tests/integration/tools/image/svg-to-raster.test.ts": 7,
  "tests/integration/tools/image/vectorize.test.ts": 7,
  "tests/integration/tools/video/compress-video.test.ts": 7,
  "tests/unit/landing/tool-search.test.ts": 7,
  "tests/unit/web/analytics-posthog-optout-gate.test.ts": 7,
  "tests/unit/web/analytics-posthog-optout-queued.test.ts": 7,
  "tests/unit/web/own-parse-tools-result-reporting.test.tsx": 7,
  "tests/integration/platform/docs-i18n.test.ts": 6,
  "tests/integration/platform/engine-unavailable-reporting.test.ts": 6,
  "tests/integration/platform/mfa-race.test.ts": 6,
  "tests/integration/platform/oidc-callback-coverage.test.ts": 6,
  "tests/integration/security/adversarial-extended.test.ts": 6,
  "tests/integration/tools/document/epub-convert.test.ts": 6,
  "tests/integration/tools/image/favicon.test.ts": 6,
  "tests/unit/api/animated-round-trip.test.ts": 6,
  "tests/unit/api/bulk-rename-rejects-non-images.test.ts": 6,
  "tests/unit/api/decoder-tmpdir-write-faults.test.ts": 6,
  "tests/unit/web/automate-page-file-reset.test.tsx": 6,
  "tests/unit/web/intake-guard-actions.test.tsx": 6,
  "packages/image-engine/tests/compress-channels-adjust.test.ts": 5,
  "tests/integration/generated/format-matrix-ai.test.ts": 5,
  "tests/integration/platform/feature-import.test.ts": 5,
  "tests/integration/platform/pipeline-edge-cases.test.ts": 5,
  "tests/integration/tools/image/ocr.test.ts": 5,
  "tests/unit/api/generate-preview.test.ts": 5,
  "tests/unit/api/s3-error-classification.test.ts": 5,
  "tests/unit/api/svg-decompress-sanitize-custom-routes.test.ts": 5,
  "tests/unit/docs/subtitle-format-i18n-sync.test.ts": 5,
  "tests/unit/image-engine/operations.test.ts": 5,
  "tests/integration/fixtures/image-depth.test.ts": 4,
  "tests/integration/platform/feature-install-queue.test.ts": 4,
  "tests/integration/platform/mfa-password-change.test.ts": 4,
  "tests/integration/platform/preview-encode-limits.test.ts": 4,
  "tests/integration/tools/document/compress-pdf.test.ts": 4,
  "tests/integration/tools/document/pdf-to-text.test.ts": 4,
  "tests/integration/tools/image/border.test.ts": 4,
  "tests/integration/tools/image/compare.test.ts": 4,
  "tests/integration/tools/image/find-duplicates.test.ts": 4,
  "tests/integration/tools/image/image-to-pdf.test.ts": 4,
  "tests/integration/tools/image/sharpening.test.ts": 4,
  "tests/integration/tools/image/split.test.ts": 4,
  "tests/integration/tools/video/stabilize-video.test.ts": 4,
  "tests/unit/ai/noise-removal.test.ts": 4,
  "tests/unit/ai/restoration.test.ts": 4,
  "tests/unit/api/format-decoders.test.ts": 4,
  "tests/unit/docs/target-size-mode-docs.test.ts": 4,
  "tests/unit/features/install-feature-prebuilt.test.ts": 4,
  "tests/unit/infra/doc-binaries-action.test.ts": 4,
  "tests/unit/web/analytics-posthog-app-version.test.ts": 4,
  "tests/unit/web/failed-answer-message-sites.test.tsx": 4,
  "tests/unit/web/panel-failed-answer-message.test.tsx": 4,
  "tests/unit/web/pdf-to-image-preview-failure.test.tsx": 4,
};

/** Which measured workload a partition is for. */
export type CostProfile = "host" | "docker";

const COST_TABLES: Record<CostProfile, Record<string, number>> = {
  host: FILE_COST_SECONDS,
  docker: DOCKER_FILE_COST_SECONDS,
};

/** Median-ish cost of an unlisted spec. Most sit well under a second. */
const DEFAULT_COST_SECONDS = 2;

/**
 * Reduce an absolute moduleId, a leading-slash path, or an already-relative
 * path down to the repo-relative form used as the cost-table key.
 */
function normalize(file: string): string {
  const posix = file.replace(/\\/g, "/");
  const pkg = posix.match(/packages\/[^/]+\/tests\//);
  if (pkg?.index !== undefined) return posix.slice(pkg.index);
  const idx = posix.indexOf("tests/");
  return idx === -1 ? posix.replace(/^\/+/, "") : posix.slice(idx);
}

export function costOf(file: string, profile: CostProfile = "host"): number {
  return COST_TABLES[profile][normalize(file)] ?? DEFAULT_COST_SECONDS;
}

/** Costliest first, ties broken on path so every process agrees on the order. */
export function compareHeaviestFirst(a: string, b: string, profile: CostProfile = "host"): number {
  const byCost = costOf(b, profile) - costOf(a, profile);
  if (byCost !== 0) return byCost;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Longest-processing-time-first greedy bin packing: heaviest spec first, each
 * one onto whichever bin is currently lightest.
 *
 * Every shard runs this in its own vitest process and then keeps only its own
 * bin, so the result has to be identical everywhere. It is: the input is sorted
 * before packing, and ties break on path, so filesystem enumeration order
 * cannot change the answer.
 */
export function partitionByCost(
  files: string[],
  count: number,
  profile: CostProfile = "host",
): string[][] {
  if (count <= 0) return [];

  const bins: string[][] = Array.from({ length: count }, () => []);
  const loads: number[] = new Array(count).fill(0);

  const heaviestFirst = [...files].sort((a, b) => compareHeaviestFirst(a, b, profile));

  for (const file of heaviestFirst) {
    let lightest = 0;
    for (let i = 1; i < count; i++) {
      if (loads[i] < loads[lightest]) lightest = i;
    }
    bins[lightest].push(file);
    loads[lightest] += costOf(file, profile);
  }

  return bins;
}
