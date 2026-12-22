// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match Docker and shell interpolation syntax.
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const dockerfile = readFileSync(resolve(here, "../../../docker/Dockerfile"), "utf8");
const dockerfileTest = readFileSync(resolve(here, "../../../docker/Dockerfile.test"), "utf8");
const snapotterRun = readFileSync(
  resolve(here, "../../../docker/s6/s6-rc.d/snapotter/run"),
  "utf8",
);
const postgresReady = readFileSync(
  resolve(here, "../../../docker/s6/s6-rc.d/postgres-ready/up"),
  "utf8",
);
const redisReady = readFileSync(resolve(here, "../../../docker/s6/s6-rc.d/redis-ready/up"), "utf8");
const embeddedLib = readFileSync(resolve(here, "../../../docker/embedded-lib.sh"), "utf8");
const composeCpu = readFileSync(resolve(here, "../../../docker/docker-compose.yml"), "utf8");
const composeGpu = readFileSync(resolve(here, "../../../docker/docker-compose-gpu.yml"), "utf8");
const composeDev = readFileSync(resolve(here, "../../../docker-compose.dev.yml"), "utf8");
const composeTest = readFileSync(resolve(here, "../../../docker/docker-compose.test.yml"), "utf8");
const trivyIgnore = readFileSync(resolve(here, "../../../.trivyignore"), "utf8");

function stageBody(stageName: string): string {
  const lines = dockerfile.split(/\r?\n/);
  const start = lines.findIndex((line) =>
    new RegExp(`^FROM\\s+.*\\s+AS\\s+${stageName}$`).test(line),
  );
  expect(start).toBeGreaterThanOrEqual(0);

  const next = lines.findIndex((line, index) => index > start && /^FROM\s+/.test(line));
  return lines.slice(start, next === -1 ? undefined : next).join("\n");
}

describe("Dockerfile build args", () => {
  it("pins every external Dockerfile base image to an immutable digest", () => {
    for (const [name, source] of [
      ["Dockerfile", dockerfile],
      ["Dockerfile.test", dockerfileTest],
    ] as const) {
      const externalBases = source
        .split(/\r?\n/)
        .filter((line) => /^FROM\s+/.test(line))
        .filter((line) => !/^FROM\s+(?:libheif-base-|base-)\$\{/.test(line));

      expect(externalBases.length, `${name} should contain external bases`).toBeGreaterThan(0);
      for (const base of externalBases) {
        expect(base, `${name} base is mutable: ${base}`).toMatch(
          /@sha256:[a-f0-9]{64}(?:\s+AS\s+\S+)?$/,
        );
      }
    }
  });

  it("runs both runtime arches, and the libraries copied into them, on Ubuntu 24.04", () => {
    // arm64 on Debian 12 was the sole source of every unfixed HIGH the release
    // gate allowed (IMG-20260726-005, #4279). A builder stage on bookworm is
    // fine; a runtime or ABI-matched library base going back to Debian is not.
    const fromLine = (stage: string) =>
      dockerfile.split(/\r?\n/).find((line) => new RegExp(`\\sAS\\s+${stage}$`).test(line)) ?? "";
    for (const stage of ["base-linux-arm64", "libheif-base-arm64", "libheif-base-amd64"]) {
      expect(fromLine(stage), stage).toMatch(/^FROM ubuntu:24\.04@sha256:[a-f0-9]{64} AS /);
    }
    expect(fromLine("base-linux-amd64")).toMatch(/^FROM nvidia\/cuda:[^ ]+-ubuntu24\.04@sha256:/);
    // Neither base has Node, so the production stage must copy it in for both.
    const production = stageBody("production");
    expect(production).toContain("COPY --from=node-bins /usr/local/bin/node /usr/local/bin/");
  });

  it("builds every Node stage on the patched 22.23.4 release (CVE-2026-111497)", () => {
    for (const [name, source] of [
      ["Dockerfile", dockerfile],
      ["Dockerfile.test", dockerfileTest],
    ] as const) {
      const nodeBases = source
        .split(/\r?\n/)
        .filter((line) => /^FROM\s+(?:--platform=\S+\s+)?node:/.test(line));

      expect(nodeBases.length, `${name} should contain Node stages`).toBeGreaterThan(0);
      for (const base of nodeBases) {
        expect(base, `${name} Node base is not 22.23.4: ${base}`).toMatch(
          /^FROM\s+(?:--platform=\S+\s+)?node:22\.23\.4-bookworm@sha256:[a-f0-9]{64}(?:\s+AS\s+\S+)?$/,
        );
      }
    }
  });

  it("pins fixed Go toolchains and checksummed dependency overrides for shipped binaries", () => {
    // The version tag is the contract. The digest only has to be present, which
    // the immutability test above enforces, so a Dependabot digest bump for the
    // same release doesn't fail this test.
    const goBuilders = dockerfile.match(/golang:1\.27\.3-bookworm@sha256:[a-f0-9]{64}/g) ?? [];
    expect(goBuilders).toHaveLength(2);

    // Transitive modules pinned above what the application itself requires, so
    // a vulnerable version can be patched without unpinning the application.
    // x/image and x/text are linked into both binaries (x/text 0.38.0 carried
    // CVE-2026-56852, fixed in 0.39.0, and 0.39.0 carried CVE-2026-56851, fixed
    // in 0.41.0; x/image 0.43.0 carried CVE-2026-46603, fixed in 0.45.0). x/sys is only in caire's graph; pdfcpu
    // has no dependency on it. caire resolved x/sys 0.22.0, which carries
    // CVE-2026-39824 (fixed in 0.44.0): Windows-only code, but Trivy flags the
    // module version compiled into the shipped binary.
    const sharedPins = ["golang.org/x/image v0.45.0", "golang.org/x/text v0.41.0"];
    for (const contract of [
      {
        stage: "caire-builder",
        directory: "caire",
        application: "github.com/esimov/caire v1.5.0",
        pins: [...sharedPins, "golang.org/x/sys v0.47.0"],
      },
      {
        stage: "pdfcpu-builder",
        directory: "pdfcpu",
        application: "github.com/pdfcpu/pdfcpu v0.13.0",
        // pdfcpu resolved x/crypto 0.52.0, which carries CVE-2026-56854 (fixed
        // in 0.55.0).
        pins: [...sharedPins, "golang.org/x/crypto v0.55.0"],
      },
    ]) {
      const modulePath = resolve(root, `docker/go-tools/${contract.directory}/go.mod`);
      const checksumPath = resolve(root, `docker/go-tools/${contract.directory}/go.sum`);

      expect(existsSync(modulePath), `${contract.directory} go.mod must be committed`).toBe(true);
      expect(existsSync(checksumPath), `${contract.directory} go.sum must be committed`).toBe(true);
      if (!existsSync(modulePath) || !existsSync(checksumPath)) continue;

      const module = readFileSync(modulePath, "utf8");
      const checksums = readFileSync(checksumPath, "utf8");
      const stage = stageBody(contract.stage);

      expect(module).toContain(contract.application);
      expect(checksums).toContain(`${contract.application} h1:`);
      for (const pin of contract.pins) {
        expect(module, `${contract.directory} go.mod must pin ${pin}`).toContain(pin);
        expect(checksums, `${contract.directory} go.sum must checksum ${pin}`).toContain(
          `${pin} h1:`,
        );
      }
      expect(stage).toContain(
        `COPY docker/go-tools/${contract.directory}/go.mod docker/go-tools/${contract.directory}/go.sum ./`,
      );
      expect(stage).toContain("go mod download");
      expect(stage).toContain("go mod verify");
      expect(stage).toContain("-mod=readonly");
    }

    // The pins above are the fix. A suppression would hide the finding instead.
    expect(trivyIgnore).not.toContain("CVE-2026-33809");
    expect(trivyIgnore).not.toContain("CVE-2026-39824");
  });

  it("verifies every downloaded Docker build input against repository-controlled hashes", () => {
    for (const [name, source] of [
      ["Dockerfile", dockerfile],
      ["Dockerfile.test", dockerfileTest],
    ] as const) {
      expect(source, `${name} must pin libheif bytes`).toContain(
        "d0c02b4b0e978f34a1974b6f3eea7975a537bf7a9195ffeea38e7242ff316fdd",
      );
      // libde265 is built from source too: it is the decoder a .heic upload
      // actually reaches, and the distro 1.0.x lines carry unfixed advisories.
      expect(source, `${name} must pin libde265 bytes`).toContain(
        "554228bd17788c99a7e63b37ab5634722190e6e2bf60c1dcb01cef328e133905",
      );
      expect(source, `${name} must verify downloads`).toContain("sha256sum --check --strict");
      // The source build is worthless if libheif silently links the distro copy.
      expect(source, `${name} must prove libheif linked the source libde265`).toContain(
        "readelf -d /opt/libheif/lib/libheif.so | grep -q 'NEEDED.*libde265'",
      );
    }

    for (const digest of [
      "d502599878eb29af3ae5f0cb5d559134df96534125d452c7a0674a5bad2c5ecf",
      "b651c8bfd5a0a2f6650d6c0830131747ef67a1d9c0475b1399626611419e2205",
      "0144068502a1eddd2a0280ede10ef607d1ec592ce819940991203941564e8e76",
      // Redis source tarball. Replaced the packages.redis.io keyring hash when
      // Redis moved to a source build for larger kernel page sizes (#734).
      "4ffc64a954d3be793535cac41706bd2d081ebc06a4dc565772fd638f47a3390d",
      "8b22a2eaca4bf0b27a43d36e65c89d2701738f628d1abd0cea5569619f66f785",
      "6dbcde158a3e78b9bb141d7bcb5ccb421e563523babbe2c64470e76f4fd02dae",
      "59289456ab1761e277bd456a95e737c06b03ede99158beb24f12b165a904f478",
      "de86b035655accff8d4010f1a221fdf50d353cb7b1422ba26f14a0db92612cfa",
    ]) {
      expect(dockerfile, `Dockerfile is missing literal SHA-256 ${digest}`).toContain(digest);
    }
    expect(dockerfile).not.toContain('curl -fsSL -O "${base}/${f}.sha256"');
  });

  it("decodes camera RAW with the source-built LibRaw, never the distro package", () => {
    // The distro libraw (0.20 on Debian 12, 0.21 on Ubuntu 24.04) predates the
    // upstream fix for arbitrary-code-execution CVEs and dcraw_emu runs on
    // user-supplied uploads, so the distro package must not be installed and
    // /usr/local/bin must win the PATH lookup.
    expect(stageBody("libraw-builder")).toContain("LibRaw-${LIBRAW_VERSION}.tar.gz");

    const production = stageBody("production");
    expect(production).not.toContain("libraw-bin");
    expect(production).not.toContain("libraw-dev");
    expect(production).toContain(
      "COPY --from=libraw-builder /opt/libraw/bin/dcraw_emu /usr/local/bin/",
    );
    expect(production).toContain('[ "$(command -v dcraw_emu)" = "/usr/local/bin/dcraw_emu" ]');

    // The purge step's --auto-remove can strip a shared library the source
    // build needs; the decoder has to be re-checked after it runs.
    const purgeIndex = production.indexOf("apt-get purge -y --auto-remove");
    expect(purgeIndex).toBeGreaterThanOrEqual(0);
    expect(production.slice(purgeIndex)).toContain("dcraw_emu 2>&1 | grep -q 'dcraw emulator'");
  });

  it("pins Compose infrastructure images while keeping their major-version labels", () => {
    for (const [name, compose] of [
      ["docker-compose.yml", composeCpu],
      ["docker-compose-gpu.yml", composeGpu],
      ["docker-compose.dev.yml", composeDev],
      ["docker-compose.test.yml", composeTest],
    ] as const) {
      expect(compose, `${name} must pin PostgreSQL 17`).toMatch(
        /image:\s*postgres:17-alpine@sha256:[a-f0-9]{64}/,
      );
      expect(compose, `${name} must pin Redis 8`).toMatch(
        /image:\s*redis:8-alpine@sha256:[a-f0-9]{64}/,
      );
    }
  });

  it("keeps the Pandoc version default in the production stage", () => {
    const production = stageBody("production");
    const argMatch = production.match(/^ARG PANDOC_VERSION=(.+)$/m);

    expect(argMatch?.[1]).toMatch(/^\d+\.\d+(?:\.\d+)?$/);
    expect(production.indexOf("ARG PANDOC_VERSION=")).toBeLessThan(
      production.indexOf("pandoc-${PANDOC_VERSION}"),
    );
  });

  it("keeps the amd64 CUDA base on the cu128 runtime family for Blackwell", () => {
    const baseLine = dockerfile
      .split(/\r?\n/)
      .find((line) => line.includes(" AS base-linux-amd64"));

    // CUDA 12.8 is the first toolkit with sm_120 kernels and matches the
    // cu128 torch/torchvision pins in docker/feature-manifest.json. CUDA 12.9
    // raises the driver floor to R575, which strands common 570.x hosts.
    expect(baseLine).toContain("nvidia/cuda:12.8.");
    expect(baseLine).toContain("cudnn-runtime-ubuntu24.04");
    expect(baseLine).not.toContain("nvidia/cuda:12.9.");
  });

  it("never asks apt to upgrade a held libcublas-12-8 from the CUDA base (#6553)", () => {
    const production = stageBody("production");

    // The 12.8 CUDA base ships libcublas-12-8 and marks it held. NVIDIA's apt
    // repo carries a newer build, so an unconditional install asks apt to
    // change a held package and fails the amd64 build. Keep the base's copy
    // (the hold matches its CUDA 12.8.1 libraries) and only install when absent.
    expect(production).not.toContain("--allow-change-held-packages");
    const install = production.match(
      /&& if ([^;]*\blibcublas-12-8\b[^;]*); then \\\n\s+apt-get install -y --no-install-recommends libcublas-12-8;/,
    );
    const condition = install?.[1]?.trim() ?? "";
    expect(condition, "libcublas-12-8 install must require the package to be missing").toMatch(
      /^!\s*dpkg -s libcublas-12-8\b[\s\S]*&&\s*apt-cache show libcublas-12-8\b/,
    );
    expect(condition, "an || fallback would bypass the missing-package guard").not.toContain("||");
  });

  it("avoids secret-scanner build arg names for public PostHog browser config", () => {
    const dockerArgOrEnvNames = [...dockerfile.matchAll(/^(?:ARG|ENV)\s+([A-Za-z0-9_]+)/gm)].map(
      (match) => match[1],
    );

    expect(dockerArgOrEnvNames).not.toContain("SNAPOTTER_POSTHOG_KEY");
    expect(dockerfile).toContain("SNAPOTTER_POSTHOG_PROJECT_ID");
  });

  it("removes distro-generated snakeoil TLS material after embedded database install", () => {
    const production = stageBody("production");
    const installIndex = production.indexOf("postgresql-17 postgresql-client-17");
    const removeIndex = production.indexOf("/etc/ssl/private/ssl-cert-snakeoil.key");

    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(removeIndex).toBeGreaterThan(installIndex);
    expect(production).toContain("/etc/ssl/certs/ssl-cert-snakeoil.pem");
  });

  it("purges build-only compiler and header packages before the final image", () => {
    const production = stageBody("production");
    const venvIndex = production.indexOf("python3 -m venv /opt/venv");
    const purgeIndex = production.indexOf("apt-get purge -y --auto-remove");

    expect(venvIndex).toBeGreaterThanOrEqual(0);
    expect(purgeIndex).toBeGreaterThan(venvIndex);
    expect(production.slice(purgeIndex)).toContain("python3-dev");
    expect(production.slice(purgeIndex)).toContain("gcc");
    expect(production.slice(purgeIndex)).toContain("g++");
    expect(production.slice(purgeIndex)).toContain("libopenexr-dev");
    expect(production.slice(purgeIndex)).toContain("libcurl4-openssl-dev");
    expect(production.slice(purgeIndex)).toContain("libffi-dev");
    expect(production.slice(purgeIndex)).toContain("libgcc-12-dev");
    expect(production.slice(purgeIndex)).toContain("libwebp-dev");
    expect(production.slice(purgeIndex)).toContain("dpkg-dev");
    expect(production.slice(purgeIndex)).toContain("libc6-dev");
    expect(production.slice(purgeIndex)).toContain("linux-libc-dev");
    expect(production.slice(purgeIndex)).toContain("libpq-dev");
  });

  it("pins the Python venv setuptools package to the fixed CVE version", () => {
    const production = stageBody("production");

    expect(production).toContain('"setuptools==83.0.0"');
    expect(production).toContain('"wheel==0.47.0"');
    expect(production).toContain('"jaraco.context==6.1.0"');
    expect(production).toContain("setuptools/_vendor/wheel-*.dist-info");
    expect(production).toContain("jaraco_context-6.1.0.dist-info");
    expect(production).not.toContain("pip install wheel setuptools");
  });

  it("does not require pnpm or a root HOME at production runtime", () => {
    const production = stageBody("production");

    expect(production).toContain("corepack disable pnpm");
    expect(production).not.toContain('CMD ["pnpm"');
    expect(production).toContain('CMD ["node", "--conditions=snapotter-prod"');
    expect(snapotterRun).not.toContain("pnpm");
    expect(snapotterRun).toContain("exec s6-setuidgid snapotter node --conditions=snapotter-prod");
  });

  it("removes build-time Node package managers from the production runtime", () => {
    const production = stageBody("production");
    const installIndex = production.indexOf("playwright install chromium --with-deps");
    const cleanupIndex = production.indexOf("apt-get purge -y --auto-remove");
    const cleanup = production.slice(cleanupIndex);

    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(cleanupIndex).toBeGreaterThan(installIndex);
    expect(cleanup).toContain("/usr/local/lib/node_modules/npm");
    expect(cleanup).toContain("/usr/local/lib/node_modules/corepack");
    for (const command of ["corepack", "npm", "npx", "pnpm", "pnpx"]) {
      expect(cleanup).toContain(`/usr/local/bin/${command}`);
    }
  });

  // What each readiness probe actually checks is pinned behaviourally in
  // tests/unit/security/embedded-mode.test.ts, which runs the real shell. What
  // is left for this file is the wiring the image has to get right for any of
  // that to run at all.
  it("wires both readiness oneshots to the shared lib at the path the image installs", () => {
    const dest = dockerfile.match(/^COPY docker\/embedded-lib\.sh (\S+)$/m)?.[1];
    expect(dest).toBeDefined();
    for (const [name, up, gate] of [
      ["redis-ready", redisReady, "redis_ready"],
      ["postgres-ready", postgresReady, "postgres_ready"],
    ] as const) {
      expect(up, `${name}/up must source ${dest}`).toContain(`. ${dest}`);
      expect(up, `${name}/up must call ${gate}`).toContain(gate);
    }
  });

  it("keeps the app gated behind both databases, which is what bounding the probes buys", () => {
    // Without these two dependency links the oneshots still run and still fail,
    // but the app starts anyway against a database that never came up.
    for (const gate of ["redis-ready", "postgres-ready"]) {
      expect(
        existsSync(resolve(root, `docker/s6/s6-rc.d/snapotter/dependencies.d/${gate}`)),
        `snapotter must depend on ${gate}`,
      ).toBe(true);
    }
  });

  it("stops the container when a service fails to come up instead of continuing quietly", () => {
    // s6-overlay defaults S6_BEHAVIOUR_IF_STAGE2_FAILS to 0, "continue
    // silently", which leaves the container up with the app never started
    // because its readiness dependency was never satisfied (#962).
    expect(dockerfile).toContain("S6_BEHAVIOUR_IF_STAGE2_FAILS=2");
  });

  it("wires the snapotter longrun run and finish scripts to halt on first-boot startup failure (#2267)", () => {
    const dest = dockerfile.match(/^COPY docker\/embedded-lib\.sh (\S+)$/m)?.[1];
    expect(dest).toBeDefined();

    const finishPath = resolve(root, "docker/s6/s6-rc.d/snapotter/finish");
    expect(existsSync(finishPath), "snapotter/finish must exist").toBe(true);
    const snapotterFinish = readFileSync(finishPath, "utf8");

    expect(snapotterRun, "snapotter/run must source embedded-lib.sh").toContain(`. ${dest}`);
    expect(snapotterRun, "snapotter/run must background mark_snapotter_ready").toMatch(
      /mark_snapotter_ready "\$\$".*&/,
    );
    const sourceIndex = snapotterRun.indexOf(`. ${dest}`);
    const readyIndex = snapotterRun.indexOf('mark_snapotter_ready "$$"');
    const execIndex = snapotterRun.indexOf("exec s6-setuidgid snapotter");
    expect(sourceIndex).toBeGreaterThanOrEqual(0);
    expect(readyIndex).toBeGreaterThan(sourceIndex);
    expect(execIndex).toBeGreaterThan(readyIndex);
    expect(snapotterFinish, "snapotter/finish must use with-contenv").toMatch(
      /^#!\/command\/with-contenv sh\b/,
    );
    expect(snapotterFinish, "snapotter/finish must source embedded-lib.sh").toContain(`. ${dest}`);
    expect(snapotterFinish, "snapotter/finish must call snapotter_finish").toContain(
      'snapotter_finish "$@"',
    );
    expect(dockerfile, "Dockerfile must chmod +x snapotter/finish").toContain(
      "/etc/s6-overlay/s6-rc.d/snapotter/finish",
    );
  });

  it("ships the unattended bundle preload CLI with the embedded database URLs (#1048)", () => {
    expect(dockerfile).toContain(
      "COPY docker/snapotter-features /usr/local/bin/snapotter-features",
    );
    expect(dockerfile).toContain("chmod +x /usr/local/bin/snapotter-features");

    const dest = dockerfile.match(/^COPY docker\/embedded-lib\.sh (\S+)$/m)?.[1];
    expect(dest).toBeDefined();
    const features = readFileSync(resolve(root, "docker/snapotter-features"), "utf8");
    // Same `docker exec` problem the recovery CLI has: the queue writes job
    // rows, so it needs the embedded database URL the entrypoint exported.
    expect(features).toContain(`. ${dest}`);
    expect(features).toMatch(/decide_run_mode/);
    expect(features).toContain(
      "cd /app/apps/api && exec node --conditions=snapotter-prod --enable-source-maps",
    );
    expect(features).toContain('dist/scripts/preload-features.js "$@"');
  });

  it("gives snapotter-admin the embedded database URLs the entrypoint exports", () => {
    // `docker exec` never sees what the entrypoint exported. Without this the
    // recovery CLI falls back to the schema default, localhost:5432 with the
    // fixed owner password, which fails once either embedded port moves.
    const dest = dockerfile.match(/^COPY docker\/embedded-lib\.sh (\S+)$/m)?.[1];
    expect(dest).toBeDefined();
    // The entrypoint reaches export_embedded_db_env through embedded_setup_db_env.
    const calls: Record<string, string> = {
      "docker/entrypoint.sh": "embedded_setup_db_env",
      "docker/snapotter-admin": "export_embedded_db_env",
    };
    for (const [script, fn] of Object.entries(calls)) {
      const source = readFileSync(resolve(root, script), "utf8");
      expect(source, `${script} must source ${dest}`).toContain(`. ${dest}`);
      expect(source, `${script} must call ${fn}`).toMatch(
        new RegExp(`^\\s+${fn}\\b.*\\|\\| exit 1$`, "m"),
      );
    }
    const lib = readFileSync(resolve(root, "docker/embedded-lib.sh"), "utf8");
    const setup = lib.match(/^embedded_setup_db_env\(\) \{\n([\s\S]*?)^\}$/m)?.[1];
    expect(setup, "embedded_setup_db_env must call export_embedded_db_env").toMatch(
      /^\s+export_embedded_db_env\b.*\|\| return 1$/m,
    );
  });

  it("only gives snapotter-admin the embedded URLs when the container runs embedded", () => {
    // Compose passes the app container its own DATABASE_URL and REDIS_URL, and a
    // `docker exec` shell sees them. Without the mode check, every recovery
    // command there would swap them for 127.0.0.1:5432 inside the app
    // container, where no database listens.
    const admin = readFileSync(resolve(root, "docker/snapotter-admin"), "utf8");
    const guard = admin.match(
      /^([ \t]*)if \[ "\$\(decide_run_mode\b[^)]*\)" = "embedded" \]; then\n([\s\S]*?)^\1fi$/m,
    );
    expect(guard, "snapotter-admin must check decide_run_mode for embedded").not.toBeNull();
    expect(guard?.[2], "the export must sit inside the embedded-mode check").toMatch(
      /^\s+export_embedded_db_env\b.*\|\| exit 1$/m,
    );
    expect(
      admin.replace(guard?.[0] ?? "", ""),
      "snapotter-admin must not call export_embedded_db_env outside that check",
    ).not.toMatch(/^[^#\n]*\bexport_embedded_db_env\b/m);
  });

  it("documents the readiness timeouts the lib actually ships", () => {
    const docs = readFileSync(resolve(root, "apps/docs/guide/configuration.md"), "utf8");
    for (const knob of ["EMBEDDED_REDIS_TIMEOUT_S", "EMBEDDED_POSTGRES_TIMEOUT_S"]) {
      const shipped = embeddedLib.match(new RegExp(`\\$\\{${knob}:-(\\d+)\\}`))?.[1];
      expect(shipped, `${knob} must have a default in embedded-lib.sh`).toBeDefined();
      const row = docs.split("\n").find((line) => line.startsWith(`| \`${knob}\``));
      expect(row, `${knob} must have a row in the configuration guide`).toBeDefined();
      expect(row, `${knob} documents a default the lib does not ship`).toContain(`\`${shipped}\``);
    }
  });

  it("bakes a real, non-zero rate limit default for the one-liner all-in-one install", () => {
    // The one-liner `docker run` path has no compose file to override this, so
    // whatever ships here is what a self-hoster following the documented
    // single-container install actually gets. RATE_LIMIT_PER_MIN=0 means
    // "unlimited" (see apps/api/src/index.ts), which left every route
    // (including auth) without meaningful throttling.
    const production = stageBody("production");
    const match = production.match(/^\s*RATE_LIMIT_PER_MIN=(\d+)/m);

    expect(match).not.toBeNull();
    const value = Number(match?.[1]);
    expect(value).toBeGreaterThan(0);
    // Generous on purpose (self-hosted, single-user/small-team usage
    // shouldn't ever brush up against it) but a real, finite ceiling.
    expect(value).toBeGreaterThanOrEqual(1000);
  });

  it("keeps the compose files' rate limit fallback at least as generous as the Dockerfile default", () => {
    // Compose previously hardened this to 300/min while the raw one-liner
    // shipped 0 (unlimited) -- a real gap between two equally-documented
    // install paths' default security posture. Both should converge on the
    // same non-zero floor rather than leaving the one-liner as the outlier.
    const production = stageBody("production");
    const dockerfileDefault = Number(production.match(/^\s*RATE_LIMIT_PER_MIN=(\d+)/m)?.[1] ?? 0);

    for (const [name, compose] of [
      ["docker-compose.yml", composeCpu],
      ["docker-compose-gpu.yml", composeGpu],
    ] as const) {
      // Anchored to a live list item: BATCH_RATE_LIMIT_PER_MIN also ends in
      // RATE_LIMIT_PER_MIN, and an unanchored match read its fallback instead.
      const fallback = compose.match(/^\s*- RATE_LIMIT_PER_MIN=\$\{RATE_LIMIT_PER_MIN:-(\d+)\}/m);
      expect(fallback, `${name} should set a RATE_LIMIT_PER_MIN fallback`).not.toBeNull();
      expect(Number(fallback?.[1])).toBeGreaterThanOrEqual(dockerfileDefault);
    }
  });

  it("targets the app database (not the role) in the compose Postgres healthchecks", () => {
    // pg_isready with no -d defaults the probe database to the username. When
    // POSTGRES_USER and POSTGRES_DB differ, the healthcheck silently keeps
    // reporting healthy while its underlying query fails, and Postgres logs
    // `FATAL: database "<user>" does not exist` on a loop. Pin the probe to
    // POSTGRES_DB so it fails loudly when the database is genuinely missing.
    for (const [name, compose] of [
      ["docker-compose.yml", composeCpu],
      ["docker-compose-gpu.yml", composeGpu],
    ] as const) {
      const line = compose.split(/\r?\n/).find((l) => l.includes("pg_isready"));
      expect(line, `${name} should have a pg_isready healthcheck`).toBeDefined();
      expect(line, `${name} pg_isready must target POSTGRES_DB with -d`).toContain(
        "-d ${POSTGRES_DB",
      );
    }
  });

  it("pre-compiles workspace packages and runs production Node with snapotter-prod exports", () => {
    const workspacePackages = [
      "packages/shared",
      "packages/ai",
      "packages/doc-engine",
      "packages/enterprise",
      "packages/image-engine",
      "packages/media-engine",
    ];

    for (const pkgDir of workspacePackages) {
      const pkg = JSON.parse(readFileSync(resolve(root, pkgDir, "package.json"), "utf8")) as {
        scripts?: Record<string, string>;
        exports?: Record<string, Record<string, string>>;
      };
      expect(pkg.scripts?.build, `${pkgDir} must define build: tsc`).toBe("tsc");
      expect(pkg.exports?.["."]?.["snapotter-prod"], `${pkgDir} root prod export`).toBe(
        "./dist/index.js",
      );
      expect(pkg.exports?.["."]?.default, `${pkgDir} root dev export`).toBe("./src/index.ts");
    }

    const apiPkg = JSON.parse(readFileSync(resolve(root, "apps/api/package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    expect(apiPkg.scripts?.build).toContain("bundle-api.mjs");

    const builder = stageBody("builder");
    expect(builder).toContain("pnpm --filter @snapotter/api... build");
    const builderInstallIdx = builder.indexOf("pnpm install --frozen-lockfile");
    const builderApiBuildIdx = builder.indexOf("pnpm --filter @snapotter/api... build");
    expect(builderInstallIdx).toBeGreaterThan(0);
    expect(builderApiBuildIdx).toBeGreaterThan(builderInstallIdx);
    for (const dir of ["apps/api", ...workspacePackages]) {
      expect(
        builder.slice(0, builderInstallIdx),
        `builder must copy ${dir}/package.json before pnpm install`,
      ).toContain(`${dir}/package.json`);
      expect(
        builder.slice(0, builderApiBuildIdx),
        `builder must copy ${dir}/src before compiling @snapotter/api...`,
      ).toContain(`COPY ${dir}/src ./${dir}/src`);
    }
    expect(builder.slice(0, builderApiBuildIdx)).toContain(
      "COPY scripts/bundle-api.mjs ./scripts/",
    );

    const production = stageBody("production");
    for (const dir of ["apps/api", ...workspacePackages]) {
      expect(production, `production stage must copy ${dir}/dist`).toContain(
        `COPY --from=builder /app/${dir}/dist ./${dir}/dist`,
      );
    }
    expect(production).toContain('"--conditions=snapotter-prod"');
    expect(production).toContain('"dist/index.js"');

    const adminScript = readFileSync(resolve(root, "docker/snapotter-admin"), "utf8");
    const featuresScript = readFileSync(resolve(root, "docker/snapotter-features"), "utf8");
    for (const [name, content] of [
      ["s6/snapotter/run", snapotterRun],
      ["snapotter-admin", adminScript],
      ["snapotter-features", featuresScript],
    ] as const) {
      expect(content, `${name} should use compiled Node runtime`).toContain(
        "--conditions=snapotter-prod",
      );
      expect(content, `${name} should not boot via tsx`).not.toContain("./node_modules/.bin/tsx");
    }
  });
});
