import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Unit tests for the venv upgrade-stamp mechanism: bootstrap_ai_venv in
 * docker/embedded-lib.sh, the function docker/entrypoint.sh calls.
 *
 * It compares /opt/venv/.venv-version (baked into the image at build time)
 * against /data/ai/venv/.venv-version (persisted on the volume). When missing
 * or mismatched, the venv is nuked and re-copied so upgraded base packages
 * take effect immediately.
 *
 * These tests source the real function and point it at temp dirs.
 */

let root: string;
let optVenv: string;
let dataAi: string;
let aiVenv: string;
let aiVenvTmp: string;
let installedJson: string;
let pythonBinDir: string;

const here = dirname(fileURLToPath(import.meta.url));
const ENTRYPOINT_LIB = resolve(here, "../../../docker/entrypoint-lib.sh");
const EMBEDDED_LIB = resolve(here, "../../../docker/embedded-lib.sh");

/**
 * Resolve one real python3 up front. A python3 on PATH can be a wrapper that
 * locates its interpreter under $HOME (the fleet hosts ship one), and this
 * suite's environment does not guarantee HOME, so the shell step would expand
 * `$HOME` to nothing and look for `/.snapotter-fleet/...` (#4209). Asking a
 * candidate for its own executable skips that dependency; the temp shim below
 * then pins the shell to the real path for the rest of the suite.
 */
function resolvePython3(): string {
  for (const candidate of [
    "python3",
    "/usr/bin/python3",
    "/usr/local/bin/python3",
    "/opt/homebrew/bin/python3",
  ]) {
    const res = spawnSync(candidate, ["-c", "import sys; print(sys.executable)"], {
      encoding: "utf-8",
      // A wrapper needs the account's home, not whatever the runner passed.
      env: { ...process.env, HOME: homedir() },
      timeout: 15_000,
    });
    const executable = res.status === 0 ? res.stdout.trim() : "";
    if (executable) return executable;
  }
  throw new Error("venv-upgrade-stamp tests need a working python3");
}

const PYTHON3 = resolvePython3();

function shQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

// Stands in for docker/reseed-ai-venv.sh, which copies between the image's
// fixed paths. bootstrap_ai_venv only decides when to call it.
const RESEED_SCRIPT = `#!/bin/sh
set -e
. "$TEST_ENTRYPOINT_LIB"
rm -rf "$TEST_DATA_AI/venv"
cp -r "$TEST_OPT_VENV" "$TEST_DATA_AI/venv.bootstrapping"
mv "$TEST_DATA_AI/venv.bootstrapping" "$TEST_DATA_AI/venv"
rewrite_venv_paths "$TEST_DATA_AI/venv" "$TEST_OPT_VENV" "$TEST_DATA_AI/venv"
[ -z "$TEST_RESEED_FAIL" ] || exit 1
`;

let reseedScript: string;

function runBootstrap(extraEnv: Record<string, string> = {}): { status: number; out: string } {
  const res = spawnSync(
    "/bin/sh",
    [
      "-c",
      '. "$TEST_ENTRYPOINT_LIB"; . "$TEST_EMBEDDED_LIB"; bootstrap_ai_venv "$TEST_OPT_VENV" "$TEST_DATA_AI" "$TEST_RESEED"',
    ],
    {
      env: {
        TEST_OPT_VENV: optVenv,
        TEST_DATA_AI: dataAi,
        TEST_RESEED: reseedScript,
        TEST_ENTRYPOINT_LIB: ENTRYPOINT_LIB,
        TEST_EMBEDDED_LIB: EMBEDDED_LIB,
        TEST_RESEED_FAIL: "",
        // rewrite_venv_paths runs python3 by name. Put the resolved interpreter
        // first so the shell never reaches a wrapper that reads HOME, and give
        // the shell a real temporary HOME regardless of the ambient one (#4209).
        PATH: `${pythonBinDir}:${process.env.PATH ?? ""}`,
        HOME: root,
        ...extraEnv,
      },
      encoding: "utf-8",
      timeout: 15_000,
    },
  );
  return { status: res.status ?? 1, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "venv-stamp-"));
  optVenv = join(root, "opt-venv");
  dataAi = join(root, "data-ai");
  aiVenv = join(dataAi, "venv");
  aiVenvTmp = join(dataAi, "venv.bootstrapping");
  installedJson = join(dataAi, "installed.json");
  pythonBinDir = join(root, "bin");
  mkdirSync(pythonBinDir, { recursive: true });
  writeFileSync(join(pythonBinDir, "python3"), `#!/bin/sh\nexec ${shQuote(PYTHON3)} "$@"\n`);
  chmodSync(join(pythonBinDir, "python3"), 0o755);

  // Simulate /opt/venv with a stamp and a marker file
  mkdirSync(optVenv, { recursive: true });
  mkdirSync(join(optVenv, "bin"), { recursive: true });
  writeFileSync(join(optVenv, ".venv-version"), "abc123\n");
  writeFileSync(join(optVenv, "marker.txt"), "base-package-content");
  writeFileSync(join(optVenv, "bin", "pip"), `#!${optVenv}/bin/python3\n`);
  writeFileSync(join(optVenv, "bin", "activate"), `VIRTUAL_ENV=${optVenv}\n`);
  writeFileSync(join(optVenv, "pyvenv.cfg"), `command = python3 -m venv ${optVenv}\n`);

  mkdirSync(dataAi, { recursive: true });
  reseedScript = join(root, "reseed.sh");
  writeFileSync(reseedScript, RESEED_SCRIPT);
  chmodSync(reseedScript, 0o755);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("venv upgrade stamp", () => {
  it("bootstraps on first run when no venv exists", () => {
    const { status, out } = runBootstrap();
    expect(status).toBe(0);
    expect(out).toContain("First run: bootstrapping AI venv from base image...");
    expect(out).toContain(`AI venv ready at ${aiVenv}`);
    expect(existsSync(join(aiVenv, ".venv-version"))).toBe(true);
    expect(readFileSync(join(aiVenv, "marker.txt"), "utf-8")).toBe("base-package-content");
    expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).toContain(aiVenv);
    expect(readFileSync(join(aiVenv, "bin", "activate"), "utf-8")).toContain(aiVenv);
    expect(readFileSync(join(aiVenv, "pyvenv.cfg"), "utf-8")).toContain(aiVenv);
    expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).not.toContain(optVenv);
  });

  it("bootstraps on first run when the preflight pre-created an empty venv directory", () => {
    // docker/entrypoint.sh's non-root branch runs `mkdir -p` with
    // "$DD/ai/venv" before bootstrap_ai_venv, so a first start on an empty
    // volume reaches here with the directory already present and empty. It is
    // still a first run, not a stamp mismatch.
    mkdirSync(aiVenv, { recursive: true });

    const { status, out } = runBootstrap();
    expect(status).toBe(0);
    expect(out).toContain("First run: bootstrapping AI venv from base image...");
    expect(out).not.toContain("Base venv updated (stamp mismatch)");
    expect(existsSync(join(aiVenv, ".venv-version"))).toBe(true);
    expect(readFileSync(join(aiVenv, "marker.txt"), "utf-8")).toBe("base-package-content");
  });

  it("skips when stamps match", () => {
    // Simulate an existing venv with matching stamp
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "abc123\n");

    expect(runBootstrap()).toEqual({ status: 0, out: "" });
  });

  it("repairs copied venv paths even when stamps already match", () => {
    mkdirSync(join(aiVenv, "bin"), { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "abc123\n");
    writeFileSync(join(aiVenv, "bin", "pip"), `#!${optVenv}/bin/python3\n`);
    writeFileSync(join(aiVenv, "bin", "activate"), `VIRTUAL_ENV=${optVenv}\n`);
    writeFileSync(join(aiVenv, "pyvenv.cfg"), `command = python3 -m venv ${optVenv}\n`);

    expect(runBootstrap()).toEqual({ status: 0, out: "" });
    for (const file of [
      join(aiVenv, "bin", "pip"),
      join(aiVenv, "bin", "activate"),
      join(aiVenv, "pyvenv.cfg"),
    ]) {
      const content = readFileSync(file, "utf-8");
      expect(content).toContain(aiVenv);
      expect(content).not.toContain(optVenv);
    }
  });

  it("refreshes when stamps differ (upgrade)", () => {
    // Simulate stale venv with old stamp
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "old-hash\n");
    writeFileSync(join(aiVenv, "stale-file.txt"), "should-be-removed");

    const { status, out } = runBootstrap();
    expect(status).toBe(0);
    expect(out).toContain("Base venv updated (stamp mismatch): refreshing AI venv...");
    expect(out).toContain(`AI venv ready at ${aiVenv}`);
    // Old content replaced with fresh copy
    expect(existsSync(join(aiVenv, "stale-file.txt"))).toBe(false);
    expect(readFileSync(join(aiVenv, "marker.txt"), "utf-8")).toBe("base-package-content");
    expect(readFileSync(join(aiVenv, ".venv-version"), "utf-8")).toBe("abc123\n");
  });

  it("refreshes when venv has no stamp (pre-stamp image upgrade)", () => {
    // Simulate old venv without any stamp file
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, "old-pkg.txt"), "legacy");

    const { status, out } = runBootstrap();
    expect(status).toBe(0);
    expect(out).toContain("Base venv updated (stamp mismatch): refreshing AI venv...");
    expect(out).toContain(`AI venv ready at ${aiVenv}`);
    expect(existsSync(join(aiVenv, "old-pkg.txt"))).toBe(false);
  });

  it("resets installed.json when refreshing", () => {
    // Simulate existing venv + installed bundles
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "old-hash\n");
    writeFileSync(
      installedJson,
      JSON.stringify({
        bundles: {
          "background-removal": {
            version: "1.0.0",
            installedAt: "2025-01-01T00:00:00Z",
          },
        },
      }),
    );

    const { out } = runBootstrap();
    expect(out).toContain(
      "WARNING: Installed AI feature bundles were reset after base venv upgrade.",
    );
    const data = JSON.parse(readFileSync(installedJson, "utf-8"));
    expect(data).toEqual({ bundles: {} });
    const pending = JSON.parse(readFileSync(join(dataAi, "pending-reinstall.json"), "utf-8"));
    expect(pending).toEqual({ bundles: ["background-removal"] });
  });

  it("merges newly reset bundles into an existing pending-reinstall.json without duplicates", () => {
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "old-hash\n");
    writeFileSync(
      join(dataAi, "pending-reinstall.json"),
      JSON.stringify({ bundles: ["upscale", "background-removal"] }),
    );
    writeFileSync(
      installedJson,
      JSON.stringify({
        bundles: {
          "background-removal": { version: "1.0.0", installedAt: "2025-01-01T00:00:00Z" },
          "face-detection": { version: "1.0.0", installedAt: "2025-01-01T00:00:00Z" },
        },
      }),
    );

    const { status } = runBootstrap();
    expect(status).toBe(0);
    const pending = JSON.parse(readFileSync(join(dataAi, "pending-reinstall.json"), "utf-8"));
    expect(pending).toEqual({
      bundles: ["upscale", "background-removal", "face-detection"],
    });
  });

  it("does not create pending-reinstall.json when installed.json has no bundles", () => {
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "old-hash\n");
    writeFileSync(installedJson, JSON.stringify({ bundles: {} }));

    const { status } = runBootstrap();
    expect(status).toBe(0);
    expect(existsSync(join(dataAi, "pending-reinstall.json"))).toBe(false);
  });

  it("does not reset installed.json when no bundles were installed", () => {
    // No installed.json exists
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, ".venv-version"), "old-hash\n");

    const { out } = runBootstrap();
    expect(out).toContain(`AI venv ready at ${aiVenv}`);
    expect(out).not.toContain("WARNING: Installed AI feature bundles");
  });

  it("does nothing when /opt/venv has no stamp (old image)", () => {
    // Remove the stamp from the image venv
    rmSync(join(optVenv, ".venv-version"));
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, "existing.txt"), "keep");

    expect(runBootstrap()).toEqual({ status: 0, out: "" });
    // Existing venv untouched
    expect(existsSync(join(aiVenv, "existing.txt"))).toBe(true);
  });

  it("cleans up interrupted bootstrap from previous start", () => {
    mkdirSync(aiVenvTmp, { recursive: true });
    writeFileSync(join(aiVenvTmp, "partial.txt"), "incomplete");

    const { out } = runBootstrap();
    expect(out).toContain("Cleaning up interrupted venv bootstrap...");
    expect(existsSync(aiVenvTmp)).toBe(false);
  });

  it("does nothing when /opt/venv does not exist", () => {
    rmSync(optVenv, { recursive: true });
    expect(runBootstrap()).toEqual({ status: 0, out: "" });
  });

  // Root writes through a read-only mode, so the write can't be made to fail there.
  it.skipIf(process.getuid?.() === 0)(
    "returns 1 when installed.json can't be reset after a reseed",
    () => {
      // A stale installed.json would claim bundles whose packages left with the
      // old venv, so a failed reset has to stop the boot.
      mkdirSync(aiVenv, { recursive: true });
      writeFileSync(join(aiVenv, ".venv-version"), "old-hash\n");
      writeFileSync(installedJson, '{"bundles":{"background-removal":{}}}');
      chmodSync(installedJson, 0o444);

      const { status, out } = runBootstrap();
      expect(status).toBe(1);
      expect(out).not.toContain("AI venv ready");
      expect(readFileSync(installedJson, "utf-8")).toContain("background-removal");
    },
  );

  it("returns 1 and claims nothing when the reseed fails", () => {
    const { status, out } = runBootstrap({ TEST_RESEED_FAIL: "1" });
    expect(status).toBe(1);
    expect(out).not.toContain("AI venv ready");
  });
});

/**
 * The stamp itself is written by a RUN step in docker/Dockerfile. Pins that stay
 * the same across a Python minor bump freeze identically, so a stamp of
 * `pip freeze` alone matched across arm64's 3.11 -> 3.12 move and kept the old
 * interpreter's copy in /data/ai/venv. These run the real RUN line against a
 * fake venv and check the interpreter version moves the stamp.
 */
describe("Dockerfile venv stamp", () => {
  const DOCKERFILE = resolve(here, "../../../docker/Dockerfile");

  function stampCommand(): string {
    const lines = readFileSync(DOCKERFILE, "utf-8").split("\n");
    const end = lines.findIndex((line) => line.includes("> /opt/venv/.venv-version"));
    expect(end, "Dockerfile no longer writes /opt/venv/.venv-version").toBeGreaterThan(-1);
    let start = end;
    while (start > 0 && !lines[start]?.startsWith("RUN ")) start--;
    return (
      lines
        .slice(start, end + 1)
        .join("\n")
        .replace(/^RUN /, "")
        // Docker joins a backslash-continued line before the shell sees it.
        .replace(/\\\n/g, " ")
    );
  }

  function stampFor(pythonMinor: string, freeze: string): string {
    const venv = join(root, `fake-venv-${pythonMinor}-${freeze.length}`);
    mkdirSync(join(venv, "bin"), { recursive: true });
    // Stand-ins for the venv's python and pip: python honours only the
    // version_info print the stamp asks for, pip prints a fixed freeze.
    writeFileSync(join(venv, "bin", "python"), `#!/bin/sh\necho "python=${pythonMinor}"\n`);
    writeFileSync(join(venv, "bin", "pip"), `#!/bin/sh\nprintf '%s\\n' "${freeze}"\n`);
    chmodSync(join(venv, "bin", "python"), 0o755);
    chmodSync(join(venv, "bin", "pip"), 0o755);

    const res = spawnSync("/bin/sh", ["-c", stampCommand().replaceAll("/opt/venv", venv)], {
      encoding: "utf-8",
      timeout: 15_000,
    });
    expect(res.status, res.stderr).toBe(0);
    return readFileSync(join(venv, ".venv-version"), "utf-8").trim();
  }

  it("hashes the interpreter's major.minor alongside pip freeze", () => {
    const command = stampCommand();
    expect(command).toContain("sys.version_info[:2]");
    expect(command).toContain("/opt/venv/bin/pip freeze");
  });

  it("changes when only the Python minor changes, so the upgrade reseeds", () => {
    const freeze = "numpy==1.26.4";
    const py311 = stampFor("3.11", freeze);
    const py312 = stampFor("3.12", freeze);
    expect(py311).toMatch(/^[a-f0-9]{64}$/);
    expect(py312).toMatch(/^[a-f0-9]{64}$/);
    expect(py312).not.toBe(py311);
  });

  it("still changes when the frozen packages change on the same Python", () => {
    expect(stampFor("3.12", "numpy==1.26.4")).not.toBe(stampFor("3.12", "numpy==2.0.0"));
  });
});

describe("reseed_venv_tree mount-point handling (#5798)", () => {
  function runReseedTree(extraEnv: Record<string, string> = {}): {
    status: number;
    out: string;
  } {
    const res = spawnSync(
      "/bin/sh",
      [
        "-c",
        '. "$TEST_ENTRYPOINT_LIB"; reseed_venv_tree "$TEST_OPT_VENV" "$TEST_AI_VENV" "$TEST_AI_VENV_TMP"',
      ],
      {
        env: {
          TEST_OPT_VENV: optVenv,
          TEST_AI_VENV: aiVenv,
          TEST_AI_VENV_TMP: aiVenvTmp,
          TEST_ENTRYPOINT_LIB: ENTRYPOINT_LIB,
          PATH: `${pythonBinDir}:${process.env.PATH ?? ""}`,
          HOME: root,
          ...extraEnv,
        },
        encoding: "utf-8",
        timeout: 15_000,
      },
    );
    return { status: res.status ?? 1, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim() };
  }

  it("replaces a normal venv directory and rewrites paths", () => {
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, "stale.txt"), "old");

    const { status, out } = runReseedTree();
    expect(status, out).toBe(0);
    expect(existsSync(join(aiVenv, "stale.txt"))).toBe(false);
    expect(readFileSync(join(aiVenv, ".venv-version"), "utf-8")).toBe("abc123\n");
    expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).toContain(aiVenv);
    expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).not.toContain(optVenv);
  });

  it("replaces contents in place when venv is a mount point", () => {
    mkdirSync(aiVenv, { recursive: true });
    writeFileSync(join(aiVenv, "stale.txt"), "old");
    writeFileSync(join(aiVenv, ".stale-dotfile"), "old-hidden");

    // Simulate `mountpoint -q <aiVenv>` returning 0.
    writeFileSync(
      join(pythonBinDir, "mountpoint"),
      `#!/bin/sh\n[ "$1" = "-q" ] && [ "$2" = ${shQuote(aiVenv)} ]\n`,
    );
    chmodSync(join(pythonBinDir, "mountpoint"), 0o755);

    const { status, out } = runReseedTree();
    expect(status, out).toBe(0);
    expect(existsSync(join(aiVenv, "stale.txt"))).toBe(false);
    expect(existsSync(join(aiVenv, ".stale-dotfile"))).toBe(false);
    expect(readFileSync(join(aiVenv, ".venv-version"), "utf-8")).toBe("abc123\n");
    expect(readFileSync(join(aiVenv, "marker.txt"), "utf-8")).toBe("base-package-content");
    expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).toContain(aiVenv);
    expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).not.toContain(optVenv);
  });

  it.skipIf(process.getuid?.() === 0)(
    "falls back to in-place replacement when the venv directory itself cannot be removed",
    () => {
      mkdirSync(aiVenv, { recursive: true });
      writeFileSync(join(aiVenv, "stale.txt"), "old");
      writeFileSync(join(aiVenv, ".stale-dotfile"), "old-hidden");

      // Make mountpoint always report false so we exercise the rm-failure fallback.
      writeFileSync(join(pythonBinDir, "mountpoint"), "#!/bin/sh\nexit 1\n");
      chmodSync(join(pythonBinDir, "mountpoint"), 0o755);

      // Lock the parent directory so rmdir(aiVenv) fails while aiVenv's contents
      // remain removable and writable (same behaviour as a bind mount).
      chmodSync(dataAi, 0o555);
      try {
        const { status, out } = runReseedTree();
        expect(status, out).toBe(0);
        expect(existsSync(join(aiVenv, "stale.txt"))).toBe(false);
        expect(existsSync(join(aiVenv, ".stale-dotfile"))).toBe(false);
        expect(readFileSync(join(aiVenv, ".venv-version"), "utf-8")).toBe("abc123\n");
        expect(readFileSync(join(aiVenv, "bin", "pip"), "utf-8")).toContain(aiVenv);
      } finally {
        chmodSync(dataAi, 0o755);
      }
    },
  );
});
