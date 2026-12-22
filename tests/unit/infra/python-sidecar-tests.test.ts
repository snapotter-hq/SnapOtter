import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";

/**
 * #1630: packages/ai/python/tests had 21 test modules and CI ran two of them,
 * each through a Vitest wrapper that named it. A change that broke the
 * dispatcher gate, the offline guard, the installer's resume/reconcile logic,
 * the progress heartbeat or tracing merged green because nothing invoked the
 * rest. The Python sidecar job now runs the directory with pytest, which
 * collects the unittest-style modules too, so a new module is covered without
 * editing the workflow. These assertions keep it that way, and keep a gate on
 * an optional module from turning into a silent skip.
 */

const root = join(import.meta.dirname, "../../..");
const testsDir = join(root, "packages", "ai", "python", "tests");

interface Step {
  name?: string;
  env?: Record<string, string>;
  run?: string;
}

interface Job {
  name?: string;
  if?: string;
  needs?: string | string[];
  steps?: Step[];
}

interface Workflow {
  jobs: Record<string, Job>;
}

const ci = load(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")) as Workflow;
const job = ci.jobs["ai-sidecar-python"];
const script = (job?.steps ?? []).map((step) => step.run ?? "").join("\n");

function testModules(): string[] {
  return readdirSync(testsDir)
    .filter((file) => /^test_.*\.py$/.test(file))
    .sort();
}

function read(file: string): string {
  return readFileSync(join(testsDir, file), "utf8");
}

/** The `name==version` pins of every requirement in `source`, extras stripped. */
function pipPins(source: string): Map<string, string> {
  const pins = new Map<string, string>();
  for (const [, name, version] of source.matchAll(
    /\b([A-Za-z][\w.-]*)(?:\[[^\]\n]*\])?==([0-9][0-9.]*)/g,
  )) {
    pins.set((name as string).toLowerCase(), version as string);
  }
  return pins;
}

function productionPins(): Map<string, string> {
  return pipPins(readFileSync(join(root, "docker", "Dockerfile"), "utf8"));
}

/** The modules a test file gates on with `pytest.importorskip("...")`. */
function optionalImports(source: string): string[] {
  return [...source.matchAll(/pytest\.importorskip\(\s*"([^"]+)"/g)].map(
    (match) => match[1] as string,
  );
}

// importorskip names the module, pip names the distribution. A gate on a
// module with no entry here fails the second test, so a new optional suite
// has to bring its dependency into the job rather than skip everywhere.
const PROVIDER: Record<string, string> = {
  PIL: "Pillow",
  "PIL.Image": "Pillow",
  cv2: "opencv-python-headless",
  "huggingface_hub.utils.tqdm": "huggingface-hub",
  fitz: "PyMuPDF",
  numpy: "numpy",
  pyhanko: "pyHanko",
  pymupdf: "PyMuPDF",
};

describe("Python sidecar test coverage (#1630)", () => {
  it("runs the whole test directory, so a new module needs no workflow change", () => {
    expect(job, "ci.yml needs an ai-sidecar-python job").toBeDefined();
    expect(script).toMatch(/python -m pytest packages\/ai\/python\/tests(\s|$)/);
    // A file list, -k or --ignore would quietly drop modules, which is how
    // most of this directory ran nowhere before #1630.
    expect(script).not.toContain("/tests/test_");
    expect(script).not.toMatch(/(?:^|\s)(?:-k|--deselect|--ignore|--co)(?:\s|=)/);
  });

  it("is gated on the AI Python path filter and fails on a missing optional module", () => {
    expect(job?.if).toBe("needs.changes.outputs.aipython == 'true'");
    expect([job?.needs ?? []].flat()).toContain("changes");
    const runStep = (job?.steps ?? []).find((step) => (step.run ?? "").includes("-m pytest"));
    expect(runStep?.env?.REQUIRE_PYTHON_TEST_DEPS).toBe("1");
  });

  it("installs pytest from the shared requirements-test.txt", () => {
    expect(script).toContain("-r packages/ai/python/requirements-test.txt");
    const requirements = readFileSync(
      join(root, "packages", "ai", "python", "requirements-test.txt"),
      "utf8",
    );
    expect(requirements).toMatch(/^pytest==\d+\.\d+\.\d+$/m);
  });

  it("reports one stable context for the main ruleset, passing on a filtered skip", () => {
    const gate = ci.jobs["ai-sidecar-python-result"];
    expect(gate?.name).toBe("Python sidecar");
    expect([gate?.needs ?? []].flat().sort()).toEqual(["ai-sidecar-python", "changes"]);
    expect(gate?.if).toBe("always()");
    // A skip must pass the gate, or a PR that does not touch the AI Python
    // waits forever on a check that never runs.
    const check = (gate?.steps ?? []).map((step) => step.run ?? "").join("\n");
    expect(check).toContain("success | skipped");
  });

  it("installs every module a suite gates on, at the production pin", () => {
    const gated = new Set(testModules().flatMap((file) => optionalImports(read(file))));
    expect(gated.size).toBeGreaterThan(0);

    const jobPins = pipPins(script);
    const production = productionPins();
    for (const module of gated) {
      const pkg = PROVIDER[module];
      expect(pkg, `map ${module} to a distribution in PROVIDER and the CI job`).toBeDefined();
      const pin = jobPins.get((pkg as string).toLowerCase());
      expect(pin, `the Python sidecar job should install ${pkg}`).toBeDefined();
      expect(pin, `${pkg} in ci.yml vs docker/Dockerfile`).toBe(
        production.get((pkg as string).toLowerCase()),
      );
    }
  });

  it("declares a test pytest collects in every module", () => {
    const modules = testModules();
    expect(modules.length).toBeGreaterThan(0);
    const uncollectable = modules.filter((file) => {
      const source = read(file);
      // A module-level function, a pytest class, or a unittest case. A module
      // that only defines helpers collects zero items and still reports green.
      return (
        !/^(?:async\s+)?def test_/m.test(source) &&
        !/^class Test/m.test(source) &&
        !/unittest\.TestCase/.test(source)
      );
    });
    expect(uncollectable).toEqual([]);
  });
});
