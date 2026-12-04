import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

const root = process.cwd();
const runtimeVerifier = readFileSync(
  path.resolve(root, "docker/verify-model-bundle-runtime.sh"),
  "utf8",
);
const bundleVerifier = readFileSync(path.resolve(root, "docker/verify-bundle.sh"), "utf8");

/** The body of a top-level bash function, without its closing brace. */
function bashFunction(source: string, name: string): string {
  const start = source.indexOf(`${name}() {`);
  if (start < 0) throw new Error(`docker script has no ${name}()`);
  const end = source.indexOf("\n}\n", start);
  if (end < 0) throw new Error(`${name}() is not closed`);
  return source.slice(start, end);
}

/** The Python heredoc a bash function feeds to run_python. */
function heredoc(fn: string): string {
  const marker = "<<'PY'";
  const start = fn.indexOf(marker);
  if (start < 0) throw new Error("function has no Python heredoc");
  const bodyStart = fn.indexOf("\n", start) + 1;
  const bodyEnd = fn.indexOf("\nPY", bodyStart);
  if (bodyEnd < 0) throw new Error("Python heredoc is not closed");
  return fn.slice(bodyStart, bodyEnd);
}

interface OracleRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Run an embedded oracle with a stub PIL so the threshold logic can be exercised
 * without the bundle image or a model. `stub` is Python source prepended to the
 * wrapper; it may define the fake PIL module and other state.
 */
function runOracle(oracle: string, argv: string[], stub = ""): OracleRun {
  const dir = mkdtempSync(path.join(tmpdir(), "bundle-oracle-"));
  try {
    const oraclePath = path.join(dir, "oracle.py");
    const wrapperPath = path.join(dir, "run.py");
    writeFileSync(oraclePath, oracle);
    writeFileSync(
      wrapperPath,
      [
        "import runpy",
        "import sys",
        stub,
        `sys.argv = ${JSON.stringify(["-", ...argv])}`,
        `runpy.run_path(${JSON.stringify(oraclePath)}, run_name="__main__")`,
        "",
      ].join("\n"),
    );
    const result = spawnSync(pythonBin ?? "python3", [wrapperPath], { encoding: "utf8" });
    return {
      status: result.status,
      stdout: result.stdout ?? "",
      stderr: result.stderr ?? "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const FAKE_PIL = `
import types

class FakeAlpha:
    def __init__(self, values, width, height):
        self.values = values
        self.width = width
        self.height = height

    def getextrema(self):
        return (min(self.values), max(self.values))

    def getdata(self):
        return iter(self.values)

class FakeImage:
    def __init__(self, values, width, height):
        self.size = (width, height)
        self.alpha = FakeAlpha(values, width, height)

    def convert(self, mode):
        return self

    def getchannel(self, name):
        return self.alpha

class FakeImageModule:
    @staticmethod
    def open(path):
        return FakeImage(ALPHA, len(ALPHA), 1)

pil = types.ModuleType("PIL")
pil.Image = FakeImageModule
sys.modules["PIL"] = pil
`;

function alphaCase(values: number[]): string {
  return `ALPHA = ${JSON.stringify(values)}\n${FAKE_PIL}`;
}

describe("bundle runtime oracles", () => {
  const backgroundOracle = heredoc(bashFunction(runtimeVerifier, "oracle_background_removal"));
  const faceOracle = heredoc(bashFunction(runtimeVerifier, "oracle_face_detection"));
  const faceSmoke = bashFunction(bundleVerifier, "smoke_face_detection");

  it("runs background removal on a subject fixture instead of a flat image", () => {
    const fn = bashFunction(runtimeVerifier, "oracle_background_removal");

    expect(fn).toContain("/fixtures/image/valid/portrait-color.jpg");
    expect(fn).not.toContain("/fixtures/image/valid/test-200x150.png");
    expect(existsSync(path.resolve(root, "tests/fixtures/image/valid/portrait-color.jpg"))).toBe(
      true,
    );
  });

  it("pins the background-removal fractions to a conservative 10%-90% window", () => {
    expect(backgroundOracle).toContain("0.10 <=");
    expect(backgroundOracle).toContain("<= 0.90");
    expect(backgroundOracle).toContain("transparent");
    expect(backgroundOracle).toContain("opaque");
  });

  it("uses a face fixture and requires at least one face in both checks", () => {
    const faceFn = bashFunction(runtimeVerifier, "oracle_face_detection");
    expect(faceFn).toContain("/fixtures/image/valid/multi-face.webp");
    expect(faceOracle).toContain("facesDetected");
    expect(faceOracle).toContain("< 1");
    expect(existsSync(path.resolve(root, "tests/fixtures/image/valid/multi-face.webp"))).toBe(true);

    // The smoke test must read the JSON count, not stop at an output file.
    expect(faceSmoke).toContain("/fixtures/image/valid/multi-face.webp");
    expect(faceSmoke).toContain("facesDetected");
    expect(faceSmoke).toContain("json.load");
  });

  describe.skipIf(!hasPython)("embedded oracle logic", () => {
    it("accepts a partial cutout and rejects fully transparent/opaque outputs", () => {
      const cases: Array<[number[], boolean]> = [
        [[0, 0, 0, 0, 0, 255, 255, 255, 255, 255], true],
        [[0, 255, 255, 255, 255, 255, 255, 255, 255, 255], true], // 10% transparent
        [[0, 0, 0, 0, 0, 0, 0, 0, 0, 255], true], // 90% transparent
        [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0], false], // fully transparent
        [[255, 255, 255, 255, 255, 255, 255, 255, 255, 255], false], // fully opaque
        [[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255], false], // 95% transparent
      ];

      for (const [values, wantPass] of cases) {
        const run = runOracle(backgroundOracle, ["/tmp/out.png"], alphaCase(values));
        expect(run.status === 0, `${JSON.stringify(values)}: ${run.stderr}`).toBe(wantPass);
      }
    }, 30_000);

    it("rejects a result that reports no face and accepts one or more", () => {
      const cases: Array<[Record<string, unknown>, boolean]> = [
        [{ success: true, facesDetected: 1 }, true],
        [{ success: true, facesDetected: 2 }, true],
        [{ success: true, facesDetected: 0 }, false],
        [{ success: false, facesDetected: 1 }, false],
        [{ success: true, facesDetected: -1 }, false],
        [{ success: true }, false],
      ];

      const dir = mkdtempSync(path.join(tmpdir(), "bundle-faces-"));
      try {
        cases.forEach(([payload, wantPass], index) => {
          const jsonPath = path.join(dir, `faces-${index}.json`);
          writeFileSync(jsonPath, `${JSON.stringify({ progress: 50, stage: "Found" })}\n`);
          writeFileSync(jsonPath, `${JSON.stringify(payload)}\n`, { flag: "a" });
          const run = runOracle(faceOracle, [jsonPath]);
          expect(run.status === 0, `${JSON.stringify(payload)}: ${run.stderr}`).toBe(wantPass);
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }, 30_000);
  });
});
