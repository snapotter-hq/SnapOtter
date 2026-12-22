/**
 * Integration tests for the restore-photo Auto-Colorize gate.
 *
 * restore-photo always requires its base bundle (photo-restoration). The
 * optional colorize:true setting additionally requires object-eraser-colorize
 * (the DDColor model). The route must 409 loudly naming that bundle instead of
 * silently returning a B&W image, while colorize:false keeps working with only
 * the base bundle installed.
 *
 * DATA_DIR is set to an isolated temp dir BEFORE importing feature-status (it
 * reads DATA_DIR at module load) so we control which bundles read as installed.
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const testRoot = join(tmpdir(), `snapotter-restore-colorize-gate-${randomUUID()}`);
const aiDir = join(testRoot, "ai");
const installedPath = join(aiDir, "installed.json");

process.env.DATA_DIR = testRoot;
process.env.FEATURE_MANIFEST_PATH = join(process.cwd(), "docker/feature-manifest.json");

mkdirSync(join(aiDir, "models"), { recursive: true });
writeFileSync(installedPath, JSON.stringify({ bundles: {} }), "utf-8");

const { invalidateCache } = await import("../../../../apps/api/src/lib/feature-status.js");
const { fixtures, readFixture } = await import("../../../fixtures/index.js");
const { buildTestApp, createMultipartPayload, loginAsAdmin } = await import("../../test-server.js");

type TestAppType = Awaited<ReturnType<typeof buildTestApp>>;

const PNG = readFixture(fixtures.image.base.png200);

let testApp: TestAppType;
let app: TestAppType["app"];
let adminToken: string;

function setInstalled(bundleIds: string[]): void {
  const bundles: Record<string, { version: string; installedAt: string; models: string[] }> = {};
  for (const id of bundleIds) {
    bundles[id] = { version: "1.0.0-test", installedAt: "2026-01-01T00:00:00.000Z", models: [] };
  }
  writeFileSync(installedPath, JSON.stringify({ bundles }), "utf-8");
  invalidateCache();
}

async function postRestore(settings: Record<string, unknown>) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename: "test.png", contentType: "image/png", content: PNG },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return app.inject({
    method: "POST",
    url: "/api/v1/tools/image/restore-photo",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  adminToken = await loginAsAdmin(app);
});

afterAll(async () => {
  await testApp.cleanup();
  rmSync(testRoot, { recursive: true, force: true });
});

describe("restore-photo Auto-Colorize (object-eraser-colorize) feature gate", () => {
  it("409s naming photo-restoration when nothing is installed", async () => {
    setInstalled([]);
    const res = await postRestore({ colorize: true });
    expect(res.statusCode).toBe(409);
    const json = JSON.parse(res.body);
    expect(json.code).toBe("FEATURE_NOT_INSTALLED");
    expect(json.feature).toBe("photo-restoration");
  });

  it("409s naming object-eraser-colorize when colorize is requested without the pack", async () => {
    setInstalled(["photo-restoration"]);
    const res = await postRestore({
      colorize: true,
      faceEnhancement: true,
      scratchRemoval: true,
      denoise: true,
    });
    expect(res.statusCode).toBe(409);
    const json = JSON.parse(res.body);
    expect(json.code).toBe("FEATURE_NOT_INSTALLED");
    expect(json.feature).toBe("object-eraser-colorize");
    expect(json.featureName).toBe("Object Eraser & Colorize");
    expect(json.estimatedSize).toBe("1-2 GB");
  });

  it("accepts restore-photo without colorize when only photo-restoration is installed", async () => {
    setInstalled(["photo-restoration"]);
    const res = await postRestore({
      colorize: false,
      faceEnhancement: true,
      scratchRemoval: true,
      denoise: true,
    });
    expect(res.statusCode).toBe(202);
  });

  it("accepts colorize:true once both photo-restoration and object-eraser-colorize are installed", async () => {
    setInstalled(["photo-restoration", "object-eraser-colorize"]);
    const res = await postRestore({
      colorize: true,
      colorizeStrength: 50,
      fidelity: 0.9,
    });
    expect(res.statusCode).toBe(202);
  });
});
