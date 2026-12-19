// docker/build-bundle.sh Step 4.7 reinstalls the base OpenCV flavor, and the
// version must come from the manifest's basePackages pin, not a second literal
// (#5431). Runs the real PYOPENCV heredoc with site and subprocess stubbed,
// against a temp manifest and scratch site-packages.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const BUILDER = resolve("docker/build-bundle.sh");

let dir: string;
let scriptCount: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "opencv-flavor-"));
  scriptCount = 0;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function opencvBlock(): string {
  const script = readFileSync(BUILDER, "utf8");
  const match = script.match(/<< 'PYOPENCV'\n([\s\S]*?)\nPYOPENCV\n/);
  if (!match) throw new Error("PYOPENCV heredoc not found in docker/build-bundle.sh");
  return match[1];
}

// Installs fake `site` and `subprocess` modules before the block runs, so
// site.getsitepackages() points at the scratch tree and pip installs are
// recorded instead of executed.
function prelude(sitePackages: string, pipLog: string): string {
  return `import sys, types

_site = types.ModuleType("site")
_site.getsitepackages = lambda: [${JSON.stringify(sitePackages)}]
sys.modules["site"] = _site

class _Result:
    returncode = 0

def _run(argv):
    with open(${JSON.stringify(pipLog)}, "a") as fh:
        fh.write(" ".join(argv) + "\\n")
    return _Result()

_subprocess = types.ModuleType("subprocess")
_subprocess.run = _run
sys.modules["subprocess"] = _subprocess
`;
}

function run(basePackages: string[]) {
  const sitePackages = join(dir, "site-packages");
  // Two flavors so the step's reconcile branch runs at all.
  for (const name of [
    "opencv_python-4.10.0.84.dist-info",
    "opencv_contrib_python-4.10.0.84.dist-info",
  ]) {
    mkdirSync(join(sitePackages, name), { recursive: true });
  }

  const manifest = join(dir, "feature-manifest.json");
  writeFileSync(manifest, JSON.stringify({ basePackages }));
  const pipLog = join(dir, "pip.log");

  const code = opencvBlock().replaceAll("/app/docker/feature-manifest.json", manifest);
  const scriptPath = join(dir, `step47-${scriptCount++}.py`);
  writeFileSync(scriptPath, prelude(sitePackages, pipLog) + code);

  const result = spawnSync("python3", [scriptPath], { encoding: "utf8" });
  const pip = existsSync(pipLog) ? readFileSync(pipLog, "utf8").trim().split("\n") : [];
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`,
    pip: pip.filter(Boolean),
  };
}

describe("build-bundle.sh OpenCV flavor reconciliation", () => {
  it("reinstalls the version pinned in manifest basePackages", () => {
    const r = run(["numpy==1.26.4", "opencv-python-headless==9.9.9.99"]);

    expect(r.status, r.output).toBe(0);
    expect(r.pip.join("\n")).toContain("opencv-python-headless==9.9.9.99");
    expect(r.output).toContain("Restored base opencv-python-headless==9.9.9.99");
  });

  it("fails instead of falling back when basePackages has no opencv-python-headless pin", () => {
    const r = run(["numpy==1.26.4", "Pillow==13.0.0"]);

    expect(r.status).not.toBe(0);
    expect(r.output).toContain("opencv-python-headless");
    expect(r.output).toContain("basePackages");
    expect(r.pip).toEqual([]);
  });
});
