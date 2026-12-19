import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { pythonBin } from "../../helpers/python-gate.js";

const root = process.cwd();

function read(path: string): string {
  return readFileSync(resolve(root, path), "utf8");
}

/** Dockerfile.test's runner stage: everything after the last FROM, comments dropped. */
function runnerStage(): string {
  const source = read("docker/Dockerfile.test");
  return dropComments(source.slice(source.lastIndexOf("\nFROM ")));
}

/** The environment entries of docker-compose.test.yml's test-unit service, comments dropped. */
function testUnitEnvironment(): string {
  const compose = read("docker/docker-compose.test.yml");
  const service = compose.slice(
    compose.indexOf("  test-unit:\n"),
    compose.indexOf("  test-e2e:\n"),
  );
  return dropComments(
    service.slice(service.indexOf("    environment:\n"), service.indexOf("    depends_on:\n")),
  );
}

function dropComments(source: string): string {
  return source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");
}

/** The `name==version` pins of every `<pip> install` in `script`, each read up to its next `&&`. */
function pipPins(script: string, pip: string): Map<string, string> {
  const pins = new Map<string, string>();
  for (let start = script.indexOf(`${pip} install`); start !== -1; ) {
    const end = script.indexOf("&&", start);
    const command = script.slice(start, end === -1 ? undefined : end);
    for (const [, name, version] of command.matchAll(/([A-Za-z][\w.-]*)==([0-9][0-9.]*)/g)) {
      pins.set(name as string, version as string);
    }
    start = script.indexOf(`${pip} install`, start + 1);
  }
  return pins;
}

/** The production image's /opt/venv pins. */
function productionPins(): Map<string, string> {
  return pipPins(dropComments(read("docker/Dockerfile")), "/opt/venv/bin/pip");
}

interface WorkflowStep {
  env?: Record<string, string>;
  run?: string;
  uses?: string;
}

function nightlyJobSteps(job: string): WorkflowStep[] {
  const nightly = load(read(".github/workflows/nightly.yml")) as {
    jobs: Record<string, { steps?: WorkflowStep[] }>;
  };
  return nightly.jobs[job]?.steps ?? [];
}

function integrationSteps(): WorkflowStep[] {
  const ci = load(read(".github/workflows/ci.yml")) as {
    jobs: Record<string, { steps?: WorkflowStep[] }>;
  };
  return ci.jobs["test-integration"]?.steps ?? [];
}

const GUARD_FILE = "tests/unit/infra/test-image-python-modules.test.ts";

// Production Python modules whose integration suites tests/helpers/python-gate.ts
// skips when it can't import them. The Docker test image, the PR Integration
// shards and both nightly integration lanes install them, against the versions
// users actually get (#1610, #1612, #1174, #4444, #6088).
interface GatedModule {
  pkg: string;
  module: string;
  require: string;
  /** The import the suite's own gate runs. Defaults to a bare `import <module>`. */
  probe?: string;
}

const GATED_MODULES: readonly GatedModule[] = [
  { pkg: "PyMuPDF", module: "fitz", require: "REQUIRE_PYTHON_FITZ" },
  { pkg: "pikepdf", module: "pikepdf", require: "REQUIRE_PYTHON_PIKEPDF" },
  { pkg: "pdf2docx", module: "pdf2docx", require: "REQUIRE_PYTHON_PDF2DOCX" },
  // The doc suites gate WeasyPrint on weasyprint.urls.URLFetcher as well as the
  // package: an old build imports fine and then fails every conversion
  // (#5077).
  {
    pkg: "weasyprint",
    module: "weasyprint",
    require: "REQUIRE_PYTHON_WEASYPRINT",
    probe: "from weasyprint import HTML\nfrom weasyprint.urls import URLFetcher",
  },
  { pkg: "markdown", module: "markdown", require: "REQUIRE_PYTHON_MARKDOWN" },
  {
    pkg: "msoffcrypto-tool",
    module: "msoffcrypto",
    require: "REQUIRE_PYTHON_MSOFFCRYPTO",
  },
];

// Both nightly integration lanes: extended-matrix sets FUZZ and FULL_MATRIX,
// coverage-report runs the whole suite under coverage. A lane that stops
// installing a module still reports green while its suites skip (#6088).
const NIGHTLY_INTEGRATION_JOBS = ["extended-matrix", "coverage-report"] as const;

describe("Docker test image Python modules", () => {
  const testVenvPins = () => pipPins(runnerStage(), "/app/.venv/bin/pip");

  it("installs every gated module into the repo-root venv the tests and the bridge look in", () => {
    // python-gate.ts and the sidecar bridge fall back to <repo>/.venv (WORKDIR
    // /app here) before the system python3, which has none of these. Checked in
    // the runner stage, since a venv built in the libheif builder stage is thrown away.
    const stage = runnerStage();
    expect(stage).toMatch(/^WORKDIR \/app$/m);
    expect(stage).toMatch(/python3 -m venv \/app\/\.venv(\s|$)/);
    const pins = testVenvPins();
    for (const { pkg } of GATED_MODULES) {
      expect(pins.has(pkg), `Dockerfile.test should pip install ${pkg} into /app/.venv`).toBe(true);
    }
  });

  it("pins the same versions as the production image", () => {
    const pins = testVenvPins();
    const production = productionPins();
    expect(pins.size).toBeGreaterThan(0);
    for (const [name, version] of pins) {
      expect(version, `${name} in Dockerfile.test vs docker/Dockerfile`).toBe(production.get(name));
    }
  });

  it("fails the build when a gated module won't import", () => {
    const check = runnerStage().match(/\/app\/\.venv\/bin\/python -c "import ([^"]+)"/);
    expect(check, "Dockerfile.test should import-check the venv").not.toBeNull();
    const imported = (check?.[1] ?? "").split(",").map((name) => name.trim());
    for (const { module } of GATED_MODULES) expect(imported).toContain(module);
  });

  it("stays off the venv paths the API treats as the AI environment", () => {
    // The API reads /opt/venv as the baked base it reseeds AI venvs from and
    // PYTHON_VENV_PATH as the venv bundle installs write into. Using either
    // would change what the feature install and reset tests see, and
    // PYTHON_VENV_PATH would also send the gate past /app/.venv.
    const stage = runnerStage();
    expect(stage).not.toMatch(/PYTHON_VENV_PATH/);
    expect(stage).not.toMatch(/\/opt\/venv/);
    expect(testUnitEnvironment()).not.toMatch(/PYTHON_VENV_PATH/);
  });

  it("makes the Docker lane fail rather than skip when a gated module can't be found", () => {
    const environment = testUnitEnvironment();
    for (const { require } of GATED_MODULES) {
      expect(environment).toMatch(new RegExp(`^\\s+- ${require}=1$`, "m"));
    }
  });

  it("keeps a host venv out of the build context", () => {
    const ignored = read("docker/Dockerfile.test.dockerignore").split("\n");
    expect(ignored).toContain(".venv");
  });
});

// Two nightly lanes run integration files, and whichever module a lane forgets
// turns its suites into green skips (#1612, #6088). Cover both jobs from one
// place so neither can drift.
describe.each(NIGHTLY_INTEGRATION_JOBS)("nightly %s lane Python modules", (job) => {
  const steps = () => nightlyJobSteps(job);
  const venvPins = () =>
    pipPins(
      steps()
        .map((step) => step.run ?? "")
        .join("\n"),
      ".venv/bin/pip",
    );

  it("installs every gated module into the repo-root .venv at the production pins", () => {
    expect(steps().some((step) => /python3? -m venv \.venv(\s|$)/.test(step.run ?? ""))).toBe(true);
    const pins = venvPins();
    for (const { pkg } of GATED_MODULES) {
      expect(pins.has(pkg), `${job} should pip install ${pkg} into .venv`).toBe(true);
    }
    const production = productionPins();
    for (const [name, version] of pins) {
      expect(version, `${name} in nightly.yml vs docker/Dockerfile`).toBe(production.get(name));
    }
  });

  it("fails the lane when a gated module won't import", () => {
    const install = steps().find((step) => /\.venv\/bin\/pip install/.test(step.run ?? ""));
    const check = (install?.run ?? "").match(/\.venv\/bin\/python -c "import ([^"]+)"/);
    expect(check, `${job} should import-check the venv`).not.toBeNull();
    const imported = (check?.[1] ?? "").split(",").map((name) => name.trim());
    for (const { module } of GATED_MODULES) expect(imported).toContain(module);
  });

  it("proves the gate opened before the integration run, with every REQUIRE_* set", () => {
    // These lanes only run integration files, so this guard file would never
    // see their REQUIRE_* variables unless they run it on its own.
    const install = steps().findIndex((step) => /\.venv\/bin\/pip install/.test(step.run ?? ""));
    const guard = steps().findIndex((step) => (step.run ?? "").includes(GUARD_FILE));
    const integration = steps().findIndex((step) =>
      /vitest run .*tests\/integration\//.test(step.run ?? ""),
    );
    expect(install).toBeGreaterThanOrEqual(0);
    expect(guard).toBeGreaterThan(install);
    expect(integration).toBeGreaterThan(guard);
    for (const { require } of GATED_MODULES) {
      expect(steps()[guard]?.env?.[require], `${require} on the ${job} guard step`).toBe("1");
    }
  });
});

// The Schemathesis lane fuzzes the document tools against a dev API server,
// which finds its Python through the repo-root .venv. Without it fill-pdf-form
// answered 503 ENGINE_UNAVAILABLE and failed the lane (#6264).
describe("nightly api-fuzz lane engines", () => {
  const steps = () => nightlyJobSteps("api-fuzz");
  const serverStart = () =>
    steps().findIndex((step) => (step.run ?? "").includes("pnpm --filter @snapotter/api dev"));

  it("installs every gated module into .venv at the production pins before the API starts", () => {
    const install = steps().findIndex((step) =>
      /python3? -m venv \.venv(\s|$)/.test(step.run ?? ""),
    );
    expect(install, "api-fuzz should build the repo-root .venv").toBeGreaterThanOrEqual(0);
    expect(serverStart()).toBeGreaterThan(install);
    const pins = pipPins(steps()[install]?.run ?? "", ".venv/bin/pip");
    for (const { pkg } of GATED_MODULES) {
      expect(pins.has(pkg), `api-fuzz should pip install ${pkg} into .venv`).toBe(true);
    }
    const production = productionPins();
    for (const [name, version] of pins) {
      expect(version, `${name} in nightly.yml vs docker/Dockerfile`).toBe(production.get(name));
    }
    const check = (steps()[install]?.run ?? "").match(/\.venv\/bin\/python -c "import ([^"]+)"/);
    expect(check, "api-fuzz should import-check the venv").not.toBeNull();
    const imported = (check?.[1] ?? "").split(",").map((name) => name.trim());
    for (const { module } of GATED_MODULES) expect(imported).toContain(module);
  });

  it("installs the doc-engine binaries before the API starts", () => {
    const binaries = steps().findIndex((step) => step.uses === "./.github/actions/doc-binaries");
    expect(binaries, "api-fuzz should use the doc-binaries action").toBeGreaterThanOrEqual(0);
    expect(serverStart()).toBeGreaterThan(binaries);
  });
});

// Every PR. The shards installed no Python modules before #4444, so every
// suite gated on one of them skipped in all six shards and the run still
// reported green.
describe("PR integration shard Python modules", () => {
  const steps = () => integrationSteps();
  const venvPins = () =>
    pipPins(
      steps()
        .map((step) => step.run ?? "")
        .join("\n"),
      ".venv/bin/pip",
    );

  it("installs every gated module into the repo-root .venv at the production pins", () => {
    // tests/helpers/python-gate.ts resolves <repo>/.venv/bin/python3 first, so
    // the venv has to sit at the repository root, not under a package.
    expect(steps().some((step) => /python3? -m venv \.venv(\s|$)/.test(step.run ?? ""))).toBe(true);
    const pins = venvPins();
    for (const { pkg } of GATED_MODULES) {
      expect(pins.has(pkg), `test-integration should pip install ${pkg} into .venv`).toBe(true);
    }
    const production = productionPins();
    for (const [name, version] of pins) {
      expect(version, `${name} in ci.yml vs docker/Dockerfile`).toBe(production.get(name));
    }
  });

  it("fails the shard when a gated module won't import", () => {
    const install = steps().find((step) => /\.venv\/bin\/pip install/.test(step.run ?? ""));
    const check = (install?.run ?? "").match(/\.venv\/bin\/python -c "import ([^"]+)"/);
    expect(check, "the install step should import-check the venv").not.toBeNull();
    const imported = (check?.[1] ?? "").split(",").map((name) => name.trim());
    for (const { module } of GATED_MODULES) expect(imported).toContain(module);
  });

  it("proves the gate opened before the integration run, with every REQUIRE_* set", () => {
    // The shard only runs tests/integration, so this guard file would never see
    // its REQUIRE_* variables unless the shard runs it on its own.
    const install = steps().findIndex((step) => /\.venv\/bin\/pip install/.test(step.run ?? ""));
    const guard = steps().findIndex((step) => (step.run ?? "").includes(GUARD_FILE));
    const integration = steps().findIndex((step) =>
      /vitest run tests\/integration\//.test(step.run ?? ""),
    );
    expect(install).toBeGreaterThanOrEqual(0);
    expect(guard).toBeGreaterThan(install);
    expect(integration).toBeGreaterThan(guard);
    for (const { require } of GATED_MODULES) {
      expect(steps()[guard]?.env?.[require], `${require} on the guard step`).toBe("1");
    }
  });
});

// docker-compose.test.yml and the nightly extended-matrix lane set these, so a
// gate that can't see a module fails here instead of skipping its suites
// without a word, which is how #1610 went unnoticed.
describe("Python gate under REQUIRE_PYTHON_*", () => {
  for (const { module, require, probe } of GATED_MODULES) {
    it.runIf(process.env[require] === "1")(
      `finds ${module} where ${require} says it must be`,
      () => {
        const code = probe ?? `import ${module}`;
        const probeResult = pythonBin
          ? spawnSync(pythonBin, ["-c", code], { encoding: "utf8" })
          : null;
        expect(
          probeResult?.status,
          `python-gate resolved ${pythonBin ?? "no python"}; ${code.replaceAll("\n", "; ")} said: ${probeResult?.stderr ?? probeResult?.error}`,
        ).toBe(0);
      },
    );
  }
});
