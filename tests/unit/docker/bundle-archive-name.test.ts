// docker/bundle-archive-name.sh is the one place the legacy v2 archive name is
// derived, so the builder and every verifier agree on it (#4315). These tests
// source the real functions instead of reimplementing the convention.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HELPER = resolve("docker/bundle-archive-name.sh");
const MANIFEST = resolve("docker/feature-manifest.json");

function runSourced(script: string) {
  const result = spawnSync("bash", ["-c", `source "${HELPER}"\n${script}`], {
    encoding: "utf8",
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}`.trim() };
}

function archiveName(bundleId: string, arch: string, revision?: string) {
  const args =
    revision === undefined
      ? [`"${bundleId}"`, `"${arch}"`]
      : [`"${bundleId}"`, `"${arch}"`, `"${revision}"`];
  return runSourced(`bundle_archive_name ${args.join(" ")}`);
}

function bundlesDir(files: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "bundle-archive-name-"));
  for (const file of files) writeFileSync(join(dir, file), "");
  return dir;
}

function resolveArchive(dir: string, bundleId: string, arch: string, revision?: string) {
  const args = [`"${dir}"`, `"${bundleId}"`, `"${arch}"`];
  if (revision !== undefined) args.push(`"${revision}"`);
  return runSourced(`resolve_bundle_archive ${args.join(" ")}`);
}

describe("bundle_archive_name", () => {
  it("leaves revision 1 unsuffixed", () => {
    for (const revision of [undefined, "1"]) {
      const run = archiveName("background-removal", "amd64-gpu", revision);
      expect(run.status, run.output).toBe(0);
      expect(run.output).toBe("background-removal-amd64-gpu.tar.gz");
    }
  });

  it("suffixes revision 2 and later with -rN", () => {
    for (const revision of ["2", "3", "12"]) {
      const run = archiveName("background-removal", "amd64-gpu", revision);
      expect(run.status, run.output).toBe(0);
      expect(run.output).toBe(`background-removal-amd64-gpu-r${revision}.tar.gz`);
    }
  });

  it("rejects a non-positive or non-numeric revision", () => {
    for (const revision of ["0", "-1", "two", "01"]) {
      const run = archiveName("background-removal", "amd64-gpu", revision);
      expect(run.status, run.output).toBe(2);
      expect(run.output).toContain("positive integer");
    }
  });
});

describe("resolve_bundle_archive", () => {
  it("finds the unsuffixed name", () => {
    const dir = bundlesDir(["background-removal-amd64-gpu.tar.gz"]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu");
    expect(run.status, run.output).toBe(0);
    expect(run.output).toBe(join(dir, "background-removal-amd64-gpu.tar.gz"));
  });

  it("finds a revision-suffixed name", () => {
    const dir = bundlesDir(["background-removal-amd64-gpu-r3.tar.gz"]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu");
    expect(run.status, run.output).toBe(0);
    expect(run.output).toBe(join(dir, "background-removal-amd64-gpu-r3.tar.gz"));
  });

  it("ignores files that are not the bundle's archive", () => {
    const dir = bundlesDir([
      "background-removal-amd64-gpu-r3.tar.gz",
      "background-removal-amd64-gpu-rx.tar.gz",
      "background-removal-arm64-cpu-r3.tar.gz",
      "background-removal-amd64-gpu-r3.tar.gz.sha256",
    ]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu");
    expect(run.status, run.output).toBe(0);
    expect(run.output).toBe(join(dir, "background-removal-amd64-gpu-r3.tar.gz"));
  });

  it("returns 1 when the bundle has no archive", () => {
    const dir = bundlesDir(["face-detection-amd64-gpu-r3.tar.gz"]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu");
    expect(run.status, run.output).toBe(1);
    expect(run.output).toBe("");
  });

  it("fails when one bundle/arch has more than one archive", () => {
    const dir = bundlesDir([
      "background-removal-amd64-gpu-r2.tar.gz",
      "background-removal-amd64-gpu-r3.tar.gz",
    ]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu");
    expect(run.status, run.output).toBe(2);
    expect(run.output).toContain("more than one archive for background-removal (amd64-gpu)");
  });

  it("selects exactly one revision when one is requested", () => {
    const dir = bundlesDir([
      "background-removal-amd64-gpu-r2.tar.gz",
      "background-removal-amd64-gpu-r3.tar.gz",
    ]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu", "2");
    expect(run.status, run.output).toBe(0);
    expect(run.output).toBe(join(dir, "background-removal-amd64-gpu-r2.tar.gz"));
  });

  it("treats a missing requested revision as no archive", () => {
    const dir = bundlesDir(["background-removal-amd64-gpu-r3.tar.gz"]);
    const run = resolveArchive(dir, "background-removal", "amd64-gpu", "2");
    expect(run.status, run.output).toBe(1);
  });
});

describe("archive naming wiring", () => {
  const builder = readFileSync(resolve("docker/build-bundle.sh"), "utf8");
  const compatibility = readFileSync(resolve("docker/verify-bundle-compatibility.sh"), "utf8");
  const verifier = readFileSync(resolve("docker/verify-bundle.sh"), "utf8");

  it("build-bundle.sh derives its output name from --revision", () => {
    expect(builder).toContain("--revision");
    expect(builder).toContain(
      `ARCHIVE_NAME="$(bundle_archive_name "\${BUNDLE_ID}" "\${ARCH}" "\${REVISION}")"`,
    );
    expect(builder).toContain(`ARCHIVE_PATH="\${OUTPUT_DIR}/\${ARCHIVE_NAME}"`);
    expect(builder).not.toContain(`ARCHIVE_NAME="\${BUNDLE_ID}-\${ARCH}.tar.gz"`);
  });

  it("verify-bundle-compatibility.sh resolves either archive name", () => {
    expect(compatibility).toContain("resolve_bundle_archive");
    expect(compatibility).not.toContain(`archive="\${BUNDLES_DIR}/\${bundle_id}-\${ARCH}.tar.gz"`);
  });

  it("verify-bundle.sh derives its archive name from the requested revision", () => {
    expect(verifier).toContain(`bundle_archive_name "\${BUNDLE_ID}" "\${ARCH}" "\${REVISION}"`);
  });
});

describe("published archive names", () => {
  it("every legacy v2 manifest entry follows the revision convention", () => {
    const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));
    for (const [bundleId, bundle] of Object.entries<{
      runtimeFormatVersion?: number;
      archives?: Record<string, { file: string }>;
    }>(manifest.bundles)) {
      if (bundle.runtimeFormatVersion === 3) continue;
      for (const [arch, entry] of Object.entries(bundle.archives ?? {})) {
        const name = entry.file.split("/").pop() ?? "";
        expect(name, `${bundleId}/${arch}`).toMatch(
          /^[a-z0-9-]+-(amd64-gpu|arm64-cpu)(-r[0-9]+)?\.tar\.gz$/,
        );
        const revision = /-r([0-9]+)\.tar\.gz$/.exec(name);
        if (revision) {
          // r1 is the unsuffixed legacy name, so a suffix only ever means r2+.
          expect(Number(revision[1]), `${bundleId}/${arch} revision`).toBeGreaterThan(1);
        }
      }
    }
  });
});
