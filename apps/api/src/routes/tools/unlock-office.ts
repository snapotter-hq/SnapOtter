import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  decryptOfficePy,
  isEncryptedOfficeContainer,
  stripOfficeProtection,
} from "@snapotter/doc-engine";
import { ToolInputError } from "@snapotter/shared";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createToolRoute } from "../tool-factory.js";

const settingsSchema = z.object({
  // Sheet and workbook protection carries no password to check, so the field is
  // optional. It is only needed for a package encrypted with a known password.
  password: z.string().min(1).max(256).optional(),
});

const CONTENT_TYPES = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

export function registerUnlockOffice(app: FastifyInstance) {
  createToolRoute(app, {
    toolId: "unlock-office",
    settingsSchema,
    // An encrypted .xlsx/.docx/.pptx is an OLE2 container, not a zip, so the
    // intake magic check has to let it through for this tool alone.
    allowEncryptedOffice: true,
    redactSettingsForAudit: (settings) => {
      const s = settings as z.infer<typeof settingsSchema>;
      return {
        ...s,
        ...(s.password !== undefined ? { password: "<redacted>" } : {}),
      };
    },
    process: async () => {
      throw new Error("unlock-office is v2-only");
    },
    processV2: async (ctx) => {
      const settings = settingsSchema.parse(ctx.settings);
      const input = ctx.inputs[0];
      const base = input.filename.replace(/\.[^.]+$/, "");
      let buffer = input.buffer;
      let decrypted = false;

      ctx.report(10, settings.password ? "Decrypting" : "Reading the package");
      if (isEncryptedOfficeContainer(buffer)) {
        if (!settings.password) {
          throw new ToolInputError(
            "This Office file is encrypted. Enter the password used to open it, then try again.",
            { code: "PASSWORD_REQUIRED" },
          );
        }
        const safeName = input.filename.replace(/[^A-Za-z0-9._-]/g, "_");
        const inPath = join(ctx.scratchDir, `in-${safeName}`);
        const decryptedPath = join(ctx.scratchDir, `decrypted-${safeName}`);
        await writeFile(inPath, buffer);
        const result = await decryptOfficePy(inPath, decryptedPath, settings.password, {
          signal: ctx.signal,
        });
        decrypted = result.decrypted;
        buffer = await readFile(decryptedPath);
      }

      ctx.report(60, "Removing protection");
      const stripped = stripOfficeProtection(buffer);
      const filename = `${base}_unlocked.${stripped.kind}`;
      const outPath = join(ctx.scratchDir, filename);
      await writeFile(outPath, stripped.buffer);
      ctx.report(95, "Done");

      return {
        scratchPath: outPath,
        filename,
        contentType: CONTENT_TYPES[stripped.kind],
        ...(stripped.removed.length === 0 && !decrypted
          ? { warnings: ["No sheet, workbook, document, or presentation protection was found."] }
          : {}),
        resultPayload: { decrypted, removed: stripped.removed },
      };
    },
  });
}
