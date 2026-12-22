import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { qpdfPageCount } from "@snapotter/doc-engine";
import { isEngineCrash } from "@snapotter/shared/server";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../../../config.js";
import { reportEngineUnavailable } from "../../../lib/engine-unavailable.js";
import { validateImageBuffer } from "../../../lib/file-validation.js";
import { multipartFailure } from "../../../lib/multipart-parts.js";
import { copyObjectToFile, deleteObject } from "../../../lib/object-storage.js";
import { fontFilePath } from "../../../lib/pdf-editor/font-paths.js";
import {
  addAsset,
  assetCount,
  assetKey,
  getAsset,
  removeAsset,
  type SessionAsset,
  type SessionAssetKind,
} from "../../../lib/pdf-editor/session-store.js";
import { receiveUpload } from "../../../lib/upload-stream.js";
import { InputValidationError } from "../../../modality/contract.js";
import { validatePdfPath } from "../../../modality/document-input.js";
import { displayName } from "./session.js";
import {
  ASSET_KINDS,
  assetLimitBytes,
  BASE,
  CERT_EXTENSIONS,
  CERT_MAX_BYTES,
  DAMAGED_HINT,
  IMAGE_FORMATS,
  inputErrorBody,
  jsonJob,
  liveSession,
  notFound,
  type Params,
  rangeQuerySchema,
  readObject,
  runJsonJob,
  safeExtension,
  TOOL_ID,
  UUID,
} from "./shared.js";

export function registerAssetRoutes(app: FastifyInstance) {
  app.post<{ Params: Params }>(`${BASE}/session/:id/assets`, async (request, reply) => {
    const meta = await liveSession(request);
    if (!meta) return notFound(reply);
    const cap = env.PDF_EDITOR_MAX_ASSETS_PER_SESSION;
    if (cap > 0 && (await assetCount(meta.sessionId)) >= cap) {
      return reply.status(413).send({
        error: `A PDF editor session holds at most ${cap} files`,
        code: "TOO_MANY_ASSETS",
      });
    }
    const assetId = randomUUID();
    let key: string | null = null;
    let filename = "asset";
    let size = 0;
    let kindRaw: string | null = null;
    let kind: SessionAssetKind | null = null;
    let kindProblem: "missing" | "invalid" | null = null;
    let registered = false;
    try {
      try {
        for await (const part of request.parts()) {
          if (part.type !== "file") {
            if (part.fieldname === "kind" && kindRaw === null) kindRaw = String(part.value);
            continue;
          }
          if (key !== null || part.fieldname !== "file") {
            part.file.resume();
            continue;
          }
          // The kind picks the size cap, so it has to arrive before the bytes.
          const parsed = z.enum(ASSET_KINDS).safeParse(kindRaw);
          if (!parsed.success) {
            kindProblem = kindRaw === null ? "missing" : "invalid";
            part.file.resume();
            continue;
          }
          kind = parsed.data;
          filename = displayName(part.filename || "asset");
          const name = `a-${assetId}.${safeExtension(filename)}`;
          const upload = await receiveUpload(part, `pe-${meta.sessionId}`, {
            maxBytes: kind === "cert" ? CERT_MAX_BYTES : assetLimitBytes(),
            uniqueName: () => name,
          });
          key = upload.key;
          size = upload.size;
        }
      } catch (err) {
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }
      if (kindProblem === "missing") {
        return reply.status(400).send({
          error: "Send the kind field before the file",
          code: "ASSET_KIND_REQUIRED",
        });
      }
      if (kindProblem === "invalid") {
        return reply.status(400).send({
          error: `kind must be one of ${ASSET_KINDS.join(", ")}`,
          code: "INVALID_ASSET_KIND",
        });
      }
      if (!key || !kind) return reply.status(400).send({ error: "No file provided" });
      const expectedKey = assetKey(meta.sessionId, assetId, safeExtension(filename));
      if (key !== expectedKey) throw new Error("asset key does not match the session layout");
      const check = await validateAsset(request, kind, key, filename, size);
      if ("status" in check) return reply.status(check.status).send(check.body);

      const asset: SessionAsset = { assetId, kind, filename, key, ...check };
      await addAsset(meta.sessionId, asset);
      registered = true;
      if (kind !== "pdf") return reply.send({ assetId });

      const data = jsonJob(request, meta, key, {
        mode: "inspect",
        sessionId: meta.sessionId,
        pages: [],
        includeDocument: true,
        assetId,
      });
      let res: Awaited<ReturnType<typeof runJsonJob>>;
      try {
        res = await runJsonJob(request, reply, data, (inspect) => ({ assetId, inspect }), {
          assetId,
        });
      } catch (err) {
        await removeAsset(meta.sessionId, assetId);
        registered = false;
        throw err;
      }
      if (reply.statusCode >= 400) {
        await removeAsset(meta.sessionId, assetId);
        registered = false;
      }
      return res;
    } finally {
      if (!registered && key) {
        await deleteObject(key).catch((err) => {
          request.log.warn({ err, assetId }, "rejected PDF editor asset cleanup failed");
        });
      }
    }
  });

  // Page-level inspect of an inserted PDF, so its pages edit like the source's.
  app.get<{ Params: Params & { assetId: string }; Querystring: Record<string, string> }>(
    `${BASE}/session/:id/assets/:assetId/inspect`,
    async (request, reply) => {
      const meta = await liveSession(request);
      if (!meta) return notFound(reply);
      const asset = UUID.test(request.params.assetId)
        ? await getAsset(meta.sessionId, request.params.assetId)
        : null;
      if (asset?.kind !== "pdf") {
        return reply.status(404).send({ error: "Asset not found", code: "ASSET_NOT_FOUND" });
      }
      const parsed = rangeQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.status(400).send({
          error: "Invalid page range",
          code: "INVALID_RANGE",
          details: parsed.error.issues.map((i) => i.message).join("; "),
        });
      }
      // Assets stored before the count was recorded leave the bound to the script.
      if (asset.pageCount !== undefined && parsed.data.to >= asset.pageCount) {
        return reply.status(400).send({
          error: `Page range out of bounds (0..${asset.pageCount - 1})`,
          code: "PAGE_OUT_OF_RANGE",
        });
      }
      const data = jsonJob(request, meta, asset.key, {
        mode: "inspect",
        sessionId: meta.sessionId,
        pages: [parsed.data.from, parsed.data.to],
        includeDocument: false,
        assetId: asset.assetId,
      });
      return runJsonJob(request, reply, data, (inspect) => ({ assetId: asset.assetId, inspect }), {
        assetId: asset.assetId,
      });
    },
  );

  // Fonts for the browser preview. Only catalog data builds the path.
  app.get<{ Params: { fontId: string; style: string } }>(
    `${BASE}/fonts/:fontId/:style`,
    async (request, reply) => {
      const path = fontFilePath(request.params.fontId, request.params.style);
      if (!path) return reply.status(404).send({ error: "Font not installed" });
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch {
        return reply.status(404).send({ error: "Font not installed" });
      }
      return reply
        .header("Content-Type", path.toLowerCase().endsWith(".otf") ? "font/otf" : "font/ttf")
        .header("Content-Length", String(size))
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .send(createReadStream(path));
    },
  );
}

type AssetRejection = { status: number; body: Record<string, unknown> };

/**
 * Check an uploaded asset against its kind. Images must be PNG or JPEG (what
 * PyMuPDF embeds as is), inserted PDFs must open without a password and stay
 * inside the page limit, certificates are small PKCS#12 files. An accepted
 * PDF reports its page count.
 */
async function validateAsset(
  request: FastifyRequest,
  kind: SessionAssetKind,
  key: string,
  filename: string,
  size: number,
): Promise<AssetRejection | { pageCount?: number }> {
  if (size === 0)
    return { status: 400, body: { error: "The file is empty", code: "INVALID_ASSET" } };
  if (kind === "cert") {
    if (!CERT_EXTENSIONS.has(safeExtension(filename))) {
      return {
        status: 400,
        body: { error: "A certificate must be a .p12 or .pfx file", code: "INVALID_ASSET" },
      };
    }
    if (size > CERT_MAX_BYTES) {
      return {
        status: 413,
        body: { error: "A certificate file is at most 100 KB", code: "ASSET_TOO_LARGE" },
      };
    }
    return {};
  }
  if (kind === "image") {
    const result = await validateImageBuffer(await readObject(key), filename);
    if (!result.valid) {
      return {
        status: 400,
        body: { error: `Invalid image: ${result.reason}`, code: "INVALID_ASSET" },
      };
    }
    if (!IMAGE_FORMATS.has(result.format)) {
      return { status: 400, body: { error: "Images must be PNG or JPEG", code: "INVALID_ASSET" } };
    }
    return {};
  }
  if (kind === "pdf") {
    const scratch = await mkdtemp(join(tmpdir(), "edit-pdf-asset-"));
    try {
      const path = join(scratch, "asset.pdf");
      await copyObjectToFile(key, path, { maxBytes: Number.MAX_SAFE_INTEGER });
      let pages: number;
      try {
        await validatePdfPath(path, { rejectPasswordProtected: true, log: request.log });
        pages = await qpdfPageCount(path);
        if (env.PDF_EDITOR_MAX_PAGES > 0 && pages > env.PDF_EDITOR_MAX_PAGES) {
          return {
            status: 413,
            body: {
              error: `This PDF has ${pages} pages; the editor inserts up to ${env.PDF_EDITOR_MAX_PAGES}.`,
              code: "TOO_MANY_PAGES",
            },
          };
        }
      } catch (err) {
        if (err instanceof InputValidationError) {
          if (err.statusCode >= 500) reportEngineUnavailable(err, TOOL_ID, request.log);
          return inputErrorBody(err);
        }
        if (isEngineCrash(err)) throw err;
        return {
          status: 422,
          body: { error: DAMAGED_HINT, code: "PDF_DAMAGED" },
        };
      }
      return { pageCount: pages };
    } finally {
      await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }
  return {};
}
