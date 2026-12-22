import { readdirSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../apps/api/src/config.js";
import { sharedRedis } from "../../apps/api/src/jobs/connection.js";
import { pdfEditorSessionSweepJob } from "../../apps/api/src/jobs/pdf-editor-session-sweep.js";
import { putObject } from "../../apps/api/src/lib/object-storage.js";
import { EXPIRY_INDEX_KEY, sourceKey } from "../../apps/api/src/lib/pdf-editor/session-store.js";
import { fixtures, readFixture } from "../fixtures/index.js";
import {
  closeTrackedSessions,
  download,
  EDIT_PDF,
  editDoc,
  getJson,
  type InspectBody,
  openSession,
  opsPart,
  pdfPart,
  postParts,
  settleJson,
  trackSession,
} from "../helpers/edit-pdf.js";
import { probePdf } from "../helpers/fitz-probe.js";
import { hasFitz } from "../helpers/python-gate.js";
import { waitForTerminalFrame } from "../helpers/terminal-frame.js";
import { buildTestApp, createUserAndLogin, loginAsAdmin, type TestApp } from "./test-server.js";

const PDF = readFixture(fixtures.document.pdf3);

function sessionDirExists(sessionId: string): boolean {
  const root = path.join(process.env.WORKSPACE_PATH as string, "uploads");
  try {
    return readdirSync(root).includes(`pe-${sessionId}`);
  } catch {
    return false;
  }
}

async function withSyncWait<T>(ms: number, run: () => Promise<T>): Promise<T> {
  const original = env.SYNC_WAIT_MS;
  env.SYNC_WAIT_MS = ms;
  try {
    return await run();
  } finally {
    env.SYNC_WAIT_MS = original;
  }
}

describe.skipIf(!hasFitz)("edit-pdf sessions", () => {
  let testApp: TestApp;
  let app: TestApp["app"];
  let token: string;
  let otherToken: string;

  beforeAll(async () => {
    testApp = await buildTestApp();
    app = testApp.app;
    token = await loginAsAdmin(app);
    otherToken = (await createUserAndLogin(app, "pdfeditorother")).token;
  });

  afterEach(async () => {
    await closeTrackedSessions(app);
  });

  afterAll(async () => {
    await testApp.cleanup();
  });

  it("answers a session open past the sync window with 202 and serves the inspect afterwards", async () => {
    const res = await withSyncWait(1, () =>
      postParts(app, `${EDIT_PDF}/session`, token, [pdfPart(PDF)]),
    );
    expect(res.statusCode, res.body).toBe(202);
    const accepted = res.json() as { sessionId: string; jobId: string };
    trackSession(accepted.sessionId, token);
    expect(accepted.sessionId).toEqual(expect.any(String));
    const frame = await waitForTerminalFrame(accepted.jobId, 120_000);
    expect(frame.phase).toBe("complete");

    const result = await getJson(
      app,
      `${EDIT_PDF}/session/${accepted.sessionId}/inspect-result/${accepted.jobId}`,
      token,
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().inspect.document.pageCount).toBe(3);

    // The JSON result is read once and then removed.
    const again = await getJson(
      app,
      `${EDIT_PDF}/session/${accepted.sessionId}/inspect-result/${accepted.jobId}`,
      token,
    );
    expect(again.statusCode).toBe(404);
  }, 180_000);

  it("answers a save past the sync window with 202 and puts the edit result in the completion frame", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const res = await withSyncWait(1, () =>
      postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        opsPart(editDoc()),
      ]),
    );
    expect(res.statusCode, res.body).toBe(202);
    const { jobId } = res.json() as { jobId: string };
    const frame = await waitForTerminalFrame(jobId, 120_000);
    expect(frame.phase, JSON.stringify(frame)).toBe("complete");
    const result = frame.result as Record<string, unknown>;
    expect(result).toMatchObject({ replaceSkipped: 0, readOnlyFilled: [] });
    expect(Array.isArray(result.warnings)).toBe(true);
    const out = await download(app, result.downloadUrl);
    expect(probePdf(out).pages).toHaveLength(3);

    const status = await getJson(app, `/api/v1/jobs/${jobId}`, token);
    expect(status.statusCode).toBe(200);
  }, 180_000);

  it("keeps a throwaway session for a one-off save past the sync window until the save lands", async () => {
    const res = await withSyncWait(1, () =>
      postParts(app, EDIT_PDF, token, [pdfPart(PDF), opsPart(editDoc())]),
    );
    expect(res.statusCode, res.body).toBe(202);
    const frame = await waitForTerminalFrame((res.json() as { jobId: string }).jobId, 120_000);
    expect(frame.phase).toBe("complete");
    expect((frame.result as { downloadUrl: string }).downloadUrl).toMatch(/_edited\.pdf$/);
  }, 180_000);

  it("hides a session from another user", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const urls = [
      `${EDIT_PDF}/session/${sessionId}/inspect?from=0&to=0`,
      `${EDIT_PDF}/session/${sessionId}/source`,
      `${EDIT_PDF}/session/${sessionId}/signatures`,
    ];
    for (const url of urls) {
      const res = await getJson(app, url, otherToken);
      expect(res.statusCode, url).toBe(404);
    }
    const ocr = await app.inject({
      method: "POST",
      url: `${EDIT_PDF}/session/${sessionId}/ocr`,
      headers: { authorization: `Bearer ${otherToken}` },
      payload: { language: "eng" },
    });
    expect(ocr.statusCode).toBe(404);
    const save = await postParts(app, EDIT_PDF, otherToken, [
      { name: "sessionId", content: sessionId },
      opsPart(editDoc()),
    ]);
    expect(save.statusCode).toBe(404);
    const asset = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, otherToken, [
      { name: "kind", content: "attachment" },
      { name: "file", filename: "a.txt", contentType: "text/plain", content: "hi" },
    ]);
    expect(asset.statusCode).toBe(404);
    const del = await app.inject({
      method: "DELETE",
      url: `${EDIT_PDF}/session/${sessionId}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(del.statusCode).toBe(404);
    // The owner still has it.
    const own = await getJson(app, `${EDIT_PDF}/session/${sessionId}/source`, token);
    expect(own.statusCode).toBe(200);
  }, 120_000);

  it("answers 404 for a malformed or unknown session id", async () => {
    for (const id of ["nope", "../../etc", "00000000-0000-4000-8000-000000000000"]) {
      const res = await getJson(app, `${EDIT_PDF}/session/${encodeURIComponent(id)}/source`, token);
      expect(res.statusCode, id).toBe(404);
    }
  });

  it("removes an expired session's storage in the sweep", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    expect(sessionDirExists(sessionId)).toBe(true);
    // Redis is shared across test forks, so expire only this session rather
    // than sweeping with a clock pushed past every session's TTL.
    await sharedRedis().zadd(EXPIRY_INDEX_KEY, 1, sessionId);
    await pdfEditorSessionSweepJob();
    expect(sessionDirExists(sessionId)).toBe(false);
    expect(await sharedRedis().zscore(EXPIRY_INDEX_KEY, sessionId)).toBeNull();
    const res = await getJson(app, `${EDIT_PDF}/session/${sessionId}/source`, token);
    expect(res.statusCode).toBe(404);
  }, 120_000);

  it("never serves one user's queued inspect result to another", async () => {
    const res = await withSyncWait(1, () =>
      postParts(app, `${EDIT_PDF}/session`, token, [pdfPart(PDF)]),
    );
    expect(res.statusCode, res.body).toBe(202);
    const { sessionId, jobId } = res.json() as { sessionId: string; jobId: string };
    trackSession(sessionId, token);
    await waitForTerminalFrame(jobId, 120_000);
    const url = `${EDIT_PDF}/session/${sessionId}/inspect-result/${jobId}`;
    expect((await getJson(app, url, otherToken)).statusCode).toBe(404);
    // A session of the other user cannot reach this job either.
    const theirs = await openSession(app, otherToken, PDF);
    const cross = await getJson(
      app,
      `${EDIT_PDF}/session/${theirs.sessionId}/inspect-result/${jobId}`,
      otherToken,
    );
    expect(cross.statusCode).toBe(404);
    expect((await getJson(app, url, token)).statusCode).toBe(200);
  }, 180_000);

  it("answers a queued PDF asset upload with its id and serves {assetId, inspect} afterwards", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const res = await withSyncWait(1, () =>
      postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
        { name: "kind", content: "pdf" },
        pdfPart(readFixture(fixtures.document.pdf2), "extra.pdf"),
      ]),
    );
    expect(res.statusCode, res.body).toBe(202);
    const { assetId, jobId } = res.json() as { assetId: string; jobId: string };
    await waitForTerminalFrame(jobId, 120_000);
    const result = await getJson(
      app,
      `${EDIT_PDF}/session/${sessionId}/inspect-result/${jobId}`,
      token,
    );
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json()).toMatchObject({ assetId, inspect: { document: { pageCount: 2 } } });
  }, 180_000);

  it("inspects a page range of an inserted PDF asset, inline and past the sync window", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const upload = await settleJson(
      app,
      token,
      sessionId,
      await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
        { name: "kind", content: "pdf" },
        pdfPart(readFixture(fixtures.document.pdf2), "extra.pdf"),
      ]),
    );
    const assetId = String(upload.assetId);
    const url = `${EDIT_PDF}/session/${sessionId}/assets/${assetId}/inspect`;

    const inline = await settleJson(
      app,
      token,
      sessionId,
      await getJson(app, `${url}?from=0&to=1`, token),
    );
    const inspect = inline.inspect as InspectBody;
    expect(inspect.document).toBeNull();
    expect(inspect.pages.map((p) => p.index)).toEqual([0, 1]);
    expect(inspect.pages.some((p) => p.spans.length > 0)).toBe(true);

    const queued = await withSyncWait(1, () => getJson(app, `${url}?from=1&to=1`, token));
    expect(queued.statusCode, queued.body).toBe(202);
    expect(queued.json()).toMatchObject({ assetId });
    const followed = await settleJson(app, token, sessionId, queued);
    expect(followed).toMatchObject({ assetId, inspect: { pages: [{ index: 1 }] } });
  }, 180_000);

  it("refuses an asset inspect outside the asset's pages, for a non-PDF asset, or another user", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const pdfAsset = await settleJson(
      app,
      token,
      sessionId,
      await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
        { name: "kind", content: "pdf" },
        pdfPart(readFixture(fixtures.document.pdf2), "extra.pdf"),
      ]),
    );
    const base = `${EDIT_PDF}/session/${sessionId}/assets/${String(pdfAsset.assetId)}/inspect`;

    const outOfRange = await getJson(app, `${base}?from=1&to=2`, token);
    expect(outOfRange.statusCode).toBe(400);
    expect(outOfRange.json()).toMatchObject({ code: "PAGE_OUT_OF_RANGE" });
    const tooWide = await getJson(app, `${base}?from=0&to=20`, token);
    expect(tooWide.statusCode).toBe(400);
    expect(tooWide.json()).toMatchObject({ code: "INVALID_RANGE" });

    const other = await getJson(app, `${base}?from=0&to=0`, otherToken);
    expect(other.statusCode).toBe(404);

    const image = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "image" },
      {
        name: "file",
        filename: "a.png",
        contentType: "image/png",
        content: readFixture(fixtures.image.base.png200),
      },
    ]);
    expect(image.statusCode, image.body).toBe(200);
    const imageId = String((image.json() as { assetId: string }).assetId);
    for (const id of [imageId, "00000000-0000-4000-8000-000000000000", "nope"]) {
      const res = await getJson(
        app,
        `${EDIT_PDF}/session/${sessionId}/assets/${id}/inspect?from=0&to=0`,
        token,
      );
      expect(res.statusCode, id).toBe(404);
    }
  }, 180_000);

  it("keeps a worker's coded inspect failure on the 202 path: frame, row and result route", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    // A source that needs a password the session never stores makes the
    // inspect script itself refuse with a code.
    await putObject(sourceKey(sessionId), readFixture(fixtures.document.encrypted));
    const res = await withSyncWait(1, () =>
      getJson(app, `${EDIT_PDF}/session/${sessionId}/inspect?from=0&to=0`, token),
    );
    expect(res.statusCode, res.body).toBe(202);
    const { jobId } = res.json() as { jobId: string };
    const frame = await waitForTerminalFrame(jobId, 120_000);
    expect(frame).toMatchObject({ phase: "failed", code: "PASSWORD_REQUIRED", httpStatus: 400 });
    const result = await getJson(
      app,
      `${EDIT_PDF}/session/${sessionId}/inspect-result/${jobId}`,
      token,
    );
    expect(result.statusCode).toBe(400);
    expect(result.json()).toMatchObject({ code: "PASSWORD_REQUIRED" });

    const sync = await getJson(app, `${EDIT_PDF}/session/${sessionId}/inspect?from=0&to=0`, token);
    expect(sync.statusCode).toBe(400);
    expect(sync.json()).toMatchObject({ code: "PASSWORD_REQUIRED" });
  }, 180_000);

  it("keeps a coded signing failure on the 202 path", async () => {
    const { sessionId } = await openSession(app, token, PDF);
    const cert = await postParts(app, `${EDIT_PDF}/session/${sessionId}/assets`, token, [
      { name: "kind", content: "cert" },
      {
        name: "file",
        filename: "me.p12",
        contentType: "application/x-pkcs12",
        content: Buffer.from("not a pkcs12 archive"),
      },
    ]);
    const { assetId } = cert.json() as { assetId: string };
    const res = await withSyncWait(1, () =>
      postParts(app, EDIT_PDF, token, [
        { name: "sessionId", content: sessionId },
        opsPart(
          editDoc({
            export: {
              digitalSignature: {
                certAssetId: assetId,
                certPassword: "x",
                field: { kind: "invisible" },
              },
            },
          }),
        ),
      ]),
    );
    expect(res.statusCode, res.body).toBe(202);
    const frame = await waitForTerminalFrame((res.json() as { jobId: string }).jobId, 120_000);
    expect(frame).toMatchObject({ phase: "failed", httpStatus: 400 });
    expect(String(frame.code)).toMatch(/^CERT_/);
  }, 180_000);
});
