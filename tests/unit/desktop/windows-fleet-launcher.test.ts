import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = process.cwd();
const script = path.join(root, "apps/desktop/scripts/windows-fleet.sh");
const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function executable(dir: string, name: string, body: string): void {
  const file = path.join(dir, name);
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), "so-windows-fleet-"));
  made.push(dir);
  const repo = path.join(dir, "repo");
  const bin = path.join(dir, "bin");
  const mktemp = path.join(dir, "launcher-remote");
  const capture = path.join(dir, "capture");
  const calls = path.join(dir, "calls.log");
  mkdirSync(path.join(repo, "apps/desktop/scripts"), { recursive: true });
  mkdirSync(path.join(repo, "apps/desktop/ui/dist"), { recursive: true });
  mkdirSync(path.join(repo, "apps/desktop/wsl-launcher/dist"), { recursive: true });
  mkdirSync(bin, { recursive: true });
  mkdirSync(capture, { recursive: true });
  copyFileSync(script, path.join(repo, "apps/desktop/scripts/windows-fleet.sh"));
  writeFileSync(path.join(repo, "apps/desktop/keep.txt"), "keep\n");
  writeFileSync(path.join(repo, "apps/desktop/ui/dist/index.html"), "<html></html>\n");
  spawnSync("git", ["init", "-q"], { cwd: repo });

  executable(
    bin,
    "pnpm",
    `printf 'pnpm %s\\n' "$*" >> "$CALL_LOG"
exit 0`,
  );
  executable(
    bin,
    "tar",
    `args=()
for arg in "$@"; do
  if [ "$arg" = "--no-mac-metadata" ]; then continue; fi
  args+=("$arg")
done
exec /usr/bin/tar "\${args[@]}"`,
  );
  executable(
    bin,
    "ssh",
    `printf 'ssh %s\\n' "$*" >> "$CALL_LOG"
if [ "$1" = "ubuntu_gpu" ]; then
  case "\${2:-}" in
    *mktemp*)
      mkdir -p "$FAKE_MKTEMP/wsl-launcher/dist"
      printf '%s\\n' "$FAKE_MKTEMP"
      ;;
    *build.sh*)
      cat >/dev/null
      mkdir -p "$FAKE_MKTEMP/wsl-launcher/dist"
      printf 'built\\n' > "$FAKE_MKTEMP/wsl-launcher/dist/launcher-rootfs.tar"
      ;;
    *)
      cat >/dev/null 2>&1 || true
      ;;
  esac
else
  cat >/dev/null 2>&1 || true
fi
exit 0`,
  );
  executable(
    bin,
    "scp",
    `printf 'scp %s\\n' "$*" >> "$CALL_LOG"
src=$2
dst=$3
case "$src" in
  *launcher-rootfs.tar)
    case "$dst" in
      *:*) ;;
      *)
        mkdir -p "$(dirname "$dst")"
        printf 'built\\n' > "$dst"
        ;;
    esac
    ;;
  */src.tar)
    cp "$src" "$CAPTURE_DIR/shipped.tar"
    ;;
esac
exit 0`,
  );

  const localTar = path.join(repo, "apps/desktop/wsl-launcher/dist/launcher-rootfs.tar");
  const run = (extraEnv: Record<string, string> = {}) =>
    spawnSync(
      "bash",
      [path.join(repo, "apps/desktop/scripts/windows-fleet.sh"), "build", "fleet"],
      {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${bin}:${process.env.PATH}`,
          CALL_LOG: calls,
          CAPTURE_DIR: capture,
          FAKE_MKTEMP: mktemp,
          WINDOWS_HOST: "windows",
          LAUNCHER_BUILD_HOST: "ubuntu_gpu",
          LAUNCHER_TAR: "",
          ...extraEnv,
        },
      },
    );
  const log = () => (existsSync(calls) ? readFileSync(calls, "utf8") : "");
  const shipped = (): string =>
    spawnSync(
      "tar",
      [
        "-xOf",
        path.join(capture, "shipped.tar"),
        "apps/desktop/wsl-launcher/dist/launcher-rootfs.tar",
      ],
      {
        encoding: "utf8",
      },
    ).stdout;

  return { dir, repo, mktemp, localTar, run, log, shipped };
}

describe("windows-fleet.sh launcher tar reuse", () => {
  it("reuses the repo launcher tar instead of rebuilding on the Linux host", () => {
    const t = setup();
    writeFileSync(t.localTar, "local\n");
    const result = t.run();
    expect(result.status, result.stderr).toBe(0);
    expect(t.log()).not.toContain("ssh ubuntu_gpu");
    expect(t.log()).toContain("pnpm --filter @snapotter/desktop build");
    expect(t.shipped()).toBe("local\n");
  });

  it("reuses LAUNCHER_TAR without touching the Linux host", () => {
    const t = setup();
    const alternate = path.join(t.dir, "alternate.tar");
    writeFileSync(alternate, "alternate\n");
    const result = t.run({ LAUNCHER_TAR: alternate });
    expect(result.status, result.stderr).toBe(0);
    expect(t.log()).not.toContain("ssh ubuntu_gpu");
    expect(t.shipped()).toBe("alternate\n");
  });

  it("builds on the Linux host only when no launcher tar is available", () => {
    const t = setup();
    const result = t.run();
    expect(result.status, result.stderr).toBe(0);
    expect(t.log()).toContain("ssh ubuntu_gpu mktemp");
    expect(readFileSync(t.localTar, "utf8")).toBe("built\n");
    expect(t.shipped()).toBe("built\n");
  });

  it("rejects a missing LAUNCHER_TAR before contacting the Linux host", () => {
    const t = setup();
    const result = t.run({ LAUNCHER_TAR: path.join(t.dir, "missing.tar") });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("is not a file");
    expect(t.log()).not.toContain("ssh ubuntu_gpu");
    expect(t.log()).not.toContain("pnpm");
  });
});
