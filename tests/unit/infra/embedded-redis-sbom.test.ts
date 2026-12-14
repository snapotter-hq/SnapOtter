// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match GitHub expression and shell interpolation syntax.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRedisPin } from "../../../scripts/check-embedded-redis-freshness.mjs";
import {
  expectedDebVersion,
  expectedPurl,
  verifyCycloneDX,
  verifySbom,
  verifySpdx,
} from "../../../scripts/release/verify-embedded-redis-sbom.mjs";

/**
 * #5834: the embedded Redis is a source build in docker/Dockerfile, so the
 * release SBOMs must name it at the Dockerfile pin. #5878 repackaged the build
 * as a local deb, so syft now reads it from the dpkg database and Trivy can
 * score it. These assertions pin the deb shape syft emits (checked against a
 * probe image) and the release step that fails when the component regresses.
 */

const root = path.resolve(import.meta.dirname, "../../..");
const dockerfile = readFileSync(path.join(root, "docker/Dockerfile"), "utf8");
const workflow = readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8");
const pin = parseRedisPin(dockerfile);
const debVersion = expectedDebVersion(dockerfile, pin.version);

/** Shape syft emits for a locally built deb (purl abbreviated to the stable fields). */
function cyclonedx(version: string) {
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    components: [
      { type: "application", name: "snapotter", version: "2.4.0" },
      {
        type: "library",
        name: "redis-server",
        version,
        purl: expectedPurl(version),
        properties: [
          { name: "syft:package:foundBy", value: "dpkg-db-cataloger" },
          { name: "syft:location:0:path", value: "/var/lib/dpkg/status" },
        ],
      },
      {
        type: "file",
        name: "/usr/local/bin/redis-server",
        version: undefined,
        hashes: [{ alg: "SHA-256", content: "a".repeat(64) }],
      },
    ],
  };
}

function spdx(version: string) {
  return {
    spdxVersion: "SPDX-2.3",
    packages: [
      {
        SPDXID: "SPDXRef-Package-deb-redis-server-b7670ea8946cddf6",
        name: "redis-server",
        versionInfo: version,
        externalRefs: [
          {
            referenceCategory: "PACKAGE-MANAGER",
            referenceType: "purl",
            referenceLocator: expectedPurl(version),
          },
        ],
      },
    ],
  };
}

function job(name: string, nextName: string): string {
  const start = workflow.indexOf(`  ${name}:\n`);
  expect(start, `job ${name} is missing`).toBeGreaterThanOrEqual(0);
  const end = workflow.indexOf(`  ${nextName}:\n`, start + name.length + 3);
  expect(end, `job ${nextName} is missing`).toBeGreaterThan(start);
  return workflow.slice(start, end);
}

describe("embedded Redis in the release SBOMs", () => {
  it("builds the expected deb component from the Dockerfile pin, not a literal", () => {
    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(debVersion).toMatch(/^\d+:\d+\.\d+\.\d+-\d+$/);
    expect(expectedPurl(debVersion)).toContain(
      `redis-server@${encodeURIComponent(debVersion)}?distro=ubuntu-24.04&upstream=redis`,
    );
    expect(pin.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("packages the source build as a dpkg package the scanners can read", () => {
    // #5878: a bare COPY of the binaries left Trivy with no package database
    // to scan. The deb has to be built from the same verified binaries, named
    // the way the Ubuntu tracker names them, and installed rather than copied.
    expect(dockerfile).toMatch(/dpkg-deb --build --root-owner-group/);
    expect(dockerfile).toMatch(/Package: redis-server/);
    expect(dockerfile).toMatch(/Source: redis/);
    expect(dockerfile).toContain(
      "Version: ${REDIS_DEB_EPOCH}:${REDIS_VERSION}-${REDIS_DEB_REVISION}",
    );

    const production = dockerfile.slice(dockerfile.indexOf("AS production"));
    expect(production).toMatch(/COPY --from=redis-builder\b[\s\S]{0,200}?redis\.deb/);
    expect(production).toMatch(/dpkg -i [^\n]*redis\.deb/);
  });

  it("fails when the deb packaging args disappear", () => {
    expect(() =>
      expectedDebVersion(dockerfile.replace(/^ARG REDIS_DEB_EPOCH=.*$/m, ""), pin.version),
    ).toThrow(/REDIS_DEB_EPOCH/);
    expect(() =>
      expectedDebVersion(dockerfile.replace(/^ARG REDIS_DEB_REVISION=.*$/m, ""), pin.version),
    ).toThrow(/REDIS_DEB_REVISION/);
  });

  it("accepts the CycloneDX and SPDX shapes syft emits for the image", () => {
    expect(verifyCycloneDX(cyclonedx(debVersion), pin, debVersion).version).toBe(debVersion);
    expect(verifySpdx(spdx(debVersion), pin, debVersion).version).toBe(debVersion);
    expect(verifySbom(cyclonedx(debVersion), pin, debVersion).purl).toBe(expectedPurl(debVersion));
  });

  it("fails when the Redis component disappears from either format", () => {
    const noRedis = { ...cyclonedx(debVersion), components: [] };
    expect(() => verifyCycloneDX(noRedis, pin, debVersion)).toThrow(
      /has no "redis-server" package/,
    );

    const noPackage = { ...spdx(debVersion), packages: [] };
    expect(() => verifySpdx(noPackage, pin, debVersion)).toThrow(/has no "redis-server" package/);
  });

  it("fails when the package database stops carrying a version", () => {
    // A bare file record named redis-server must not satisfy the check, and a
    // redis-server package with no version is exactly the regression this guards.
    const unversioned = {
      ...cyclonedx(debVersion),
      components: [{ type: "library", name: "redis-server", purl: "pkg:deb/redis-server" }],
    };
    expect(() => verifyCycloneDX(unversioned, pin, debVersion)).toThrow(/without a version/);
  });

  it("fails when the SBOM version drifts from the Dockerfile pin", () => {
    const otherVersion = "5:8.0.1-1";
    expect(() => verifyCycloneDX(cyclonedx(otherVersion), pin, debVersion)).toThrow(
      /pins embedded Redis at 5:8\.0\.1-1/,
    );
    expect(() => verifySpdx(spdx(otherVersion), pin, debVersion)).toThrow(
      /pins embedded Redis at 5:8\.0\.1-1/,
    );
  });

  it("reports an unrecognised document instead of passing it", () => {
    expect(() => verifySbom({ artifacts: [] }, pin, debVersion)).toThrow(
      /unrecognised SBOM format/,
    );
    expect(() => verifySbom({ bomFormat: "CycloneDX" }, pin, debVersion)).toThrow(
      /has no "redis-server" package/,
    );
    expect(() => verifySbom({ spdxVersion: "SPDX-2.3" }, pin, debVersion)).toThrow(
      /has no "redis-server" package/,
    );
  });

  it("checks both image SBOMs before they are uploaded or the manifest is built", () => {
    const sbom = job("sbom", "ai-bundles");

    // The pin is read from the release commit, not the default branch.
    expect(sbom).toContain("scripts/release/verify-embedded-redis-sbom.mjs");
    expect(sbom).toContain("Check out the release commit for the embedded Redis pin");
    expect(sbom).toContain("ref: ${{ needs.release.outputs.release_commit }}");

    const generate = sbom.indexOf("- name: Generate SBOMs");
    const verify = sbom.indexOf("- name: Verify the SBOMs name the embedded Redis pin");
    const upload = sbom.indexOf("- name: Upload SBOMs to GitHub Release");
    expect(generate).toBeGreaterThanOrEqual(0);
    expect(verify).toBeGreaterThan(generate);
    expect(upload).toBeGreaterThan(verify);

    const verifyStep = sbom.slice(verify, upload);
    expect(verifyStep).toContain(
      "snapotter-v${VERSION}-image-${{ matrix.platform }}-sbom.cdx.json",
    );
    expect(verifyStep).toContain(
      "snapotter-v${VERSION}-image-${{ matrix.platform }}-sbom.spdx.json",
    );
    expect(verifyStep).toContain('--summary "$GITHUB_STEP_SUMMARY"');
  });

  it("keeps the manifest gated on the SBOM job", () => {
    expect(workflow).toContain(
      "needs: [release, prebuilt, archive-security, docker, scan, sbom, ai-bundles]",
    );
  });
});
