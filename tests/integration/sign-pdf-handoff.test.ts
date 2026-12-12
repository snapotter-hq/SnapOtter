import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSignatureHandoff } from "../../apps/api/src/lib/signature-handoff.js";
import { fixtures, readFixture } from "../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  createUserAndLogin,
  loginAsAdmin,
  type TestApp,
} from "./test-server.js";

const PNG = readFixture(fixtures.image.base.png200);

/**
 * The QR signature handoff (#1102). The phone has no desktop session, so the
 * token in the URL is the capability: these pin its expiry, its single use,
 * and that it reaches exactly one user's one signing job.
 */
describe("sign-pdf handoff", () => {
  let testApp: TestApp;
  let adminToken: string;
  let otherToken: string;

  beforeAll(async () => {
    testApp = await buildTestApp();
    adminToken = await loginAsAdmin(testApp.app);
    ({ token: otherToken } = await createUserAndLogin(testApp.app, "handoff-other"));
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  function createSession(jobId = "job-a", token = adminToken): Promise<LightMyRequestResponse> {
    return testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/pdf/sign-pdf/handoff",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      payload: { jobId },
    });
  }

  function poll(
    sessionId: string,
    jobId = "job-a",
    token = adminToken,
  ): Promise<LightMyRequestResponse> {
    return testApp.app.inject({
      method: "GET",
      url: `/api/v1/tools/pdf/sign-pdf/handoff/${sessionId}?jobId=${jobId}`,
      headers: { authorization: `Bearer ${token}` },
    });
  }

  function upload(
    token: string,
    content: Buffer = PNG,
    contentType = "image/png",
  ): Promise<LightMyRequestResponse> {
    const { body, contentType: boundary } = createMultipartPayload([
      { name: "signature", filename: "signature.png", contentType, content },
    ]);
    return testApp.app.inject({
      method: "POST",
      url: `/api/v1/sign-pdf-handoff/${token}/signature`,
      headers: { "content-type": boundary },
      body,
    });
  }

  it("creates a session behind authentication and returns the mobile link", async () => {
    const res = await createSession("entry-1");
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    expect(body.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.mobilePath).toBe(`/sign/${body.token}`);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
  });

  it("refuses to create a session without a session cookie", async () => {
    const res = await testApp.app.inject({
      method: "POST",
      url: "/api/v1/tools/pdf/sign-pdf/handoff",
      headers: { "content-type": "application/json" },
      payload: { jobId: "entry-1" },
    });
    expect(res.statusCode).toBe(401);
  });

  it("needs no session on the phone's status route and exposes only the deadline", async () => {
    const created = JSON.parse((await createSession()).body);
    const res = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/sign-pdf-handoff/${created.token}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(Object.keys(body).sort()).toEqual(["expiresAt", "status"]);
    expect(body.status).toBe("pending");
  });

  it("rejects an unknown token", async () => {
    const res = await testApp.app.inject({
      method: "GET",
      url: "/api/v1/sign-pdf-handoff/not-a-real-token",
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects an expired session on every route", async () => {
    const expired = await createSignatureHandoff({
      userId: "someone",
      jobId: "job-a",
      ttlMs: -1000,
    });

    const status = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/sign-pdf-handoff/${expired.token}`,
    });
    expect(status.statusCode).toBe(410);
    expect(JSON.parse(status.body).code).toBe("HANDOFF_EXPIRED");

    const uploadRes = await upload(expired.token);
    expect(uploadRes.statusCode).toBe(410);

    const pollRes = await poll(expired.sessionId);
    expect(pollRes.statusCode).toBe(410);
  });

  it("stores one signature and refuses a replay of the same token", async () => {
    const created = JSON.parse((await createSession()).body);
    const first = await upload(created.token);
    expect(first.statusCode).toBe(200);

    const replay = await upload(created.token);
    expect(replay.statusCode).toBe(409);
    expect(JSON.parse(replay.body).code).toBe("HANDOFF_ALREADY_USED");

    const status = await testApp.app.inject({
      method: "GET",
      url: `/api/v1/sign-pdf-handoff/${created.token}`,
    });
    expect(JSON.parse(status.body).status).toBe("used");
  });

  it("delivers the signature once, to the owner and the bound job", async () => {
    const created = JSON.parse((await createSession("job-bound")).body);
    expect((await upload(created.token)).statusCode).toBe(200);

    const ready = await poll(created.sessionId, "job-bound");
    expect(ready.statusCode).toBe(200);
    const body = JSON.parse(ready.body);
    expect(body.status).toBe("ready");
    expect(body.jobId).toBe("job-bound");
    expect(body.signature.startsWith("data:image/png;base64,")).toBe(true);

    // The image is gone after the first read, so a lost response cannot be
    // replayed into the canvas twice.
    const second = await poll(created.sessionId, "job-bound");
    expect(second.statusCode).toBe(410);
    expect(JSON.parse(second.body).code).toBe("HANDOFF_ALREADY_CLAIMED");

    // Delivering does not reopen the token: a second capture is still refused.
    const lateUpload = await upload(created.token);
    expect(lateUpload.statusCode).toBe(409);
  });

  it("hides a session from another user", async () => {
    const created = JSON.parse((await createSession()).body);
    const res = await poll(created.sessionId, "job-a", otherToken);
    expect(res.statusCode).toBe(404);
  });

  it("refuses a poll for a different signing job and leaves the signature unread", async () => {
    const created = JSON.parse((await createSession("job-1")).body);
    expect((await upload(created.token)).statusCode).toBe(200);

    const wrongJob = await poll(created.sessionId, "job-2");
    expect(wrongJob.statusCode).toBe(404);

    const rightJob = await poll(created.sessionId, "job-1");
    expect(JSON.parse(rightJob.body).status).toBe("ready");
  });

  it("refuses a non-PNG upload", async () => {
    const created = JSON.parse((await createSession()).body);
    const res = await upload(created.token, Buffer.from("<svg></svg>"), "image/svg+xml");
    expect(res.statusCode).toBe(415);
  });

  it("refuses bytes that are not a PNG even when labelled as one", async () => {
    const created = JSON.parse((await createSession()).body);
    const res = await upload(created.token, Buffer.from("not an image"));
    expect(res.statusCode).toBe(400);
  });

  it("refuses an upload over the one-megabyte cap", async () => {
    const created = JSON.parse((await createSession()).body);
    const tooBig = Buffer.alloc(1024 * 1024 + 1024, 1);
    const res = await upload(created.token, tooBig);
    expect(res.statusCode).toBe(413);
  });
});
