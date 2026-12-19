import { constants } from "node:fs";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, sep } from "node:path";
import { isToolInputError, type Modality } from "@snapotter/shared";
import { findNonFiniteNumber } from "../../apps/api/src/lib/non-finite.js";
import { InputValidationError } from "../../apps/api/src/modality/contract.js";
import { inputHandlerForInput } from "../../apps/api/src/modality/input-handler.js";
import type {
  AnyToolRouteConfig,
  ToolProcessInputV2,
} from "../../apps/api/src/routes/tool-factory.js";
import type { GeneratedFixture } from "./generated-fixtures.js";

type InputKind = NonNullable<AnyToolRouteConfig["inputKinds"]>[number];

const EXTENSIONS_BY_KIND: Record<InputKind, ReadonlySet<string>> = {
  image: new Set([
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".gif",
    ".bmp",
    ".tiff",
    ".tif",
    ".avif",
    ".heic",
    ".heif",
    ".svg",
  ]),
  video: new Set([".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".mpg", ".mpeg"]),
  audio: new Set([".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg", ".opus"]),
  subtitle: new Set([".srt", ".vtt", ".ass", ".ssa"]),
};

interface GeneratedInputConfig {
  minInputs?: number;
  inputKinds?: readonly InputKind[];
  /** A route that edits the SVG source opts out of the PNG rasterization. */
  keepSvgVector?: boolean;
}

interface GeneratedPrerequisiteEnvironment {
  cairePath?: string;
  path?: string;
}

/** Only user/input validation failures are safe rejections in generated campaigns. */
export function isExpectedGeneratedRejection(error: unknown): boolean {
  return error instanceof InputValidationError || isToolInputError(error);
}

/** Return a named source-lane prerequisite failure; artifact lanes must provide it. */
export async function findMissingGeneratedPrerequisite(
  toolId: string,
  environment: GeneratedPrerequisiteEnvironment = {
    cairePath: process.env.CAIRE_PATH,
    path: process.env.PATH,
  },
): Promise<string | undefined> {
  if (toolId !== "content-aware-resize") return undefined;

  const command = environment.cairePath ?? "caire";
  const candidates = command.includes(sep)
    ? [command]
    : (environment.path ?? "")
        .split(delimiter)
        .filter(Boolean)
        .map((directory) => join(directory, command));
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      return undefined;
    } catch {
      // Check the next PATH entry.
    }
  }
  return "caire binary is unavailable in this source environment";
}

/**
 * The route answers a case whose settings need an uninstalled optional bundle
 * (smart-crop's face mode) with a 409 before any job runs. runGeneratedTool
 * calls processV2 directly and never meets that check, so generated lanes ask
 * missingBundle themselves: a skip reason in ordinary runs, a failure when the
 * campaign declares its AI features installed.
 */
export function findMissingSettingsBundle(
  config: Pick<AnyToolRouteConfig, "toolId" | "missingBundle">,
  settings: unknown,
  requireAiFeatures: boolean,
): string | undefined {
  const bundleId = config.missingBundle?.(settings);
  if (!bundleId) return undefined;
  if (requireAiFeatures) {
    throw new Error(
      `${config.toolId}: REQUIRE_AI_FEATURES=1 but bundle "${bundleId}" is not installed`,
    );
  }
  return `${config.toolId}: optional bundle "${bundleId}" is not installed for these settings`;
}

/**
 * Build deterministic processV2 inputs from compatible fixture candidates.
 * Mixed-input routes select by position; same-kind multi-input routes use a
 * second distinct fixture when available and otherwise reuse the first.
 */
export async function buildGeneratedProcessInputs(
  fixtures: readonly GeneratedFixture[],
  config: GeneratedInputConfig,
  modality?: Modality,
): Promise<ToolProcessInputV2[]> {
  const requiredInputs = Math.max(config.minInputs ?? 1, config.inputKinds?.length ?? 1);
  const selected: GeneratedFixture[] = [];

  for (let index = 0; index < requiredInputs; index++) {
    const kind = config.inputKinds?.[Math.min(index, config.inputKinds.length - 1)];
    const compatible = kind
      ? fixtures.filter((fixture) => EXTENSIONS_BY_KIND[kind].has(fixture.ext))
      : [...fixtures];
    if (compatible.length === 0) {
      throw new Error(
        `No generated fixture is compatible with input ${index + 1}${kind ? ` (${kind})` : ""}`,
      );
    }
    selected.push(compatible[index % compatible.length]);
  }

  const preparationDir = modality
    ? await mkdtemp(join(tmpdir(), "snapotter-generated-prepare-"))
    : undefined;
  try {
    const inputs: ToolProcessInputV2[] = [];
    for (let index = 0; index < selected.length; index++) {
      const fixture = selected[index];
      let buffer: Buffer = await readFile(join(fixture.dir, fixture.filename));
      let filename = fixture.filename;
      if (modality && preparationDir) {
        const handler = inputHandlerForInput(modality, config.inputKinds, index);
        const prepared = await handler.prepare(buffer, filename, {
          scratchDir: preparationDir,
          // The API route hands optimize-svg the sanitized vector; the
          // generated harness must do the same or the tool gets a PNG and
          // rejects it as IMAGE_UNDECODABLE (#5483).
          keepSvgVector: config.keepSvgVector,
        });
        buffer = prepared.buffer;
        filename = prepared.filename;
      }
      inputs.push({
        buffer,
        filename,
        ref: `generated/${index}-${filename}`,
      });
    }
    return inputs;
  } finally {
    if (preparationDir) await rm(preparationDir, { recursive: true, force: true });
  }
}

/** Execute a generated case through the same resolved processV2 contract as the worker. */
export async function runGeneratedTool(
  config: AnyToolRouteConfig,
  inputs: ToolProcessInputV2[],
  settings: unknown,
  signal: AbortSignal = new AbortController().signal,
): Promise<Buffer> {
  if (!config.processV2) throw new Error(`No processV2 for ${config.toolId}`);
  if (inputs.length === 0) throw new Error(`No generated inputs for ${config.toolId}`);

  // The route rejects a non-finite settings number before the schema sees it
  // (#6265): JSON.parse turns 1e999 into Infinity and an unbounded z.number()
  // accepts that, so this is the one value a request cannot deliver that a
  // schema-derived arbitrary still generates. Generated lanes call processV2
  // directly and skip that parse, so apply the boundary's own helper here
  // instead of letting a tool fail on a case HTTP would have refused (#6291).
  const nonFinitePath = findNonFiniteNumber(settings);
  if (nonFinitePath !== null) {
    throw new InputValidationError(
      "Invalid settings",
      400,
      `${nonFinitePath}: Number must be finite`,
    );
  }

  const scratchDir = await mkdtemp(join(tmpdir(), "snapotter-generated-"));
  try {
    const result = await config.processV2({
      inputs,
      settings,
      scratchDir,
      signal,
      report: () => {},
    });
    if (result.buffer) return result.buffer;
    // Await inside the try block so cleanup cannot remove the scratch tree
    // before the asynchronous read has opened and consumed the output.
    if (result.scratchPath) return await readFile(result.scratchPath);
    throw new Error(`Tool ${config.toolId} returned neither buffer nor scratchPath`);
  } finally {
    await rm(scratchDir, { recursive: true, force: true });
  }
}
