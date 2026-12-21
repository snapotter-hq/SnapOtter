import type { FastifyInstance } from "fastify";
import { registerAssetRoutes } from "./assets.js";
import { registerSaveRoute } from "./save.js";
import { registerSessionRoutes } from "./session.js";
import "./worker.js";

/**
 * PDF editor routes, all under /api/v1/tools/pdf/edit-pdf so the tool access
 * gate covers every one of them.
 *
 * A session holds the decrypted source PDF and the assets the editor uploads
 * (images, inserted PDFs, attachments, signing certificates) under
 * `uploads/pe-<sessionId>/`. Reads (inspect, signatures, OCR) and the save run
 * as BullMQ jobs on the docs pool through one AI job handler that dispatches
 * on `settings.mode`. Read jobs return JSON that the route reads back and
 * deletes; they are tagged as an `analyze` step so tool_used and the audit log
 * count only saves as runs. The save (POST /) is the public tool endpoint: it
 * takes a sessionId, or a `file` for a one-off call, which gets a throwaway
 * session that is deleted once the save settles.
 */
export function registerEditPdf(app: FastifyInstance) {
  registerSessionRoutes(app);
  registerAssetRoutes(app);
  registerSaveRoute(app);
}
