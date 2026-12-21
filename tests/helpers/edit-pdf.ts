import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { expect } from "vitest";
import { createMultipartPayload } from "../integration/test-server.js";
import { waitForTerminalFrame } from "./terminal-frame.js";

/** Shared plumbing for the edit-pdf integration suites. */

export const EDIT_PDF = "/api/v1/tools/pdf/edit-pdf";

type Part = Parameters<typeof createMultipartPayload>[0][number];

export function pdfPart(content: Buffer, filename = "doc.pdf"): Part {
  return { name: "file", filename, contentType: "application/pdf", content };
}

export function postParts(
  app: FastifyInstance,
  url: string,
  token: string | null,
  parts: Part[],
): Promise<LightMyRequestResponse> {
  const { body, contentType } = createMultipartPayload(parts);
  return app.inject({
    method: "POST",
    url,
    headers: {
      "content-type": contentType,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body,
  });
}

export function getJson(
  app: FastifyInstance,
  url: string,
  token: string | null,
): Promise<LightMyRequestResponse> {
  return app.inject({
    method: "GET",
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

/**
 * The body of a JSON job answered 200, or, after a 202, the result read back
 * from the session's inspect-result route once the job settles.
 */
export async function settleJson(
  app: FastifyInstance,
  token: string,
  sessionId: string,
  res: LightMyRequestResponse,
): Promise<Record<string, unknown>> {
  expect([200, 202], res.body).toContain(res.statusCode);
  const body = res.json() as Record<string, unknown>;
  if (res.statusCode === 200) return body;
  const jobId = String(body.jobId);
  const frame = await waitForTerminalFrame(jobId, 120_000);
  expect(frame.phase).toBe("complete");
  const result = await getJson(
    app,
    `${EDIT_PDF}/session/${sessionId}/inspect-result/${jobId}`,
    token,
  );
  expect(result.statusCode, result.body).toBe(200);
  return result.json() as Record<string, unknown>;
}

const opened: Array<{ sessionId: string; token: string }> = [];

/**
 * Remember a session a test opened so `closeTrackedSessions` ends it. Sessions
 * count against PDF_EDITOR_MAX_SESSIONS_PER_USER, so a suite that leaves them
 * open runs into the cap.
 */
export function trackSession(sessionId: string, token: string): void {
  opened.push({ sessionId, token });
}

/** DELETE every tracked session; call it from afterEach. */
export async function closeTrackedSessions(app: FastifyInstance): Promise<void> {
  for (const { sessionId, token } of opened.splice(0)) {
    await app.inject({
      method: "DELETE",
      url: `${EDIT_PDF}/session/${sessionId}`,
      headers: { authorization: `Bearer ${token}` },
    });
  }
}

/** Open a session on `pdf` and return its id and first inspect; the session is tracked. */
export async function openSession(
  app: FastifyInstance,
  token: string,
  pdf: Buffer,
  extra: Part[] = [],
): Promise<{ sessionId: string; inspect: InspectBody }> {
  const res = await postParts(app, `${EDIT_PDF}/session`, token, [pdfPart(pdf), ...extra]);
  expect([200, 202], res.body).toContain(res.statusCode);
  const sessionId = String((res.json() as { sessionId: string }).sessionId);
  trackSession(sessionId, token);
  const body = await settleJson(app, token, sessionId, res);
  return { sessionId, inspect: body.inspect as InspectBody };
}

export interface InspectBody {
  document: { pageCount: number; flags: Record<string, boolean> } | null;
  pages: Array<{
    index: number;
    rect: { x0: number; y0: number; x1: number; y1: number };
    spans: Array<{
      id: string;
      text: string;
      bbox: { x0: number; y0: number; x1: number; y1: number };
    }>;
  }>;
}

/**
 * The save's result: the 200 body, or after a 202 the completion frame's
 * result, which is what a client following the job over SSE receives.
 */
export async function settleSave(res: LightMyRequestResponse): Promise<Record<string, unknown>> {
  expect([200, 202], res.body).toContain(res.statusCode);
  const body = res.json() as Record<string, unknown>;
  if (res.statusCode === 200) return body;
  const frame = await waitForTerminalFrame(String(body.jobId), 120_000);
  expect(frame.phase, JSON.stringify(frame)).toBe("complete");
  return frame.result as Record<string, unknown>;
}

export async function download(app: FastifyInstance, url: unknown): Promise<Buffer> {
  const res = await app.inject({ method: "GET", url: String(url) });
  expect(res.statusCode).toBe(200);
  return res.rawPayload;
}

/** A version-1 edit document keeping every page of a `pageCount`-page base, in order. */
export function basePages(pageCount: number) {
  return Array.from({ length: pageCount }, (_, i) => ({
    id: `p${i + 1}`,
    kind: "source" as const,
    source: "base",
    index: i,
    rotate: 0,
  }));
}

export function editDoc(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    pages: basePages(3),
    objects: [],
    document: {},
    export: {},
    ...overrides,
  };
}

export function opsPart(doc: unknown): Part {
  return { name: "ops", content: JSON.stringify(doc) };
}
