import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { env } from "../config.js";
import { validateImageBuffer } from "../lib/file-validation.js";
import { multipartFailure, readFilePart } from "../lib/multipart-parts.js";
import {
  consumeHandoffSignature,
  createSignatureHandoff,
  HANDOFF_TTL_MS,
  lookupHandoffToken,
  MAX_HANDOFF_SIGNATURE_BYTES,
  storeHandoffSignature,
} from "../lib/signature-handoff.js";
import { requireAuth } from "../plugins/auth.js";

/**
 * QR signature handoff for the sign-pdf tool (#1102).
 *
 * The desktop creates a session for the document it is signing and shows a QR
 * code for `/sign/<token>`. The phone opens that page without a session: the
 * token is the only capability it carries, it expires after five minutes, it
 * works once, and it reaches nothing but the one signature it uploads. The
 * desktop polls with its own authenticated session, and only the user who
 * created the session, polling for the same signing job, can read it.
 *
 * The public pair lives under `/api/v1/sign-pdf-handoff/` so PUBLIC_PATHS can
 * exempt exactly that prefix and nothing wider. The authenticated pair stays
 * under the tool's own route so the normal tool access gate applies.
 */

const PUBLIC_PREFIX = "/api/v1/sign-pdf-handoff";

const createBodySchema = z.object({
  // The desktop's id for the signing session (the file entry being signed), so
  // a signature captured for one document cannot be delivered to another.
  jobId: z.string().trim().min(1).max(200),
});

const pollQuerySchema = z.object({
  jobId: z.string().trim().min(1).max(200),
});

const tokenParamsSchema = z.object({
  token: z.string().min(1).max(200),
});

const sessionParamsSchema = z.object({
  sessionId: z.string().uuid(),
});

function invalid(reply: FastifyReply, message: string, details?: string) {
  return reply.status(400).send({ error: message, ...(details ? { details } : {}) });
}

/** The mobile link, including the deployment path when the app runs under one. */
function mobilePath(token: string): string {
  return `${env.BASE_PATH}/sign/${token}`;
}

export function registerSignPdfHandoff(app: FastifyInstance): void {
  app.post("/api/v1/tools/pdf/sign-pdf/handoff", async (request: FastifyRequest, reply) => {
    const user = requireAuth(request, reply);
    if (!user) return reply;

    const parsed = createBodySchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, "jobId is required");

    const handoff = await createSignatureHandoff({ userId: user.id, jobId: parsed.data.jobId });
    request.log.info(
      { userId: user.id, sessionId: handoff.sessionId, ttlMs: HANDOFF_TTL_MS },
      "signature handoff created",
    );
    return reply.status(201).send({
      sessionId: handoff.sessionId,
      token: handoff.token,
      mobilePath: mobilePath(handoff.token),
      expiresAt: new Date(handoff.expiresAt).toISOString(),
    });
  });

  app.get(
    "/api/v1/tools/pdf/sign-pdf/handoff/:sessionId",
    async (request: FastifyRequest, reply) => {
      const user = requireAuth(request, reply);
      if (!user) return reply;

      const params = sessionParamsSchema.safeParse(request.params);
      if (!params.success) return invalid(reply, "Invalid signing session");
      const query = pollQuerySchema.safeParse(request.query);
      if (!query.success) return invalid(reply, "jobId is required");

      // A poll's whole point is the current state; a cached "pending" would
      // keep the panel waiting after the phone has already sent.
      reply.header("Cache-Control", "no-store");

      const outcome = await consumeHandoffSignature({
        sessionId: params.data.sessionId,
        userId: user.id,
        jobId: query.data.jobId,
      });
      if (outcome.status === "missing" || outcome.status === "mismatch") {
        // A different user or a different job gets the same answer as a
        // session that never existed, so neither can be probed for.
        return reply.status(404).send({ error: "Signing session not found" });
      }
      if (outcome.status === "expired") {
        return reply
          .status(410)
          .send({ error: "Signing session expired", code: "HANDOFF_EXPIRED" });
      }
      if (outcome.status === "claimed") {
        return reply
          .status(410)
          .send({ error: "Signature already delivered", code: "HANDOFF_ALREADY_CLAIMED" });
      }
      if (outcome.status === "pending") {
        return reply.send({
          status: "pending",
          expiresAt: new Date(outcome.expiresAt).toISOString(),
        });
      }
      return reply.send({
        status: "ready",
        signature: outcome.signature,
        jobId: outcome.jobId,
        expiresAt: new Date(outcome.expiresAt).toISOString(),
      });
    },
  );

  // Public: the phone says whether the link it scanned is still good. No
  // identity, document, or job data crosses this boundary.
  app.get(`${PUBLIC_PREFIX}/:token`, async (request: FastifyRequest, reply) => {
    const params = tokenParamsSchema.safeParse(request.params);
    if (!params.success) return invalid(reply, "Invalid link");
    reply.header("Cache-Control", "no-store");
    const lookup = await lookupHandoffToken(params.data.token);
    if (lookup === "missing") return reply.status(404).send({ error: "Link not found" });
    if (lookup === "expired") {
      return reply.status(410).send({ error: "Link expired", code: "HANDOFF_EXPIRED" });
    }
    return reply.send({
      status: lookup.status,
      expiresAt: new Date(lookup.expiresAt).toISOString(),
    });
  });

  // Public: the captured PNG, and nothing else. One megabyte, PNG only, and
  // one upload per session.
  app.post(`${PUBLIC_PREFIX}/:token/signature`, async (request: FastifyRequest, reply) => {
    const params = tokenParamsSchema.safeParse(request.params);
    if (!params.success) return invalid(reply, "Invalid link");

    let png: Buffer | null = null;
    try {
      for await (const part of request.parts({
        limits: { fileSize: MAX_HANDOFF_SIGNATURE_BYTES, files: 1 },
      })) {
        if (part.type !== "file") continue;
        if (part.mimetype !== "image/png") {
          part.file.resume();
          return reply
            .status(415)
            .send({ error: "Signature must be a PNG", code: "HANDOFF_UNSUPPORTED_TYPE" });
        }
        png = await readFilePart(part.file);
      }
    } catch (err) {
      const failure = multipartFailure(err);
      return reply.status(failure.status).send(failure.body);
    }

    if (!png || png.length === 0) return invalid(reply, "No signature uploaded");

    const validation = await validateImageBuffer(png, "signature.png");
    if (!validation.valid || validation.format !== "png") {
      return invalid(reply, "Signature must be a PNG image");
    }

    const outcome = await storeHandoffSignature(
      params.data.token,
      `data:image/png;base64,${png.toString("base64")}`,
    );
    if (outcome === "missing") return reply.status(404).send({ error: "Link not found" });
    if (outcome === "expired") {
      return reply.status(410).send({ error: "Link expired", code: "HANDOFF_EXPIRED" });
    }
    if (outcome === "used") {
      return reply
        .status(409)
        .send({ error: "This link was already used", code: "HANDOFF_ALREADY_USED" });
    }
    return reply.send({ ok: true });
  });
}
