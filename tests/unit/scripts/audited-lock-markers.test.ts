import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { findEnvironmentMarkers } from "../../../scripts/check-audited-lock-markers.mjs";

/**
 * pip-audit 2.10.0 drops a requirement whose environment marker is false on the
 * auditing interpreter, and `--strict` does not catch it because the entry never
 * becomes a skipped dependency (#1985). The OCR and HuggingFace release locks
 * are audited on x86_64 Linux and a Python that differs from the runtime's, so a
 * marker line would never be audited and the job would stay green. These tests
 * pin the guard that refuses markers in those locks, including the form with no
 * spaces that the existing pin regex lets through.
 */

const root = path.resolve(import.meta.dirname, "../../..");
const script = path.join(root, "scripts/check-audited-lock-markers.mjs");
const run = promisify(execFile);

/** The locks the Python Dependency Audit job reads with --no-deps --disable-pip. */
const AUDITED_LOCKS = [
  "docker/ocr-runtime-requirements-amd64.txt",
  "docker/ocr-runtime-requirements-arm64.txt",
  "docker/hf-release-requirements.txt",
];

const HASH = "70761cfe03c773ceb22aa2f671b4757976145175cdfca038c02654d061d6dcc6";
const scratch = mkdtempSync(path.join(tmpdir(), "audited-lock-markers-"));
let fixtureCount = 0;

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function fixture(contents: string): string {
  const file = path.join(scratch, `lock-${++fixtureCount}.txt`);
  writeFileSync(file, contents);
  return file;
}

describe("audited lock environment markers (#1985)", () => {
  it("passes the current audited locks", () => {
    for (const file of AUDITED_LOCKS) {
      expect(findEnvironmentMarkers(readFileSync(path.join(root, file), "utf8")), file).toEqual([]);
    }
  });

  it("flags the marker form that slips past the pin regex", () => {
    const findings = findEnvironmentMarkers(
      `requests==2.32.3;platform_machine=="aarch64" --hash=sha256:${HASH}\n`,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      line: 1,
      marker: 'platform_machine=="aarch64"',
    });
  });

  it("flags a spaced marker and reports its line", () => {
    const findings = findEnvironmentMarkers(
      [
        "# a comment",
        `numpy==1.26.4 --hash=sha256:${"a".repeat(64)}`,
        `requests==2.32.3 ; python_version >= "3.12" --hash=sha256:${"b".repeat(64)}`,
      ].join("\n"),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      line: 3,
      marker: 'python_version >= "3.12"',
    });
  });

  it("does not treat a semicolon in a comment as a marker", () => {
    expect(
      findEnvironmentMarkers(
        `# platform_machine; not a marker\nrequests==2.32.3 --hash=sha256:${"c".repeat(64)}\n`,
      ),
    ).toEqual([]);
  });

  it("exits 0 on the audited locks", async () => {
    const { stdout } = await run(process.execPath, [
      script,
      ...AUDITED_LOCKS.map((file) => path.join(root, file)),
    ]);

    for (const file of AUDITED_LOCKS) {
      expect(stdout).toContain(`${path.join(root, file)}: no environment markers`);
    }
  });

  it("exits non-zero on a fixture whose marker is false on the audit interpreter", async () => {
    const lock = fixture(`requests==2.32.3 ; python_version < "3.12" --hash=sha256:${HASH}\n`);

    await expect(run(process.execPath, [script, lock])).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining(`${lock}:1`),
    });
  });
});
