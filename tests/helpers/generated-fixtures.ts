import { existsSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import { fixtureDir } from "../fixtures/index.js";

export interface GeneratedFixture {
  dir: string;
  filename: string;
  ext: string;
}

type ToolInputs = { id?: string; acceptedInputs: readonly string[] };

const POSITIVE_CONTROL_FIXTURE: Readonly<Record<string, string>> = {
  "chart-maker": "tiny.csv",
  "extract-subtitles": "tiny-subs.mkv",
  // These PDF tools refuse a PDF without the thing they work on (a form field,
  // an embedded image, a ruled table), and the first PDF in the pool has none,
  // so the pairwise and fuzz campaigns never reached an accepted run (#5821).
  "fill-pdf-form": "form-acroform.pdf",
  "extract-pdf-images": "pdf-with-images.pdf",
  "pdf-to-excel": "ruled-table.pdf",
};

// The format matrix's fixtures are all still images. A tool listed here
// refuses a still image, so it gets one extra input it accepts (#4930).
const FORMAT_MATRIX_POSITIVE_CONTROL: Readonly<Record<string, string>> = {
  "remove-gif-background": join(fixtureDir.image.valid, "animated.gif"),
  // A blank or solid fixture has no ink to trim, so the signature tool rejects
  // it. This scan has dark text on white and exercises a real accepted run.
  "signature-for-forms": join(fixtureDir.image.valid, "ocr-clean.png"),
};

export function formatMatrixPositiveControl(toolId: string): string | undefined {
  return FORMAT_MATRIX_POSITIVE_CONTROL[toolId];
}

export function generatedFixtureDirectories(): string[] {
  return [
    fixtureDir.image.formats,
    fixtureDir.image.valid,
    fixtureDir.video.formats,
    fixtureDir.video.valid,
    fixtureDir.audio.formats,
    fixtureDir.audio.valid,
    fixtureDir.document.formats,
    fixtureDir.document.valid,
    fixtureDir.document.edge,
    fixtureDir.data,
  ];
}

export function buildGeneratedFixtureIndex(
  directories: readonly string[],
): Map<string, GeneratedFixture[]> {
  const index = new Map<string, GeneratedFixture[]>();
  for (const dir of directories) {
    if (!existsSync(dir)) continue;
    for (const filename of readdirSync(dir)
      .filter((entry) => !entry.startsWith("."))
      .sort((left, right) => left.localeCompare(right))) {
      const ext = extname(filename).toLowerCase();
      if (!ext) continue;
      const fixture = { dir, filename, ext };
      const fixtures = index.get(ext);
      if (fixtures) fixtures.push(fixture);
      else index.set(ext, [fixture]);
    }
  }
  return index;
}

export function selectFixturesForTool(
  index: ReadonlyMap<string, GeneratedFixture[]>,
  tool: ToolInputs,
): GeneratedFixture[] {
  const fixtures =
    tool.acceptedInputs.length === 0
      ? [...index.values()].flat()
      : tool.acceptedInputs.flatMap((extension) => index.get(extension.toLowerCase()) ?? []);
  const preferredFilename = tool.id ? POSITIVE_CONTROL_FIXTURE[tool.id] : undefined;
  if (!preferredFilename) return fixtures;
  const preferredIndex = fixtures.findIndex((fixture) => fixture.filename === preferredFilename);
  if (preferredIndex <= 0) return fixtures;
  return [
    fixtures[preferredIndex],
    ...fixtures.slice(0, preferredIndex),
    ...fixtures.slice(preferredIndex + 1),
  ];
}
