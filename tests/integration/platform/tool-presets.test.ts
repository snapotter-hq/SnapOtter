/**
 * Integration tests for saved tool presets (/api/v1/tool-presets).
 *
 * A preset is a named settings payload for one tool, owned by one user.
 * Scoping mirrors the file library: own rows, and `files:all` reaches every
 * owner's rows. The routes also validate the tool id and the payload shape at
 * the boundary, which is what keeps a preset loadable when it comes back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildTestApp, createUserAndLogin, type TestApp } from "../test-server.js";

let testApp: TestApp;
let app: TestApp["app"];

const ts = Date.now();
const userA = `preset_user_a_${ts}`;
const userB = `preset_user_b_${ts}`;
const editor = `preset_editor_${ts}`;

let userAToken: string;
let userBToken: string;
let editorToken: string;

function auth(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, "content-type": "application/json" };
}

async function createPreset(
  token: string,
  body: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/tool-presets",
    headers: auth(token),
    payload: body as object,
  });
  return { status: res.statusCode, body: JSON.parse(res.body) };
}

beforeAll(async () => {
  testApp = await buildTestApp();
  app = testApp.app;
  userAToken = (await createUserAndLogin(app, userA, "user")).token;
  userBToken = (await createUserAndLogin(app, userB, "user")).token;
  editorToken = (await createUserAndLogin(app, editor, "editor")).token;
});

afterAll(async () => {
  await testApp.cleanup();
});

describe("tool presets", () => {
  it("requires authentication", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/tool-presets?toolId=resize" });
    expect(res.statusCode).toBe(401);
  });

  it("saves, lists, renames, and deletes a preset for its owner", async () => {
    const created = await createPreset(userAToken, {
      toolId: "resize",
      name: "Blog thumbnail",
      settings: { width: 1200, height: 630, format: "webp" },
    });
    expect(created.status).toBe(201);
    const preset = created.body.preset as {
      id: string;
      toolId: string;
      name: string;
      settings: Record<string, unknown>;
      createdAt: string;
      updatedAt: string;
    };
    expect(preset.toolId).toBe("resize");
    expect(preset.name).toBe("Blog thumbnail");
    expect(preset.settings).toEqual({ width: 1200, height: 630, format: "webp" });

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=resize",
      headers: auth(userAToken),
    });
    expect(list.statusCode).toBe(200);
    const listed = JSON.parse(list.body).presets as Array<{ id: string; name: string }>;
    expect(listed.some((row) => row.id === preset.id)).toBe(true);

    const renamed = await app.inject({
      method: "PATCH",
      url: `/api/v1/tool-presets/${preset.id}`,
      headers: auth(userAToken),
      payload: { name: "Blog hero" },
    });
    expect(renamed.statusCode).toBe(200);
    expect(JSON.parse(renamed.body).preset.name).toBe("Blog hero");

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/tool-presets/${preset.id}`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(deleted.statusCode).toBe(200);
    expect(JSON.parse(deleted.body)).toEqual({ ok: true });

    const after = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=resize",
      headers: auth(userAToken),
    });
    expect(JSON.parse(after.body).presets.some((row: { id: string }) => row.id === preset.id)).toBe(
      false,
    );
  });

  it("replaces the settings payload without touching the name", async () => {
    const created = await createPreset(userAToken, {
      toolId: "compress",
      name: "Small JPEG",
      settings: { mode: "quality", quality: 80 },
    });
    const id = (created.body.preset as { id: string }).id;

    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/tool-presets/${id}`,
      headers: auth(userAToken),
      payload: { settings: { mode: "targetSize", targetSizeKb: 200 } },
    });
    expect(updated.statusCode).toBe(200);
    const preset = JSON.parse(updated.body).preset;
    expect(preset.name).toBe("Small JPEG");
    expect(preset.settings).toEqual({ mode: "targetSize", targetSizeKb: 200 });
  });

  it("keeps presets for different tools apart", async () => {
    await createPreset(userAToken, { toolId: "resize", name: "Only resize", settings: {} });
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=compress",
      headers: auth(userAToken),
    });
    const names = JSON.parse(res.body).presets.map((row: { name: string }) => row.name);
    expect(names).not.toContain("Only resize");
  });

  it("scopes rows to the caller", async () => {
    const created = await createPreset(userAToken, {
      toolId: "watermark-text",
      name: "Private preset",
      settings: { text: "x" },
    });
    const id = (created.body.preset as { id: string }).id;

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=watermark-text",
      headers: auth(userBToken),
    });
    expect(JSON.parse(list.body).presets.some((row: { id: string }) => row.id === id)).toBe(false);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/tool-presets/${id}`,
      headers: auth(userBToken),
      payload: { name: "Stolen" },
    });
    expect(patch.statusCode).toBe(404);

    const del = await app.inject({
      method: "DELETE",
      url: `/api/v1/tool-presets/${id}`,
      headers: { authorization: `Bearer ${userBToken}` },
    });
    expect(del.statusCode).toBe(404);
  });

  it("lets files:all read and manage another user's preset", async () => {
    const created = await createPreset(userAToken, {
      toolId: "blur-faces",
      name: "Shared view",
      settings: { strength: 5 },
    });
    const id = (created.body.preset as { id: string }).id;

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets?toolId=blur-faces",
      headers: auth(editorToken),
    });
    expect(JSON.parse(list.body).presets.some((row: { id: string }) => row.id === id)).toBe(true);

    const renamed = await app.inject({
      method: "PATCH",
      url: `/api/v1/tool-presets/${id}`,
      headers: auth(editorToken),
      payload: { name: "Shared view edited" },
    });
    expect(renamed.statusCode).toBe(200);

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/tool-presets/${id}`,
      headers: { authorization: `Bearer ${editorToken}` },
    });
    expect(deleted.statusCode).toBe(200);
  });

  it("rejects an unknown tool id", async () => {
    const res = await createPreset(userAToken, {
      toolId: "not-a-real-tool",
      name: "Nope",
      settings: {},
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a missing or blank name", async () => {
    for (const body of [
      { toolId: "resize", settings: {} },
      { toolId: "resize", name: "   ", settings: {} },
    ]) {
      const res = await createPreset(userAToken, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects settings that are not an object", async () => {
    const res = await createPreset(userAToken, {
      toolId: "resize",
      name: "Bad settings",
      settings: [1, 2, 3],
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects settings carrying NUL characters", async () => {
    const res = await createPreset(userAToken, {
      toolId: "resize",
      name: "NUL",
      settings: { label: "a\u0000b" },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects settings over the size cap", async () => {
    const res = await createPreset(userAToken, {
      toolId: "resize",
      name: "Too big",
      settings: { blob: "x".repeat(17 * 1024) },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });

  it("rejects a duplicate name for the same tool", async () => {
    const body = { toolId: "upscale", name: "Same name", settings: { scale: 2 } };
    const first = await createPreset(userAToken, body);
    expect(first.status).toBe(201);
    const second = await createPreset(userAToken, body);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("PRESET_NAME_TAKEN");
  });

  it("rejects renaming onto another preset's name", async () => {
    const one = await createPreset(userAToken, {
      toolId: "restore-photo",
      name: "One",
      settings: {},
    });
    const two = await createPreset(userAToken, {
      toolId: "restore-photo",
      name: "Two",
      settings: {},
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/tool-presets/${(two.body.preset as { id: string }).id}`,
      headers: auth(userAToken),
      payload: { name: "One" },
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).code).toBe("PRESET_NAME_TAKEN");
    expect((one.body.preset as { id: string }).id).toBeTruthy();
  });

  it("allows the same name on different tools", async () => {
    const resize = await createPreset(userAToken, {
      toolId: "resize",
      name: "Shared name",
      settings: {},
    });
    const convert = await createPreset(userAToken, {
      toolId: "convert",
      name: "Shared name",
      settings: {},
    });
    expect(resize.status).toBe(201);
    expect(convert.status).toBe(201);
  });

  it("requires a tool id on the list route", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/tool-presets",
      headers: auth(userAToken),
    });
    expect(res.statusCode).toBe(400);
  });

  it("answers 404 for an unknown preset id", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: "/api/v1/tool-presets/does-not-exist",
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(res.statusCode).toBe(404);
  });
});
