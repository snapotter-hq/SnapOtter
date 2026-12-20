import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const IMAGE_ENV = path.join(root, "docker/desktop/image-env.py");
const CHECK_TAR = path.join(root, "docker/desktop/check-runtime-tar.py");
const ASSEMBLE = path.join(root, "docker/desktop/assemble-rootfs.sh");
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function imageEnv(config: unknown) {
  return spawnSync("python3", ["-I", IMAGE_ENV], {
    input: JSON.stringify(config),
    encoding: "utf8",
  });
}

function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "so-desktop-env-"));
  made.push(dir);
  return dir;
}

// Writes a tar stream like the export's, then lets `mutate` break one rule.
const BUILD_TAR = `
import io, sys, tarfile
mutate = sys.argv[1]
rv = "0.0.0-r1"
def add(tar, name, data=b"", mode=0o644, uid=0, pax=None):
    info = tarfile.TarInfo(name)
    info.size, info.mode, info.uid, info.gid = len(data), mode, uid, 0
    if pax: info.pax_headers = pax
    tar.addfile(info, io.BytesIO(data))
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.PAX_FORMAT) as tar:
    add(tar, "./etc/hosts", b"127.0.0.1\\tlocalhost\\n127.0.1.1\\tsnapotter\\n::1\\tlocalhost ip6-localhost ip6-loopback\\n")
    add(tar, "./etc/hostname", b"snapotter\\n")
    add(tar, "./etc/resolv.conf")
    add(tar, "./etc/snapotter/runtime-version", (rv + "\\n").encode())
    add(tar, "./etc/snapotter/image-env", b"export SNAPOTTER_OFFICIAL_CONTAINER=1\\ncd /app/apps/api\\n")
    for shim in ("s6-setuidgid", "chown", "install", "halt"):
        add(tar, "./opt/snapotter-desktop/shim/" + shim, b"#!/bin/sh\\n", mode=0o755, uid=1000 if mutate == "owner" else 0)
    add(tar, "./package/admin/s6-overlay-helpers-0.1.1.0/command/s6-overlay-suexec", b"x", mode=0o4755)
    add(tar, "./usr/lib/gst-ptp-helper", b"x", mode=0o755, pax={"SCHILY.xattr.security.capability": "cap"})
    add(tar, "./usr/local/bin/entrypoint.sh", b"#!/bin/sh\\n", mode=0o755)
    fix = b"set -eu\\ninstall -d -o postgres -g postgres -m 2775 /run/postgresql\\n"
    add(tar, "./usr/local/bin/embedded-postgres-bootstrap.sh", b"set -eu\\n" if mutate == "no-fix" else fix, mode=0o755)
    if mutate != "no-guard":
        add(tar, "./app/apps/api/src/plugins/desktop-guard.ts", b"export {};\\n")
    if mutate == "dockerenv":
        add(tar, "./.dockerenv")
`;

function checkTar(mutate: string) {
  const dir = scratch();
  const tar = path.join(dir, "rootfs.tar");
  const built = spawnSync("python3", ["-I", "-c", BUILD_TAR, mutate], { maxBuffer: 1 << 24 });
  writeFileSync(tar, built.stdout);
  return spawnSync("sh", ["-c", `python3 -I "${CHECK_TAR}" 0.0.0-r1 < "${tar}"`], {
    encoding: "utf8",
  });
}

describe("image-env.py", () => {
  it("quotes every value so sourcing it gives the image's env back", () => {
    const dir = scratch();
    const res = imageEnv({
      Env: ["PATH=/usr/bin:/bin", "A=it's $HOME `x`", "SNAPOTTER_OFFICIAL_CONTAINER=1"],
      WorkingDir: dir,
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("export SNAPOTTER_OFFICIAL_CONTAINER=1\n");
    const file = path.join(dir, "image-env");
    writeFileSync(file, res.stdout);
    const sourced = spawnSync("sh", ["-c", `. "${file}"; printf '%s|%s' "$A" "$PWD"`], {
      encoding: "utf8",
    });
    expect(sourced.stdout).toBe(`it's $HOME \`x\`|${dir}`);
  });

  it("ends with a cd to the working directory", () => {
    const lines = imageEnv({ Env: ["A=1"], WorkingDir: "/app/apps/api" })
      .stdout.trim()
      .split("\n");
    expect(lines.at(-1)).toBe("cd /app/apps/api");
  });

  it("writes no cd without a working directory and no exports without an env", () => {
    const out = imageEnv({ Env: null, WorkingDir: "" }).stdout;
    expect(out).not.toMatch(/^(export|cd) /m);
  });

  it("refuses an Env entry that isn't KEY=VALUE", () => {
    const res = imageEnv({ Env: ["BAD-KEY=x"], WorkingDir: "/" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("unexpected Env entry");
  });
});

describe("export scripts", () => {
  it("parse", () => {
    for (const [shell, file] of [
      ["bash", "docker/desktop/build-runtime.sh"],
      ["bash", "docker/desktop/check-runtime.sh"],
      ["sh", "docker/desktop/assemble-rootfs.sh"],
      ["sh", "docker/desktop/check-runtime-ext4.sh"],
      ["sh", "docker/desktop/make-vhdx.sh"],
      ["sh", "docker/desktop/check-runtime-vhdx.sh"],
    ]) {
      expect(spawnSync(shell, ["-n", path.join(root, file)]).status, file).toBe(0);
    }
  });

  it("check-runtime-tar.py passes a tree that follows the rules and names each break", () => {
    const good = checkTar("none");
    expect(good.status, good.stdout).toBe(0);
    expect(good.stdout).toMatch(
      /^tar checks passed: \d+ entries, 1 set-id files, 1 with file capabilities$/m,
    );
    const dockerenv = checkTar("dockerenv");
    expect(dockerenv.status).toBe(1);
    expect(dockerenv.stdout).toContain("FAIL /.dockerenv is still there");
    const owner = checkTar("owner");
    expect(owner.stdout).toContain(
      "FAIL opt/snapotter-desktop/shim/s6-setuidgid must be a root-owned 0755 file",
    );
    const noFix = checkTar("no-fix");
    expect(noFix.status).toBe(1);
    expect(noFix.stdout).toContain("FAIL the image predates the /run/postgresql fix (#4504)");
    const noGuard = checkTar("no-guard");
    expect(noGuard.status).toBe(1);
    expect(noGuard.stdout).toContain("FAIL the image has no desktop guard");
  });

  // A stub export with no xattrs, so it unpacks without root.
  const STUB_EXPORT = `
import io, sys, tarfile
fix, guard, pg_run = sys.argv[1] == "1", sys.argv[2] == "1", sys.argv[3]
def add(tar, name, data):
    info = tarfile.TarInfo(name)
    info.size = len(data)
    tar.addfile(info, io.BytesIO(data))
with tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.PAX_FORMAT) as tar:
    line = b"install -d -o postgres -g postgres -m 2775 /run/postgresql\\n" if fix else b""
    add(tar, "./usr/local/bin/embedded-postgres-bootstrap.sh", b"set -eu\\n" + line)
    if guard:
        add(tar, "./app/apps/api/src/plugins/desktop-guard.ts", b"export {};\\n")
    if pg_run:
        add(tar, "./etc/s6-overlay/s6-rc.d/postgres/run", open(pg_run, "rb").read())
        info = tarfile.TarInfo("./usr/lib/postgresql/17")
        info.type = tarfile.DIRTYPE
        info.mode = 0o755
        tar.addfile(info)
`;

  // assemble-rootfs.sh runs under GNU tar in the Linux export helper and
  // passes --xattrs-include, which bsdtar (macOS) rejects. Probe for a tar that
  // takes the flag, the way the helper's does: gtar when the host tar is bsdtar.
  // Linux hosts always have one, so these tests only skip elsewhere.
  function gnuTar(): string | undefined {
    for (const bin of ["tar", "gtar"]) {
      const probe = spawnSync(bin, [
        "--xattrs",
        "--xattrs-include=*",
        "-cf",
        "-",
        "-T",
        "/dev/null",
      ]);
      if (probe.status === 0) return bin;
    }
    return undefined;
  }
  const tarBin = gnuTar();
  const skipAssemble = tarBin === undefined && process.platform !== "linux";

  function tarPath(): string {
    if (tarBin === undefined || tarBin === "tar") return process.env.PATH ?? "";
    const shim = scratch();
    const which = spawnSync("sh", ["-c", `command -v ${tarBin}`], { encoding: "utf8" });
    symlinkSync(which.stdout.trim(), path.join(shim, "tar"));
    return `${shim}:${process.env.PATH ?? ""}`;
  }

  function assemble(fix: boolean, guard: boolean, pgRun?: string) {
    const work = scratch();
    writeFileSync(path.join(work, "image-env"), "");
    const stub = spawnSync("python3", [
      "-I",
      "-c",
      STUB_EXPORT,
      fix ? "1" : "0",
      guard ? "1" : "0",
      pgRun ?? "",
    ]);
    const res = spawnSync("sh", [ASSEMBLE, "linux-amd64", "0.0.0-r1", work], {
      input: stub.stdout,
      encoding: "utf8",
      env: { ...process.env, PATH: tarPath() },
    });
    return { ...res, work };
  }

  it.skipIf(skipAssemble)(
    "assemble-rootfs.sh refuses an image without the #4504 fix or the desktop guard",
    () => {
      const noFix = assemble(false, true);
      expect(noFix.status).toBe(1);
      expect(noFix.stderr).toContain("this image predates the /run/postgresql fix (#4504)");
      const noGuard = assemble(true, false);
      expect(noGuard.status).toBe(1);
      expect(noGuard.stderr).toContain("this image has no desktop guard");
    },
  );

  it.skipIf(skipAssemble)(
    "assemble-rootfs.sh adds the desktop Postgres settings to the postgres service script",
    () => {
      const real = path.join(root, "docker/s6/s6-rc.d/postgres/run");
      const ok = assemble(true, true, real);
      expect(ok.status, ok.stderr).toBe(0);
      const run = readFileSync(
        path.join(ok.work, "rootfs/etc/s6-overlay/s6-rc.d/postgres/run"),
        "utf8",
      );
      expect(run).toContain(
        `  -c "wal_buffers=\${EMBEDDED_PG_WAL_BUFFERS:-1MB}" \\\n  -c shared_buffers=64MB -c max_connections=30 -c work_mem=4MB\n`,
      );
      expect(run).toContain("exec_with_server_env s6-setuidgid postgres");

      const drifted = path.join(scratch(), "run");
      writeFileSync(drifted, "#!/bin/sh\nexec postgres -D /data/postgres\n");
      const bad = assemble(true, true, drifted);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain("the postgres service script changed");
    },
  );
});
