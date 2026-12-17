import { apiToolPath, PYTHON_SIDECAR_TOOLS } from "@snapotter/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../../apps/api/src/config.js";
import { buildTestApp, loginAsAdmin, type TestApp } from "../test-server.js";

let testApp: TestApp;
let adminToken: string;
let originalDisableAiTools: boolean;

beforeAll(async () => {
  originalDisableAiTools = env.DISABLE_AI_TOOLS;
  env.DISABLE_AI_TOOLS = true;
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
  env.DISABLE_AI_TOOLS = originalDisableAiTools;
});

describe("DISABLE_AI_TOOLS (#6090)", () => {
  it("refuses an AI tool route and batch run like a disabled tool", async () => {
    const aiToolId = PYTHON_SIDECAR_TOOLS[0];
    const single = await testApp.app.inject({
      method: "POST",
      url: apiToolPath(aiToolId),
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(single.statusCode).toBe(404);

    const batch = await testApp.app.inject({
      method: "POST",
      url: `${apiToolPath(aiToolId)}/batch`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(batch.statusCode).toBe(404);
    expect(batch.json()).toMatchObject({ error: `Tool "${aiToolId}" not found` });
  });

  it("leaves AI tools out of the pipeline tool list and reports the flag to the web UI", async () => {
    const pipelineTools = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/pipeline/tools",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(pipelineTools.statusCode).toBe(200);
    const toolIds = pipelineTools.json().toolIds as string[];
    for (const toolId of PYTHON_SIDECAR_TOOLS) {
      expect(toolIds, toolId).not.toContain(toolId);
    }
    expect(toolIds).toContain("resize");

    const settings = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/settings",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().settings.disableAiTools).toBe("true");
  });
});
