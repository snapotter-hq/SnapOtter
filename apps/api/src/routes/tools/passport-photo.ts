import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectFaceLandmarks, removeBackground } from "@snapotter/ai";
import {
  FEATURE_BUNDLES,
  formatTargetKb,
  hasServerErrorStatus,
  isSafeMessageError,
  isToolInputError,
  kbToBytes,
  PASSPORT_SPECS,
  PRINT_LAYOUTS,
  ToolInputError,
  toolInputErrorCode,
} from "@snapotter/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import sharp, { type OverlayOptions } from "sharp";
import { z } from "zod";
import { db, schema } from "../../db/index.js";
import { insertToolJobAlias } from "../../jobs/enqueue.js";
import { INVALID_CLIENT_JOB_ID_ERROR, type Pool, parseClientJobIdField } from "../../jobs/types.js";
import { analyticsDistinctId } from "../../lib/analytics-distinct-id.js";
import { autoOrient } from "../../lib/auto-orient.js";
import { clientDisconnectSignal, dropIfClientGone } from "../../lib/client-disconnect-signal.js";
import { recordCompletedToolJob } from "../../lib/completed-job.js";
import { formatZodErrors, stripInternalPaths } from "../../lib/errors.js";
import { featureGateErrorFields, getFirstMissingBundleForTool } from "../../lib/feature-status.js";
import { validateImageBuffer } from "../../lib/file-validation.js";
import { sanitizeFilename } from "../../lib/filename.js";
import { isDecoderUnavailable } from "../../lib/format-decoders.js";
import {
  asInputErrorIfUndecodable,
  imageSizeLimitError,
  withImageEncodeContext,
} from "../../lib/image-error.js";
import { prepareRouteImage } from "../../lib/image-input-prep.js";
import { logger } from "../../lib/logger.js";
import { multipartFailure } from "../../lib/multipart-parts.js";
import {
  getObjectBuffer,
  isMissingObjectError,
  isStorageServiceFault,
  isValidObjectKey,
  normalizeOperationalWriteError,
  normalizeS3ReadFault,
  putObject,
} from "../../lib/object-storage.js";
import { isUniqueViolation } from "../../lib/pg-errors.js";
import { safeIsRemoteAiConfigured, safeRefreshRemoteAiCapabilities } from "../../lib/remote-ai.js";
import { withRouteScratch } from "../../lib/route-scratch.js";
import { discardUnenqueuedUploads, settleUnenqueuedAlias } from "../../lib/upload-cleanup.js";
import { InputValidationError } from "../../modality/contract.js";
import { hasEffectivePermission } from "../../permissions.js";
import { getAuthUser } from "../../plugins/auth.js";
import { updateSingleFileProgress } from "../progress.js";
import {
  enqueueAndAwaitToolJob,
  registerDirectJobProcessFn,
  registerToolProcessFn,
  type ToolProcessResultV2,
  type ToolProcessV2,
} from "../tool-factory.js";

const landmarkPointSchema = z.object({ x: z.number(), y: z.number() });

const landmarksSchema = z.object({
  leftEye: landmarkPointSchema,
  rightEye: landmarkPointSchema,
  eyeCenter: landmarkPointSchema,
  chin: landmarkPointSchema,
  forehead: landmarkPointSchema,
  crown: landmarkPointSchema,
  nose: landmarkPointSchema,
  faceCenterX: z.number(),
});

const TOOL_ID = "passport-photo";

/** What a generate job carries: the cutout itself is the job's input object. */
const generateSettingsSchema = z.object({
  filename: z.string(),
  countryCode: z.string(),
  documentType: z.string().default("passport"),
  bgColor: z.string().default("#FFFFFF"),
  printLayout: z.string().default("none"),
  maxFileSizeKb: z.number().default(0),
  dpi: z.number().min(72).max(1200).default(300),
  customWidthMm: z.number().optional(),
  customHeightMm: z.number().optional(),
  zoom: z.number().min(0.5).max(3).default(1),
  adjustX: z.number().default(0),
  adjustY: z.number().default(0),
  landmarks: landmarksSchema,
  imageWidth: z.number(),
  imageHeight: z.number(),
});

const generateRequestSchema = generateSettingsSchema.extend({
  /** Phase 1's jobId, naming the stored cutout. */
  jobId: z.string(),
  clientJobId: z.string().optional(),
});

function findCountrySpec(countryCode: string) {
  return PASSPORT_SPECS.find((s) => s.code === countryCode);
}

/**
 * Generate a print sheet that tiles passport photos onto standard paper.
 * Returns JPEG buffer or null if layout is "none".
 */
async function generatePrintSheet(
  photoBuffer: Buffer,
  photoWidthMm: number,
  photoHeightMm: number,
  layoutId: string,
): Promise<Buffer | null> {
  const layout = PRINT_LAYOUTS.find((l) => l.id === layoutId);
  if (!layout || layout.id === "none") return null;

  const DPI = 300;
  const MM_PER_INCH = 25.4;
  const GUTTER_MM = 2;

  const paperWidthPx = Math.round((layout.width / MM_PER_INCH) * DPI);
  const paperHeightPx = Math.round((layout.height / MM_PER_INCH) * DPI);
  const photoWidthPx = Math.round((photoWidthMm / MM_PER_INCH) * DPI);
  const photoHeightPx = Math.round((photoHeightMm / MM_PER_INCH) * DPI);
  const gutterPx = Math.round((GUTTER_MM / MM_PER_INCH) * DPI);

  const cols = Math.floor((paperWidthPx + gutterPx) / (photoWidthPx + gutterPx));
  const rows = Math.floor((paperHeightPx + gutterPx) / (photoHeightPx + gutterPx));

  if (cols < 1 || rows < 1) return null;

  // Center the grid on the paper
  const gridWidth = cols * photoWidthPx + (cols - 1) * gutterPx;
  const gridHeight = rows * photoHeightPx + (rows - 1) * gutterPx;
  const offsetX = Math.round((paperWidthPx - gridWidth) / 2);
  const offsetY = Math.round((paperHeightPx - gridHeight) / 2);

  // Resize photo to exact pixel dimensions. PNG, because this cell is about to
  // be composited onto the sheet several times and should not carry a
  // generation of its own into each one (#1190).
  const resizedPhoto = await sharp(photoBuffer)
    .resize(photoWidthPx, photoHeightPx, { fit: "fill" })
    .png()
    .toBuffer();

  // Build composite inputs
  const composites: OverlayOptions[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      composites.push({
        input: resizedPhoto,
        left: offsetX + col * (photoWidthPx + gutterPx),
        top: offsetY + row * (photoHeightPx + gutterPx),
      });
    }
  }

  return sharp({
    create: {
      width: paperWidthPx,
      height: paperHeightPx,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 95 })
    .toBuffer();
}

/**
 * Phase 2's job: crop the analyzed cutout to the document's spec, then tile a
 * print sheet when one was asked for. Failures keep the statuses the inline
 * route answered: 400 for a result too large to build, 422 with details for
 * anything else, and a server fault (storage, say) passes through as itself.
 */
export const processPassportGenerate: ToolProcessV2 = async ({
  jobId,
  inputs,
  settings: raw,
  report,
}) => {
  const {
    filename,
    countryCode,
    documentType,
    bgColor,
    printLayout,
    maxFileSizeKb,
    dpi: userDpi,
    customWidthMm,
    customHeightMm,
    zoom: userZoom,
    adjustX,
    adjustY,
    landmarks: rawLandmarks,
    imageWidth: imgW,
    imageHeight: imgH,
  } = generateSettingsSchema.parse(raw);
  const bgRemovedBuffer = inputs[0].buffer;

  const countrySpec = findCountrySpec(countryCode);
  const baseDoc =
    countrySpec?.documents.find((d) => d.type === documentType) ?? countrySpec?.documents[0];
  // Build effective doc spec: custom dimensions/DPI override country defaults
  const docSpec = {
    ...(baseDoc ?? {
      headHeightMin: 0.7,
      headHeightMax: 0.8,
      eyeLineFromBottom: 0.63,
      bgColor: "#FFFFFF",
      bgColors: ["#FFFFFF"],
      label: "Custom",
      type: "passport" as const,
      dpi: 300,
      width: 35,
      height: 45,
    }),
    width: customWidthMm ?? baseDoc?.width ?? 35,
    height: customHeightMm ?? baseDoc?.height ?? 45,
    dpi: userDpi,
  };

  report(10, "Cropping");
  try {
    // Use actual bg-removed image dimensions for crop (may differ from
    // the original image dimensions reported by the analyze endpoint).
    const bgMeta = await sharp(bgRemovedBuffer).metadata();
    const actualW = bgMeta.width ?? imgW;
    const actualH = bgMeta.height ?? imgH;

    // Convert normalized landmarks (0-1) to pixel coordinates in the
    // bg-removed image space (scale if dimensions differ from original).
    const scaleX = actualW / imgW;
    const scaleY = actualH / imgH;
    const crownYPx = (rawLandmarks.crown.y + adjustY) * imgH * scaleY;
    const chinYPx = (rawLandmarks.chin.y + adjustY) * imgH * scaleY;
    const eyeYPx = (rawLandmarks.eyeCenter.y + adjustY) * imgH * scaleY;
    const faceCenterXPx = (rawLandmarks.faceCenterX + adjustX) * imgW * scaleX;

    // Compute crop region from landmarks
    const targetHeadRatio = (docSpec.headHeightMin + docSpec.headHeightMax) / 2;
    const headHeightPx = chinYPx - crownYPx;
    const photoHeightPx = headHeightPx / targetHeadRatio;
    const aspectRatio = docSpec.width / docSpec.height;
    const photoWidthPx = photoHeightPx * aspectRatio;

    // Position: eye line should be at eyeLineFromBottom from photo bottom
    const baseTopY = eyeYPx - photoHeightPx * (1 - docSpec.eyeLineFromBottom);
    const baseLeftX = faceCenterXPx - photoWidthPx / 2;

    // Apply zoom: zoom > 1 = tighter crop (less body), zoom < 1 = wider (more body)
    // The zoomed region is centered on the base crop
    const zoomedW = photoWidthPx / userZoom;
    const zoomedH = photoHeightPx / userZoom;
    const leftX = baseLeftX + (photoWidthPx - zoomedW) / 2;
    const topY = baseTopY + (photoHeightPx - zoomedH) / 2;

    // Parse background color
    const hex = bgColor.replace("#", "");
    const bgR = Number.parseInt(hex.slice(0, 2), 16);
    const bgG = Number.parseInt(hex.slice(2, 4), 16);
    const bgB = Number.parseInt(hex.slice(4, 6), 16);
    const bgRgb = { r: bgR, g: bgG, b: bgB, alpha: 1 };

    // Composite bg-removed subject onto colored background
    const bgLayer = await sharp({
      create: { width: actualW, height: actualH, channels: 4, background: bgRgb },
    })
      .composite([{ input: bgRemovedBuffer, blend: "over" }])
      .png()
      .toBuffer();

    // The crop region may extend beyond the image (e.g. top of head above
    // the photo). Instead of clamping (which cuts off the head), pad the
    // image with background color so the full intended region is available.
    const rawLeft = Math.round(leftX);
    const rawTop = Math.round(topY);
    const rawW = Math.round(zoomedW);
    const rawH = Math.round(zoomedH);

    const padLeft = Math.max(0, -rawLeft);
    const padTop = Math.max(0, -rawTop);
    const padRight = Math.max(0, rawLeft + rawW - actualW);
    const padBottom = Math.max(0, rawTop + rawH - actualH);

    let sourceForCrop = bgLayer;
    if (padLeft > 0 || padTop > 0 || padRight > 0 || padBottom > 0) {
      // PNG: the extend paints a backdrop colour the source palette need not hold (#1190).
      sourceForCrop = await sharp(bgLayer)
        .extend({
          top: padTop,
          bottom: padBottom,
          left: padLeft,
          right: padRight,
          background: bgRgb,
        })
        .png()
        .toBuffer();
    }

    // Crop coordinates adjusted for padding
    const cropLeft = rawLeft + padLeft;
    const cropTop = rawTop + padTop;

    // Target pixel dimensions at 300 DPI
    const MM_PER_INCH = 25.4;
    const targetWidthPx = Math.round((docSpec.width / MM_PER_INCH) * docSpec.dpi);
    const targetHeightPx = Math.round((docSpec.height / MM_PER_INCH) * docSpec.dpi);

    // Extract crop region and resize to target dimensions
    let cropped = await sharp(sourceForCrop)
      .extract({ left: cropLeft, top: cropTop, width: rawW, height: rawH })
      .resize(targetWidthPx, targetHeightPx, { fit: "fill" })
      .jpeg({ quality: 95 })
      .toBuffer();

    // Compress to fit within max file size if specified
    if (maxFileSizeKb > 0) {
      const targetBytes = kbToBytes(maxFileSizeKb);
      let quality = 90;
      while (cropped.length > targetBytes && quality > 1) {
        quality = Math.max(1, quality - 5);
        cropped = await sharp(sourceForCrop)
          .extract({ left: cropLeft, top: cropTop, width: rawW, height: rawH })
          .resize(targetWidthPx, targetHeightPx, { fit: "fill" })
          .jpeg({ quality })
          .toBuffer();
      }
      // The spec fixes the pixel dimensions, so there is nothing left to
      // trade: say so instead of returning a photo over the cap (#1288).
      if (cropped.length > targetBytes) {
        throw new ToolInputError(
          `Couldn't get this photo under ${formatTargetKb(targetBytes)} at the required dimensions. Try a larger size limit.`,
          { code: "TARGET_SIZE_UNREACHABLE" },
        );
      }
    }

    const stem = filename.replace(/\.[^.]+$/, "");
    const resultPayload: Record<string, unknown> = {
      dimensions: {
        widthMm: docSpec.width,
        heightMm: docSpec.height,
        widthPx: targetWidthPx,
        heightPx: targetHeightPx,
        dpi: docSpec.dpi,
      },
      spec: {
        country: countrySpec?.name ?? "Custom",
        countryCode: countrySpec?.code ?? "CUSTOM",
        documentType: docSpec.type,
        documentLabel: docSpec.label,
      },
    };

    // Generate print sheet if requested
    let extraOutputs: ToolProcessResultV2["extraOutputs"];
    if (printLayout !== "none") {
      report(70, "Building print sheet");
      const printBuffer = await generatePrintSheet(
        cropped,
        docSpec.width,
        docSpec.height,
        printLayout,
      );

      if (printBuffer) {
        if (!jobId)
          throw new Error("passport-photo generate needs its job id to link the print sheet");
        const printFilename = `${stem}_passport_print_${printLayout}.jpg`;
        extraOutputs = [{ name: printFilename, buffer: printBuffer, contentType: "image/jpeg" }];
        resultPayload.printDownloadUrl = `/api/v1/download/${jobId}/${encodeURIComponent(printFilename)}`;
      }
    }

    return {
      buffer: cropped,
      filename: `${stem}_passport.jpg`,
      contentType: "image/jpeg",
      resultPayload,
      extraOutputs,
    };
  } catch (err) {
    if (hasServerErrorStatus(err)) throw err;
    const tooLarge = imageSizeLimitError(err);
    if (tooLarge) throw new InputValidationError(tooLarge.message, 400, undefined, tooLarge.code);
    // The worker logs only server faults, and this one answers 422.
    if (!isToolInputError(err)) {
      logger.error({ err, toolId: TOOL_ID }, "Passport photo generation failed");
    }
    throw new InputValidationError(
      "Passport photo generation failed",
      422,
      stripInternalPaths(err instanceof Error ? err.message : "Unknown error"),
      toolInputErrorCode(err),
    );
  }
};

/**
 * Passport photo tool with two-phase flow:
 *
 * Phase 1 (POST /passport-photo/analyze): AI face detection + bg removal.
 *   Returns landmarks, preview, and caches images for generate phase.
 *
 * Phase 2 (POST /passport-photo/generate): Sharp crop/resize/tile.
 *   Uses cached images. No AI re-run. Queued as a BullMQ job like the factory
 *   tools: 200 with the result inside the sync window, 202 after it.
 */
export function registerPassportPhoto(app: FastifyInstance) {
  // ── Phase 1: Analyze (face landmarks + bg removal) ────────────────
  app.post(
    "/api/v1/tools/image/passport-photo/analyze",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const toolId = "passport-photo";
      let fileBuffer: Buffer | null = null;
      let filename = "image";
      let clientJobId: string | null = null;
      let clientJobIdRaw: string | null = null;

      try {
        const parts = request.parts();
        for await (const part of parts) {
          if (part.type === "file") {
            const chunks: Buffer[] = [];
            for await (const chunk of part.file) chunks.push(chunk);
            fileBuffer = Buffer.concat(chunks);
            filename = sanitizeFilename(part.filename ?? "image");
          } else if (part.fieldname === "clientJobId") {
            clientJobIdRaw = part.value as string;
          }
        }
      } catch (err) {
        const failure = multipartFailure(err);
        return reply.status(failure.status).send(failure.body);
      }

      const clientJobIdField = parseClientJobIdField(clientJobIdRaw);
      if (clientJobIdField === null) {
        return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
      }
      clientJobId = clientJobIdField ?? null;

      if (!fileBuffer || fileBuffer.length === 0) {
        return reply.status(400).send({ error: "No image file provided" });
      }

      const validation = await validateImageBuffer(fileBuffer, filename);
      if (!validation.valid) {
        return reply.status(400).send({ error: `Invalid image: ${validation.reason}` });
      }

      // Passport Photo needs two bundles (face-detection + background-removal);
      // report whichever one the user still has to install. The /analyze path
      // does not match the tool-set refresh hook, so probe the worker here.
      if (safeIsRemoteAiConfigured()) await safeRefreshRemoteAiCapabilities();
      const missingBundleId = getFirstMissingBundleForTool(toolId);
      if (missingBundleId) {
        const bundle = FEATURE_BUNDLES[missingBundleId];
        return reply.status(409).send({
          error: "Feature not installed",
          code: "FEATURE_NOT_INSTALLED",
          feature: missingBundleId,
          featureName: bundle?.name ?? toolId,
          estimatedSize: bundle?.estimatedSize ?? "unknown",
          ...featureGateErrorFields(missingBundleId),
        });
      }

      // Progress goes out under the caller's clientJobId, so reserve it first:
      // the row says whose run this is, and an id that's already taken gets a
      // 409 instead of this run's progress landing in someone else's row.
      if (clientJobId) {
        try {
          await db.insert(schema.jobs).values({
            id: clientJobId,
            userId: getAuthUser(request)?.id ?? null,
            type: "single",
            status: "processing",
            inputRefs: [],
          });
        } catch (err) {
          if (isUniqueViolation(err)) {
            return reply.status(409).send({ error: "Job ID already in use", code: "CONFLICT" });
          }
          throw err;
        }
      }

      try {
        const prepared = await prepareRouteImage(fileBuffer, filename, validation.format, {
          log: request.log,
          signal: clientDisconnectSignal(reply),
          rewriteFilenameToPng: true,
        });
        fileBuffer = prepared.buffer;
        filename = prepared.filename;
        const orientedBuffer = fileBuffer;

        request.log.info(
          { toolId: "passport-photo", imageSize: orientedBuffer.length },
          "Starting passport photo analysis",
        );

        const jobId = randomUUID();

        // Progress callback
        const jobIdForProgress = clientJobId;
        const onProgress = jobIdForProgress
          ? (percent: number, stage: string) => {
              void updateSingleFileProgress({
                jobId: jobIdForProgress,
                phase: "processing",
                stage,
                percent: Math.min(percent, 95),
              });
            }
          : undefined;

        // Step 1: Detect face landmarks (0-30% of progress)
        const landmarkProgress = onProgress
          ? (percent: number, stage: string) => {
              onProgress(Math.round(percent * 0.3), stage);
            }
          : undefined;

        let landmarksResult: Awaited<ReturnType<typeof detectFaceLandmarks>>;
        try {
          landmarksResult = await detectFaceLandmarks(orientedBuffer, landmarkProgress, {
            toolId: "passport-photo",
          });
        } catch (err) {
          throw await asInputErrorIfUndecodable(orientedBuffer, err);
        }

        if (!landmarksResult.faceDetected || !landmarksResult.landmarks) {
          if (clientJobId) {
            await updateSingleFileProgress({
              jobId: clientJobId,
              phase: "complete",
              percent: 100,
              result: { jobId, faceDetected: false },
            }).catch((persistErr) => {
              request.log.error(
                { err: persistErr, jobId: clientJobId, toolId: "passport-photo" },
                "Failed to persist passport photo analysis progress",
              );
            });
          }
          return reply.status(422).send({
            error: "No face detected",
            details:
              "Could not detect a face in the uploaded image. Please upload a clear, front-facing photo with good lighting.",
          });
        }

        // Step 2: Remove background with birefnet-portrait (30-95%)
        const bgProgress = onProgress
          ? (percent: number, stage: string) => {
              onProgress(30 + Math.round(percent * 0.65), stage);
            }
          : undefined;

        const bgRemovedBuffer = await withRouteScratch("passport-photo", async (scratchDir) => {
          try {
            return await removeBackground(
              orientedBuffer,
              scratchDir,
              { model: "birefnet-portrait", toolId: "passport-photo" },
              bgProgress,
            );
          } catch (err) {
            throw await asInputErrorIfUndecodable(orientedBuffer, err);
          }
        });

        // Create a smaller preview for fast transfer (max 800px wide)
        const meta = await sharp(bgRemovedBuffer).metadata();
        const previewWidth = Math.min(meta.width ?? 800, 800);
        const previewBuffer = await sharp(bgRemovedBuffer)
          .resize({ width: previewWidth, withoutEnlargement: true })
          .png()
          .toBuffer({ resolveWithObject: true });

        const preview = previewBuffer.data.toString("base64");

        // Save bg-removed image to object storage for generate phase. The row
        // records who ran the analysis, which generate checks before reading it.
        const bgRemovedFilename = `${filename.replace(/\.[^.]+$/, "")}_nobg.png`;
        const bgRemovedKey = `outputs/${jobId}/${bgRemovedFilename}`;
        await recordCompletedToolJob({
          jobId,
          userId: getAuthUser(request)?.id ?? null,
          toolId: "passport-photo",
          outputRefs: [bgRemovedKey],
        });
        await putObject(bgRemovedKey, bgRemovedBuffer);

        if (clientJobId) {
          await updateSingleFileProgress({
            jobId: clientJobId,
            phase: "complete",
            percent: 100,
            result: { jobId, faceDetected: true },
          }).catch((persistErr) => {
            request.log.error(
              { err: persistErr, jobId: clientJobId, toolId: "passport-photo" },
              "Failed to persist passport photo analysis progress",
            );
          });
        }

        return reply.send({
          jobId,
          filename,
          preview,
          previewWidth: previewBuffer.info.width,
          previewHeight: previewBuffer.info.height,
          landmarks: landmarksResult.landmarks,
          imageWidth: landmarksResult.imageWidth,
          imageHeight: landmarksResult.imageHeight,
        });
      } catch (rawErr) {
        if (dropIfClientGone(request, reply, rawErr, "passport-photo")) return reply;
        const err = normalizeOperationalWriteError(rawErr);
        const details = stripInternalPaths(err instanceof Error ? err.message : "Unknown error");
        const progressError =
          hasServerErrorStatus(err) && !isSafeMessageError(err)
            ? "Passport photo analysis failed"
            : details;
        if (clientJobId) {
          await updateSingleFileProgress({
            jobId: clientJobId,
            phase: "failed",
            percent: 0,
            error: progressError,
          }).catch((persistErr) => {
            request.log.error(
              { err: persistErr, jobId: clientJobId, toolId: "passport-photo" },
              "Failed to persist passport photo analysis progress",
            );
          });
        }
        if (err instanceof InputValidationError) {
          return reply.status(400).send({ error: err.message });
        }
        if (isDecoderUnavailable(err)) throw err;
        if (hasServerErrorStatus(err)) throw err;
        if (!isToolInputError(err)) {
          request.log.error({ err, toolId: "passport-photo" }, "Passport photo analysis failed");
        }
        return reply.status(422).send({
          error: "Passport photo analysis failed",
          details,
        });
      }
    },
  );

  // ── Base route: return 409 when a bundle is missing, else 400, so generic callers don't get 404 ──────
  app.post(
    "/api/v1/tools/image/passport-photo",
    async (_request: FastifyRequest, reply: FastifyReply) => {
      const toolId = "passport-photo";
      const missingBundleId = getFirstMissingBundleForTool(toolId);
      if (missingBundleId) {
        const bundle = FEATURE_BUNDLES[missingBundleId];
        return reply.status(409).send({
          error: "Feature not installed",
          code: "FEATURE_NOT_INSTALLED",
          feature: missingBundleId,
          featureName: bundle?.name ?? toolId,
          estimatedSize: bundle?.estimatedSize ?? "unknown",
          ...featureGateErrorFields(missingBundleId),
        });
      }
      return reply.status(400).send({
        error: "Use /api/v1/tools/image/passport-photo/analyze or /generate",
      });
    },
  );

  // ── Phase 2: Generate (crop + resize + tile), queued ─────────────
  registerDirectJobProcessFn(TOOL_ID, processPassportGenerate);

  app.post(
    "/api/v1/tools/image/passport-photo/generate",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const parseResult = generateRequestSchema.safeParse(request.body);
      if (!parseResult.success) {
        return reply.status(400).send({
          error: "Invalid settings",
          details: formatZodErrors(parseResult.error.issues),
        });
      }
      const { jobId: analyzeJobId, clientJobId: clientJobIdRaw, ...settings } = parseResult.data;

      const clientJobIdField = parseClientJobIdField(clientJobIdRaw ?? null);
      if (clientJobIdField === null) {
        return reply.status(400).send({ error: INVALID_CLIENT_JOB_ID_ERROR });
      }
      const clientJobId = clientJobIdField ?? null;

      if (!findCountrySpec(settings.countryCode) && !settings.customWidthMm) {
        return reply.status(400).send({ error: `Unknown country code: ${settings.countryCode}` });
      }

      // Read analyze's stored output before queueing. A missing object means
      // the analysis expired and the client must re-run it (#1674); any other
      // read failure is a storage fault and belongs to the error handler and
      // Sentry.
      const bgRemovedFilename = `${settings.filename.replace(/\.[^.]+$/, "")}_nobg.png`;
      const bgRemovedKey = `outputs/${analyzeJobId}/${bgRemovedFilename}`;
      // A key the store would refuse is the client's mistake, not a fault.
      if (!isValidObjectKey(bgRemovedKey)) {
        return reply.status(400).send({ error: "Invalid jobId or filename" });
      }
      // The jobId comes from the client, so only the user who ran Phase 1 (or
      // a files:all holder) may read its outputs. 404 hides whether it exists.
      const user = getAuthUser(request);
      if (user) {
        const [job] = await db
          .select({ userId: schema.jobs.userId })
          .from(schema.jobs)
          .where(eq(schema.jobs.id, analyzeJobId));
        if (job?.userId !== user.id && !(await hasEffectivePermission(user, "files:all"))) {
          return reply.status(404).send({ error: "Job not found" });
        }
      }
      let bgRemovedBuffer: Buffer;
      try {
        bgRemovedBuffer = await getObjectBuffer(bgRemovedKey);
      } catch (err) {
        if (isStorageServiceFault(err)) throw normalizeS3ReadFault(err);
        if (!isMissingObjectError(err)) throw err;
        // Expected once in a while; a stream of these means the volume or
        // bucket lost outputs it should still hold.
        request.log.warn(
          { jobId: analyzeJobId, toolId: TOOL_ID },
          "Analyze output missing at generate",
        );
        return reply.status(410).send({
          error: "This photo's analysis has expired. Analyze it again, then generate.",
          code: "ANALYSIS_EXPIRED",
        });
      }

      // A fresh server-generated jobId, so Phase 2 never writes into a
      // client-selected prefix or exposes the Phase 1 jobId.
      const jobId = randomUUID();
      // The cheap crop runs on the image pool rather than behind the AI
      // pool's one-at-a-time background removals.
      const pool: Pool = "image";
      const enqueueState = { enqueued: false };
      let aliasStamped = false;
      try {
        // Stamp the client-facing alias before the upload so a cancel landing
        // before the enqueue has a durable pointer to resolve (#886).
        if (clientJobId && clientJobId !== jobId) {
          aliasStamped =
            (await insertToolJobAlias({ jobId, clientJobId, userId: user?.id ?? null, pool })) !==
            false;
        }

        // The job gets its own copy: the worker and the storage sweep treat
        // uploads/<jobId>/ as the job's, and analyze's output has to outlive
        // this run so the user can generate again with other settings.
        const inputRef = `uploads/${jobId}/${bgRemovedFilename}`;
        await putObject(inputRef, bgRemovedBuffer);

        return await enqueueAndAwaitToolJob(request, reply, {
          jobData: {
            jobId,
            toolId: TOOL_ID,
            userId: user?.id ?? null,
            username: user?.username,
            requestIp: request.ip,
            requestId: request.id,
            pool,
            inputRefs: [inputRef],
            filename: bgRemovedFilename,
            settings,
            clientJobId: clientJobId ?? undefined,
            kind: "tool",
            analyticsDistinctId: analyticsDistinctId(request),
          },
          inputFileCount: 1,
          totalInputSize: bgRemovedBuffer.length,
          state: enqueueState,
        });
      } finally {
        if (!enqueueState.enqueued) {
          await discardUnenqueuedUploads(jobId, request.log);
          if (aliasStamped) await settleUnenqueuedAlias(jobId, clientJobId, request.log);
        }
      }
    },
  );
  // ── Pipeline/batch registry ──────────────────────────────────────
  const pipelineSettingsSchema = z.object({
    countryCode: z.string(),
    documentType: z.string().default("passport"),
    bgColor: z.string().default("#FFFFFF"),
    printLayout: z.string().default("none"),
    adjustX: z.number().default(0),
    adjustY: z.number().default(0),
  });

  registerToolProcessFn({
    toolId: "passport-photo",
    settingsSchema: pipelineSettingsSchema,
    process: withImageEncodeContext<unknown>(
      "Passport photo generation failed",
      (s) => (s as z.infer<typeof pipelineSettingsSchema>)?.countryCode ?? "passport",
      async (inputBuffer, settings, filename, ctx) => {
        const s = settings as z.infer<typeof pipelineSettingsSchema>;
        const countrySpec = PASSPORT_SPECS.find((sp) => sp.code === s.countryCode);
        if (!countrySpec) throw new ToolInputError(`Unknown country code: ${s.countryCode}`);

        const docSpec = countrySpec.documents.find((d) => d.type === s.documentType);
        if (!docSpec)
          throw new ToolInputError(`No ${s.documentType} spec for ${s.countryCode}`, {
            code: "INVALID_SETTINGS",
          });

        const orientedBuffer = await autoOrient(inputBuffer);

        // Step 1: Detect face landmarks
        let landmarksResult: Awaited<ReturnType<typeof detectFaceLandmarks>>;
        try {
          landmarksResult = await detectFaceLandmarks(orientedBuffer, undefined, {
            toolId: "passport-photo",
            signal: ctx?.signal,
          });
        } catch (err) {
          throw await asInputErrorIfUndecodable(orientedBuffer, err);
        }
        if (!landmarksResult.faceDetected || !landmarksResult.landmarks) {
          throw new ToolInputError(
            "No face detected. Please upload a clear, front-facing photo with good lighting.",
            { code: "NO_FACE_DETECTED" },
          );
        }

        const landmarks = landmarksResult.landmarks;
        const imgW = landmarksResult.imageWidth;
        const imgH = landmarksResult.imageHeight;

        // Step 2: Remove background
        const scratchDir = ctx?.scratchDir ?? join(tmpdir(), "snapotter-scratch", randomUUID());
        const needsCleanup = !ctx?.scratchDir;
        if (needsCleanup) await mkdir(scratchDir, { recursive: true });

        let bgRemovedBuffer: Buffer;
        try {
          try {
            bgRemovedBuffer = await removeBackground(orientedBuffer, scratchDir, {
              model: "birefnet-portrait",
              toolId: "passport-photo",
              signal: ctx?.signal,
            });
          } catch (err) {
            throw await asInputErrorIfUndecodable(orientedBuffer, err);
          }
        } finally {
          if (needsCleanup) await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
        }

        // Step 3: Compute crop using actual bg-removed image dimensions (may differ from original)
        const bgRemovedMeta = await sharp(bgRemovedBuffer).metadata();
        const actualW = bgRemovedMeta.width ?? imgW;
        const actualH = bgRemovedMeta.height ?? imgH;
        const scaleX = actualW / imgW;
        const scaleY = actualH / imgH;

        // Convert normalized landmarks (0-1) to pixel coordinates in bg-removed space
        const crownYPx = (landmarks.crown.y + s.adjustY) * imgH * scaleY;
        const chinYPx = (landmarks.chin.y + s.adjustY) * imgH * scaleY;
        const eyeYPx = (landmarks.eyeCenter.y + s.adjustY) * imgH * scaleY;
        const faceCenterXPx = (landmarks.faceCenterX + s.adjustX) * imgW * scaleX;

        const targetHeadRatio = (docSpec.headHeightMin + docSpec.headHeightMax) / 2;
        const headHeightPx = chinYPx - crownYPx;
        const photoHeightPx = headHeightPx / targetHeadRatio;
        const aspectRatio = docSpec.width / docSpec.height;
        const photoWidthPx = photoHeightPx * aspectRatio;

        const topY = eyeYPx - photoHeightPx * (1 - docSpec.eyeLineFromBottom);
        const leftX = faceCenterXPx - photoWidthPx / 2;

        // Composite onto background
        const hex = s.bgColor.replace("#", "");
        const bgR = Number.parseInt(hex.slice(0, 2), 16);
        const bgG = Number.parseInt(hex.slice(2, 4), 16);
        const bgB = Number.parseInt(hex.slice(4, 6), 16);
        const bgRgb = { r: bgR, g: bgG, b: bgB, alpha: 1 };

        const bgLayer = await sharp({
          create: {
            width: actualW,
            height: actualH,
            channels: 4,
            background: bgRgb,
          },
        })
          .composite([{ input: bgRemovedBuffer, blend: "over" }])
          .png()
          .toBuffer();

        // Pad instead of clamp so the crop region can extend beyond the image
        const rawLeft = Math.round(leftX);
        const rawTop = Math.round(topY);
        const rawW = Math.round(photoWidthPx);
        const rawH = Math.round(photoHeightPx);

        const padLeft = Math.max(0, -rawLeft);
        const padTop = Math.max(0, -rawTop);
        const padRight = Math.max(0, rawLeft + rawW - actualW);
        const padBottom = Math.max(0, rawTop + rawH - actualH);

        let sourceForCrop = bgLayer;
        if (padLeft > 0 || padTop > 0 || padRight > 0 || padBottom > 0) {
          // PNG: the extend paints a backdrop colour the source palette need not hold (#1190).
          sourceForCrop = await sharp(bgLayer)
            .extend({
              top: padTop,
              bottom: padBottom,
              left: padLeft,
              right: padRight,
              background: bgRgb,
            })
            .png()
            .toBuffer();
        }

        const cropLeft = rawLeft + padLeft;
        const cropTop = rawTop + padTop;

        const MM_PER_INCH = 25.4;
        const targetWidthPx = Math.round((docSpec.width / MM_PER_INCH) * docSpec.dpi);
        const targetHeightPx = Math.round((docSpec.height / MM_PER_INCH) * docSpec.dpi);

        const result = await sharp(sourceForCrop)
          .extract({ left: cropLeft, top: cropTop, width: rawW, height: rawH })
          .resize(targetWidthPx, targetHeightPx, { fit: "fill" })
          .jpeg({ quality: 95 })
          .toBuffer();

        const stem = filename.replace(/\.[^.]+$/, "");
        return { buffer: result, filename: `${stem}_passport.jpg`, contentType: "image/jpeg" };
      },
    ),
  });
}
