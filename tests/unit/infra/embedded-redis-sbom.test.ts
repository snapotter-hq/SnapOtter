// biome-ignore-all lint/suspicious/noTemplateCurlyInString: Contract assertions intentionally match GitHub expression and shell interpolation syntax.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRedisPin } from "../../../scripts/check-embedded-redis-freshness.mjs";
import {
  expectedPurl,
  verifyCycloneDX,
  verifySbom,
  verifySpdx,
} from "../../../scripts/release/verify-embedded-redis-sbom.mjs";

/**
 * #5834: the embedded Redis is a source build in docker/Dockerfile, so syft's
 * binary classifier is the only thing that records its version in the release
 * SBOMs, and Trivy cannot score the binary from a package database. These
 * assertions pin the shape syft actually emits (checked against the published
 * 2.4.0 image) and the release step that fails a release when it regresses.
 */

const root = path.resolve(import.meta.dirname, "../../..");
const dockerfile = readFileSync(path.join(root, "docker/Dockerfile"), "utf8");
const workflow = readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8");
const pin = parseRedisPin(dockerfile);

/** Verbatim shape from `syft scan <image>` with syft 1.42.3. */
function cyclonedx(version: string) {
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.6",
    components: [
      { type: "application", name: "snapotter", version: "2.4.0" },
      {
        type: "binary",
        name: "redis",
        version,
        purl: `pkg:generic/redis@${version}`,
        properties: [
          { name: "syft:package:foundBy", value: "binary-classifier-cataloger" },
          { name: "syft:location:0:path", value: "/usr/local/bin/redis-server" },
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
        SPDXID: "SPDXRef-Package-binary-redis-b7670ea8946cddf6",
        name: "redis",
        versionInfo: version,
        externalRefs: [
          {
            referenceCategory: "PACKAGE-MANAGER",
            referenceType: "purl",
            referenceLocator: `pkg:generic/redis@${version}`,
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
  it("builds the expected component from the Dockerfile pin, not a literal", () => {
    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(expectedPurl(pin.version)).toBe(`pkg:generic/redis@${pin.version}`);
    expect(pin.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("accepts the CycloneDX and SPDX shapes syft emits for the image", () => {
    expect(verifyCycloneDX(cyclonedx(pin.version), pin).version).toBe(pin.version);
    expect(verifySpdx(spdx(pin.version), pin).version).toBe(pin.version);
    expect(verifySbom(cyclonedx(pin.version), pin).purl).toBe(expectedPurl(pin.version));
  });

  it("fails when the Redis component disappears from either format", () => {
    const noRedis = { ...cyclonedx(pin.version), components: [] };
    expect(() => verifyCycloneDX(noRedis, pin)).toThrow(/has no "redis" package/);

    const noPackage = { ...spdx(pin.version), packages: [] };
    expect(() => verifySpdx(noPackage, pin)).toThrow(/has no "redis" package/);
  });

  it("fails when the classifier stops reading a version", () => {
    // A bare file record named redis-server must not satisfy the check, and a
    // redis package with no version is exactly the regression this guards.
    const unversioned = {
      ...cyclonedx(pin.version),
      components: [{ type: "binary", name: "redis", purl: "pkg:generic/redis" }],
    };
    expect(() => verifyCycloneDX(unversioned, pin)).toThrow(/without a version/);
  });

  it("fails when the SBOM version drifts from the Dockerfile pin", () => {
    expect(() => verifyCycloneDX(cyclonedx("8.0.1"), pin)).toThrow(
      /pins embedded Redis at 8\.0\.1/,
    );
    expect(() => verifySpdx(spdx("8.0.1"), pin)).toThrow(/pins embedded Redis at 8\.0\.1/);
  });

  it("reports an unrecognised document instead of passing it", () => {
    expect(() => verifySbom({ artifacts: [] }, pin)).toThrow(/unrecognised SBOM format/);
    expect(() => verifySbom({ bomFormat: "CycloneDX" }, pin)).toThrow(/has no "redis" package/);
    expect(() => verifySbom({ spdxVersion: "SPDX-2.3" }, pin)).toThrow(/has no "redis" package/);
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
