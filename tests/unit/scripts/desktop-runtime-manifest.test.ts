import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const CLI = path.join(root, "scripts/desktop/runtime-manifest.mjs");
const lib = await import(pathToFileURL(CLI).href);

const RV = "2.4.0-r1";
const DIGEST = `sha256:${"a".repeat(64)}`;
const UUID = "4b0c7a52-1f3e-5d6a-9b8c-0d1e2f3a4b5c";
const MANIFEST_ARGS = {
  imageVersion: "2.4.0",
  revision: 1,
  image: "docker.io/snapotter/snapotter",
  imageIndexDigest: `sha256:${"b".repeat(64)}`,
  minShellVersion: "0.1.0",
  builtAt: "2026-11-12T03:00:00Z",
  sourceRevision: "0".repeat(40),
};
const made: string[] = [];

function versionDir(rv = RV) {
  const base = mkdtempSync(path.join(tmpdir(), "so-desktop-manifest-"));
  made.push(base);
  const dir = path.join(base, rv);
  mkdirSync(dir);
  return dir;
}

async function partFor(dir: string, platform: string, rv = RV) {
  const artifacts = [];
  for (const role of lib.PLATFORM_ROLES[platform]) {
    writeFileSync(path.join(dir, lib.artifactFile(rv, platform, role)), randomBytes(1024));
    artifacts.push(await lib.artifactEntry(dir, rv, platform, role, 4096, 8192, DIGEST));
  }
  return { platform, runtime_version: rv, pg_major: 17, artifacts };
}

async function fullManifest(dir: string) {
  const parts = [await partFor(dir, "linux-amd64"), await partFor(dir, "macos-arm64")];
  return lib.buildManifest({ parts, ...MANIFEST_ARGS });
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("desktop runtime manifest", () => {
  it("names every artifact from the version, platform and role", () => {
    expect(lib.artifactFile(RV, "linux-amd64", "rootfs-tar")).toBe(
      "snapotter-runtime-2.4.0-r1-linux-amd64.tar.zst",
    );
    expect(lib.artifactFile(RV, "macos-arm64", "rootfs-ext4")).toBe(
      "snapotter-runtime-2.4.0-r1-macos-arm64-rootfs.img.zst",
    );
    expect(lib.artifactFile(RV, "macos-arm64", "kernel")).toBe(
      "snapotter-runtime-2.4.0-r1-macos-arm64-kernel.zst",
    );
    expect(lib.artifactFile(RV, "macos-arm64", "initrd")).toBe(
      "snapotter-runtime-2.4.0-r1-macos-arm64-initrd.zst",
    );
    expect(() => lib.artifactFile(RV, "linux-amd64", "kernel")).toThrow(/has no kernel/);
  });

  it("builds runtime versions and refuses bad ones", () => {
    expect(lib.runtimeVersion("2.4.0", 1)).toBe("2.4.0-r1");
    expect(lib.runtimeVersion("0.0.0", 12)).toBe("0.0.0-r12");
    expect(() => lib.runtimeVersion("v2.4.0", 1)).toThrow(/MAJOR.MINOR.PATCH/);
    expect(() => lib.runtimeVersion("2.4.0", 0)).toThrow(/positive integer/);
  });

  it("builds a manifest for both platforms that validates clean", async () => {
    const manifest = await fullManifest(versionDir());
    expect(lib.validateManifest(manifest, { requireAllPlatforms: true })).toEqual([]);
    expect(manifest.artifacts.map((a: { role: string }) => a.role)).toEqual([
      "rootfs-tar",
      "rootfs-ext4",
      "kernel",
      "initrd",
    ]);
    expect(lib.serializeManifest(manifest).endsWith("}\n")).toBe(true);
  });

  it("rejects unknown keys, a schema it doesn't know and a wrong file name", async () => {
    const manifest = await fullManifest(versionDir());
    expect(lib.validateManifest({ ...manifest, extra: 1 })).toContain(
      "manifest: unknown key extra",
    );
    expect(lib.validateManifest({ ...manifest, schema: 2 })).toContain("schema must be 1");
    const renamed = structuredClone(manifest);
    renamed.artifacts[0].file = "runtime.tar.zst";
    expect(lib.validateManifest(renamed).join("\n")).toMatch(/artifacts\[0\]: file must be/);
  });

  it("refuses an incomplete platform and, when asked, a missing one", async () => {
    const dir = versionDir();
    const manifest = await fullManifest(dir);
    const noKernel = {
      ...manifest,
      artifacts: manifest.artifacts.filter((a: { role: string }) => a.role !== "kernel"),
    };
    expect(lib.validateManifest(noKernel)).toContain(
      "macos-arm64 is incomplete: needs rootfs-ext4, kernel, initrd",
    );
    const linuxOnly = lib.buildManifest({
      parts: [await partFor(dir, "linux-amd64")],
      ...MANIFEST_ARGS,
    });
    expect(lib.validateManifest(linuxOnly)).toEqual([]);
    expect(lib.validateManifest(linuxOnly, { requireAllPlatforms: true })).toContain(
      "macos-arm64 is missing",
    );
  });

  it("rejects a second artifact for the same role", async () => {
    const manifest = await fullManifest(versionDir());
    const doubled = { ...manifest, artifacts: [...manifest.artifacts, manifest.artifacts[0]] };
    expect(lib.validateManifest(doubled).join("\n")).toMatch(/second linux-amd64\/rootfs-tar/);
  });

  it("finds an artifact whose bytes changed after the manifest was built", async () => {
    const dir = versionDir();
    const manifest = await fullManifest(dir);
    expect(await lib.fileErrors(dir, manifest)).toEqual([]);
    writeFileSync(path.join(dir, manifest.artifacts[1].file), randomBytes(1024));
    expect(await lib.fileErrors(dir, manifest)).toEqual([
      `${manifest.artifacts[1].file} does not match its sha256`,
    ]);
  });

  it("writes parts, builds and checks a manifest from the command line", () => {
    const dir = versionDir();
    const run = (...args: string[]) => execFileSync("node", [CLI, ...args], { encoding: "utf8" });
    const files = [
      ["linux-amd64", "rootfs-tar"],
      ["macos-arm64", "rootfs-ext4"],
      ["macos-arm64", "kernel"],
      ["macos-arm64", "initrd"],
    ];
    for (const [platform, role] of files) {
      writeFileSync(path.join(dir, lib.artifactFile(RV, platform, role)), randomBytes(2048));
    }
    const common = [
      "--dir",
      dir,
      "--runtime-version",
      RV,
      "--image-digest",
      DIGEST,
      "--pg-major",
      "17",
    ];
    expect(
      run("part", ...common, "--platform", "linux-amd64", "--entry", "rootfs-tar=4096,8192"),
    ).toBe("parts-linux-amd64.json: 1 artifact(s)\n");
    run(
      "part",
      ...common,
      "--platform",
      "macos-arm64",
      "--entry",
      "rootfs-ext4=4096,4096",
      "--entry",
      "kernel=100,100",
      "--entry",
      "initrd=100,100",
    );
    expect(
      run(
        "build",
        "--dir",
        dir,
        "--image-version",
        "2.4.0",
        "--revision",
        "1",
        "--image",
        "docker.io/snapotter/snapotter",
        "--index-digest",
        DIGEST,
        "--min-shell-version",
        "0.1.0",
        "--source-revision",
        "1".repeat(40),
      ),
    ).toBe("runtime-manifest.json: 2.4.0-r1, 4 artifacts\n");
    expect(run("check", "--dir", dir, "--require-all-platforms")).toBe(
      "ok 2.4.0-r1: 4 artifacts\n",
    );
    const missing = spawnSync(
      "node",
      [CLI, "part", ...common, "--platform", "macos-arm64", "--entry", "kernel=1,1"],
      { encoding: "utf8" },
    );
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("macos-arm64 needs entries for initrd, kernel, rootfs-ext4");
  });

  it("carries an optional rootfs-vhdx with its filesystem UUID and decompressed sha256", async () => {
    const dir = versionDir();
    const disk = { fsUuid: UUID, unpackedSha256: "c".repeat(64) };
    const part = await partFor(dir, "linux-amd64");
    writeFileSync(path.join(dir, lib.artifactFile(RV, "linux-amd64", "rootfs-vhdx")), "x");
    part.artifacts.unshift(
      await lib.artifactEntry(dir, RV, "linux-amd64", "rootfs-vhdx", 9000, 9000, DIGEST, disk),
    );
    const manifest = lib.buildManifest({
      parts: [part, await partFor(dir, "macos-arm64")],
      ...MANIFEST_ARGS,
    });
    expect(lib.validateManifest(manifest, { requireAllPlatforms: true })).toEqual([]);
    expect(manifest.artifacts.map((a: { role: string }) => a.role)).toEqual([
      "rootfs-tar",
      "rootfs-vhdx",
      "rootfs-ext4",
      "kernel",
      "initrd",
    ]);
    expect(manifest.artifacts[1]).toMatchObject({
      file: "snapotter-runtime-2.4.0-r1-linux-amd64-rootfs.vhdx.zst",
      fs_uuid: UUID,
      unpacked_sha256: "c".repeat(64),
    });
    const vhdxOnly = structuredClone(manifest);
    vhdxOnly.artifacts.splice(0, 1);
    expect(lib.validateManifest(vhdxOnly)).toContain("linux-amd64 is incomplete: needs rootfs-tar");
    const noUuid = structuredClone(manifest);
    delete noUuid.artifacts[1].fs_uuid;
    expect(lib.validateManifest(noUuid)).toContain("artifacts[1]: missing fs_uuid");
    const upper = structuredClone(manifest);
    upper.artifacts[1].fs_uuid = UUID.toUpperCase();
    expect(lib.validateManifest(upper)).toContain("artifacts[1]: fs_uuid must be a lowercase UUID");
    const shortHash = structuredClone(manifest);
    shortHash.artifacts[1].unpacked_sha256 = "abc";
    expect(lib.validateManifest(shortHash)).toContain(
      "artifacts[1]: unpacked_sha256 must be 64 lowercase hex",
    );
    const onTheTar = structuredClone(manifest);
    onTheTar.artifacts[0].fs_uuid = UUID;
    expect(lib.validateManifest(onTheTar)).toContain("artifacts[0]: unknown key fs_uuid");
    const onMac = structuredClone(manifest);
    onMac.artifacts[1].platform = "macos-arm64";
    expect(lib.validateManifest(onMac).join("\n")).toContain("macos-arm64 has no rootfs-vhdx");
  });

  it("takes the disk's UUID and hash on its part entry only", () => {
    const dir = versionDir();
    for (const role of ["rootfs-tar", "rootfs-vhdx"]) {
      writeFileSync(path.join(dir, lib.artifactFile(RV, "linux-amd64", role)), randomBytes(64));
    }
    const part = (...entries: string[]) =>
      spawnSync(
        "node",
        [
          CLI,
          "part",
          "--dir",
          dir,
          "--runtime-version",
          RV,
          "--image-digest",
          DIGEST,
          "--pg-major",
          "17",
          "--platform",
          "linux-amd64",
          ...entries.flatMap((e) => ["--entry", e]),
        ],
        { encoding: "utf8" },
      );
    const sha = "d".repeat(64);
    const ok = part("rootfs-tar=4096,8192", `rootfs-vhdx=9000,9000,${UUID},${sha}`);
    expect(ok.stdout).toBe("parts-linux-amd64.json: 2 artifact(s)\n");
    const bare = part("rootfs-tar=4096,8192", "rootfs-vhdx=9000,9000");
    expect(bare.status).toBe(1);
    expect(bare.stderr).toContain("only a rootfs-vhdx entry carries fs_uuid,unpacked_sha256");
    const onTar = part(`rootfs-tar=4096,8192,${UUID},${sha}`);
    expect(onTar.status).toBe(1);
    const vhdxAlone = part(`rootfs-vhdx=9000,9000,${UUID},${sha}`);
    expect(vhdxAlone.status).toBe(1);
    expect(vhdxAlone.stderr).toContain("linux-amd64 needs entries for rootfs-tar");
  });

  it("treats prototype property names as unknown platforms", async () => {
    const manifest = await fullManifest(versionDir());
    for (const platform of ["constructor", "__proto__", "toString"]) {
      const bad = structuredClone(manifest);
      bad.artifacts[0].platform = platform;
      expect(lib.validateManifest(bad).join("\n")).toContain("unknown platform");
      expect(() => lib.artifactFile(RV, platform, "kernel")).toThrow(/has no kernel/);
    }
  });

  it("rejects file names that leave the directory", async () => {
    const dir = versionDir();
    const manifest = await fullManifest(dir);
    const bad = structuredClone(manifest);
    bad.artifacts[0].file = "../x";
    expect(lib.validateManifest(bad).join("\n")).toMatch(/file must be/);
    expect(await lib.fileErrors(dir, bad)).toEqual(["../x is not a bare file name"]);
  });

  it("rejects bad digests, sizes, timestamps and image references", async () => {
    const manifest = await fullManifest(versionDir());
    const mutate = (fn: (m: typeof manifest) => void) => {
      const copy = structuredClone(manifest);
      fn(copy);
      return lib.validateManifest(copy);
    };
    expect(
      mutate((m) => {
        m.artifacts[0].sha256 = "A".repeat(64);
      }).join("\n"),
    ).toMatch(/sha256/);
    expect(
      mutate((m) => {
        m.artifacts[0].sha256 = "a".repeat(63);
      }).join("\n"),
    ).toMatch(/sha256/);
    for (const bad of [0, -1, 1.5, "5"]) {
      expect(
        mutate((m) => {
          m.artifacts[0].size = bad;
        }).join("\n"),
      ).toMatch(/size must be/);
    }
    expect(
      mutate((m) => {
        m.built_at = "2026-13-45T99:00:00Z";
      }).join("\n"),
    ).toMatch(/built_at/);
    expect(
      mutate((m) => {
        m.image = "docker.io/x\ny";
      }).join("\n"),
    ).toMatch(/image must be/);
    expect(
      mutate((m) => {
        m.artifacts[2].image_digest = `sha256:${"c".repeat(64)}`;
      }).join("\n"),
    ).toContain("macos-arm64 artifacts come from different images");
  });

  it("reports a missing file and a size mismatch", async () => {
    const dir = versionDir();
    const manifest = await fullManifest(dir);
    const file = manifest.artifacts[0].file;
    writeFileSync(path.join(dir, file), randomBytes(10));
    rmSync(path.join(dir, manifest.artifacts[1].file));
    expect(await lib.fileErrors(dir, manifest)).toEqual([
      `${file} is 10 bytes, the manifest says 1024`,
      `${manifest.artifacts[1].file} is missing`,
    ]);
  });

  it("serializes to exact bytes", () => {
    const text = lib.serializeManifest({ schema: 1, artifacts: [] });
    expect(text).toBe('{\n  "schema": 1,\n  "artifacts": []\n}\n');
  });

  it("names an unknown platform on the command line", () => {
    const dir = versionDir();
    const run = spawnSync(
      "node",
      [
        CLI,
        "part",
        "--dir",
        dir,
        "--platform",
        "nope",
        "--runtime-version",
        RV,
        "--image-digest",
        DIGEST,
        "--pg-major",
        "17",
      ],
      { encoding: "utf8" },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("unknown platform nope");
  });
});
