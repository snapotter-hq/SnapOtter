import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load } from "js-yaml";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../../..");
const desktop = path.join(root, "apps/desktop");
const read = (p: string) => readFileSync(path.join(desktop, p), "utf8");
const check = path.join(desktop, "scripts/check-release-binary.sh");
const tempDirs: string[] = [];

function tempBinary(name: string, bytes: Buffer): string {
  const dir = mkdtempSync(path.join(tmpdir(), "so-release-check-"));
  tempDirs.push(dir);
  const file = path.join(dir, name);
  writeFileSync(file, bytes);
  return file;
}

function runCheck(file: string, env: Record<string, string> = {}) {
  return spawnSync("bash", [check, file], {
    encoding: "utf8",
    env: { ...process.env, SNAPOTTER_DESKTOP_SYMBOLS: "", ...env },
  });
}

interface DebugEntry {
  type: number;
  data?: Buffer;
}

function makePe(entries: DebugEntry[]): Buffer {
  const peOffset = 0x80;
  const optSize = 0xf0;
  const sectionTable = peOffset + 4 + 20 + optSize;
  const rawOffset = 0x400;
  const dataOffset = 0x600;
  const buf = Buffer.alloc(0x1800);
  buf.write("MZ", 0, "latin1");
  buf.writeUInt32LE(peOffset, 0x3c);
  buf.write("PE\0\0", peOffset, "latin1");
  const coff = peOffset + 4;
  buf.writeUInt16LE(0x8664, coff);
  buf.writeUInt16LE(1, coff + 2);
  buf.writeUInt16LE(optSize, coff + 16);
  const opt = coff + 20;
  buf.writeUInt16LE(0x20b, opt);
  buf.writeUInt32LE(16, opt + 108);
  const debugDir = opt + 112 + 6 * 8;
  buf.writeUInt32LE(entries.length > 0 ? 0x1000 : 0, debugDir);
  buf.writeUInt32LE(entries.length * 28, debugDir + 4);
  buf.write(".rdata\0", sectionTable, "latin1");
  buf.writeUInt32LE(0x1000, sectionTable + 8);
  buf.writeUInt32LE(0x1000, sectionTable + 12);
  buf.writeUInt32LE(0x1000, sectionTable + 16);
  buf.writeUInt32LE(rawOffset, sectionTable + 20);

  let cursor = dataOffset;
  entries.forEach((entry, index) => {
    const at = rawOffset + index * 28;
    const data = entry.data ?? Buffer.from([0, 0, 0, 0]);
    data.copy(buf, cursor);
    buf.writeUInt32LE(entry.type, at + 12);
    buf.writeUInt32LE(data.length, at + 16);
    buf.writeUInt32LE(0x1000 + cursor - rawOffset, at + 20);
    buf.writeUInt32LE(cursor, at + 24);
    cursor += data.length;
  });
  return buf;
}

function codeView(name: string): Buffer {
  const data = Buffer.alloc(24 + name.length + 1);
  data.write("RSDS", 0, "latin1");
  data.write(name, 24, "latin1");
  return data;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("desktop release binary guard", () => {
  it("passes a clean PE that only uses loopback addresses", () => {
    const pe = makePe([]);
    const file = tempBinary(
      "clean.exe",
      Buffer.concat([pe, Buffer.from("http://127.0.0.1:18400 http://localhost:18400")]),
    );
    const result = runCheck(file);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("has no test hooks or build metadata");
  });

  it("fails on the fleet-test marker", () => {
    const file = tempBinary("fleet.exe", Buffer.from("snapotter-fleet-test-build"));
    const result = runCheck(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("fleet-test feature");
  });

  it("fails on a PE CodeView PDB reference", () => {
    const file = tempBinary(
      "codeview.exe",
      makePe([{ type: 2, data: codeView("snapotter_desktop.pdb") }]),
    );
    const result = runCheck(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("CodeView (snapotter_desktop.pdb)");
  });

  it("lets a build that keeps its symbols name its PDB, and nothing else", () => {
    const symbols = { SNAPOTTER_DESKTOP_SYMBOLS: "1" };
    const vcFeature = { type: 12, data: Buffer.alloc(20) };
    const named = (name: string) =>
      tempBinary("symbols.exe", makePe([{ type: 2, data: codeView(name) }, vcFeature]));
    const allowed = runCheck(named("snapotter-desktop.pdb"), symbols);
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(runCheck(named("snapotter-desktop.pdb")).status).not.toBe(0);
    for (const name of ["D:\\a\\target\\snapotter-desktop.pdb", "other.pdb"]) {
      expect(runCheck(named(name), symbols).status, name).not.toBe(0);
    }
    const pogo = tempBinary("pogo.exe", makePe([{ type: 13, data: Buffer.alloc(64) }]));
    expect(runCheck(pogo, symbols).status).not.toBe(0);
  });

  it("fails on POGO and VC_FEATURE debug directory entries", () => {
    const file = tempBinary(
      "pogo.exe",
      makePe([
        { type: 12, data: Buffer.alloc(20) },
        { type: 13, data: Buffer.alloc(64) },
      ]),
    );
    const result = runCheck(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("VC_FEATURE");
    expect(result.stderr).toContain("POGO");
  });

  it("fails on the embedded development server URL", () => {
    const file = tempBinary(
      "devurl.exe",
      Buffer.concat([makePe([]), Buffer.from("http://localhost:5174")]),
    );
    const result = runCheck(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("http://localhost:5174");
  });

  it("fails on Windows builder profile paths", () => {
    const file = tempBinary(
      "path.exe",
      Buffer.concat([
        makePe([]),
        Buffer.from("C:\\Users\\builder\\.cargo\\registry\\anyhow\\fmt.rs"),
      ]),
    );
    const result = runCheck(file);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("C:\\Users\\");
  });

  it("fails on truncated or malformed PE files", () => {
    const badHeader = Buffer.alloc(0x200);
    badHeader.write("MZ", 0, "latin1");
    badHeader.writeUInt32LE(0x80, 0x3c);
    for (const [name, bytes] of [
      ["truncated.exe", Buffer.from("MZ", "latin1")],
      ["badheader.exe", badHeader],
      ["notpe.exe", Buffer.from("not a PE file", "latin1")],
    ]) {
      const file = tempBinary(name, bytes);
      const result = runCheck(file);
      expect(result.status, name).not.toBe(0);
      expect(result.stderr, name).toContain("is not a valid PE binary");
    }
  });

  it("clears devUrl only in release builds", () => {
    const base = JSON.parse(read("src-tauri/tauri.conf.json"));
    expect(base.build.devUrl).toBe("http://localhost:5174");
    const release = JSON.parse(read("src-tauri/tauri.release.conf.json"));
    expect(release.build.devUrl).toBeNull();

    expect(read("scripts/build-windows.ps1")).toContain('"devUrl":null');
    expect(read("scripts/build-linux.sh")).toContain("--config src-tauri/tauri.release.conf.json");
    expect(read("scripts/build-macos.sh")).toContain("--config src-tauri/tauri.release.conf.json");
  });

  it("strips symbols and suppresses the MSVC debug directory in release builds", () => {
    const cargo = read("src-tauri/Cargo.toml");
    const profile = cargo.slice(cargo.indexOf("[profile.release]"));
    expect(profile).toMatch(/^debug = 0$/mu);
    expect(profile).toMatch(/^strip = "symbols"$/mu);

    const build = read("src-tauri/build.rs");
    expect(build).toContain('env::var("PROFILE").as_deref() == Ok("release")');
    expect(build).toContain("CARGO_CFG_TARGET_ENV");
    expect(build).toContain("cargo:rustc-link-arg=/DEBUG:NONE");
    expect(build).toContain("cargo:rustc-link-arg=/NOCOFFGRPINFO");
  });

  it("remaps builder paths in the Windows build script", () => {
    const script = read("scripts/build-windows.ps1");
    expect(script).toContain("CARGO_ENCODED_RUSTFLAGS");
    expect(script).toContain("--remap-path-prefix=");
    expect(script.indexOf("/build/home")).toBeLessThan(script.indexOf("/build/src"));
  });

  it("clears devUrl and remaps builder paths in the Windows release and build workflows", () => {
    for (const workflow of ["desktop-release.yml", "desktop-build.yml"]) {
      const parsed = load(readFileSync(path.join(root, ".github/workflows", workflow), "utf8")) as {
        jobs: Record<string, { steps: Array<{ run?: string }> }>;
      };
      const windows = parsed.jobs.windows ?? parsed.jobs["windows-shell"];
      const build = windows.steps.find((step) => (step.run ?? "").includes("tauri build"));
      expect(build, workflow).toBeDefined();
      const run = build?.run ?? "";
      expect(run, workflow).toContain("--config src-tauri/tauri.release.conf.json");
      expect(run, workflow).toContain("CARGO_ENCODED_RUSTFLAGS");
      expect(run, workflow).toContain("--remap-path-prefix=");
      expect(run.indexOf("/build/home"), workflow).toBeLessThan(run.indexOf("/build/src"));
    }
  });
});
