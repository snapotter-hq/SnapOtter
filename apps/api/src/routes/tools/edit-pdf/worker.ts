import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import {
  pdfEditorApplyPy,
  pdfEditorInspectPy,
  pdfEditorOcrPy,
  pdfEditorSignPy,
  pdfEditorSigsPy,
  qpdfEncryptWithPermissions,
  qpdfLinearize,
} from "@snapotter/doc-engine";
import { type EditDocument, editDocumentSchema, ToolInputError } from "@snapotter/shared";
import type { z } from "zod";
import { registerAiJobHandler } from "../../../jobs/ai-handlers.js";
import type { ToolJobData } from "../../../jobs/types.js";
import {
  copyObjectToFile,
  deleteObject,
  isMissingObjectError,
  putObject,
} from "../../../lib/object-storage.js";
import {
  encryptPermissions,
  restoreEditSecrets,
  signFieldFor,
} from "../../../lib/pdf-editor/apply-plan.js";
import { resolveFontPaths } from "../../../lib/pdf-editor/font-paths.js";
import {
  deleteSession,
  removeAsset,
  type SessionAsset,
  sourceKey,
} from "../../../lib/pdf-editor/session-store.js";
import {
  type applySettingsSchema,
  firstInspectRange,
  jobSettingsSchema,
  readObject,
  TOOL_ID,
} from "./shared.js";

function jsonOutput(name: string, value: unknown) {
  return {
    buffer: Buffer.from(JSON.stringify(value), "utf8"),
    filename: name,
    contentType: "application/json",
  };
}

async function fetchAsset(asset: SessionAsset, path: string, signal: AbortSignal): Promise<void> {
  try {
    await copyObjectToFile(asset.key, path, { maxBytes: Number.MAX_SAFE_INTEGER, signal });
  } catch (err) {
    if (isMissingObjectError(err)) {
      throw new ToolInputError(
        `Uploaded file ${asset.filename} is no longer available. Upload it again.`,
        {
          code: "ASSET_MISSING",
        },
      );
    }
    throw err;
  }
}

async function readOps(key: string): Promise<EditDocument> {
  let raw: Buffer;
  try {
    raw = await readObject(key);
  } catch (err) {
    if (isMissingObjectError(err)) {
      throw new ToolInputError("The edit document for this save is no longer available.", {
        code: "OPS_MISSING",
      });
    }
    throw err;
  }
  return editDocumentSchema.parse(JSON.parse(raw.toString("utf8")));
}

/** Certificates never outlive the save that used them, whatever its outcome. */
async function dropCertificates(sessionId: string, assets: SessionAsset[]): Promise<void> {
  for (const asset of assets) {
    if (asset.kind !== "cert") continue;
    await removeAsset(sessionId, asset.assetId).catch(() => {});
    await deleteObject(asset.key).catch(() => {});
  }
}

registerAiJobHandler(TOOL_ID, async (input, data, ctx) => {
  const settings = jobSettingsSchema.parse(data.settings);
  const dir = await mkdtemp(join(ctx.scratchDir, "edit-pdf-"));
  const inPath = join(dir, "in.pdf");
  try {
    await writeFile(inPath, input);
    ctx.signal.throwIfAborted();

    if (settings.mode === "inspect") {
      ctx.report(20, "reading");
      const inspect = await pdfEditorInspectPy(
        { input: inPath, pages: settings.pages, includeDocument: settings.includeDocument },
        { signal: ctx.signal },
      );
      return jsonOutput("inspect.json", inspect);
    }

    if (settings.mode === "sigs") {
      ctx.report(20, "validating");
      return jsonOutput(
        "signatures.json",
        await pdfEditorSigsPy({ input: inPath }, { signal: ctx.signal }),
      );
    }

    if (settings.mode === "ocr") {
      const outPath = join(dir, "ocr.pdf");
      ctx.report(10, "recognizing");
      const ocr = await pdfEditorOcrPy(
        { input: inPath, output: outPath, language: settings.language },
        { signal: ctx.signal },
      );
      ctx.report(85, "reading");
      const inspect = await pdfEditorInspectPy(
        {
          input: outPath,
          pages: firstInspectRange(settings.pageCount),
          includeDocument: true,
        },
        { signal: ctx.signal },
      );
      // The source is replaced last: a job canceled before here leaves the
      // session as the editor still shows it.
      ctx.signal.throwIfAborted();
      await putObject(sourceKey(settings.sessionId), await readFile(outPath));
      return jsonOutput("ocr.json", { ocr, inspect });
    }

    const assets = Object.values(settings.assets);
    // Apply jobs run once (maxAttempts 1), so everything the save consumed
    // goes whether it worked or not: the certificate, the stored ops and a
    // throwaway session.
    try {
      const ops = restoreEditSecrets(await readOps(settings.opsKey), settings.secrets);
      return await runApply(inPath, dir, data, settings, ops, assets, ctx);
    } finally {
      await dropCertificates(settings.sessionId, assets);
      await deleteObject(settings.opsKey).catch(() => {});
      if (settings.ephemeral) {
        await deleteSession(settings.sessionId).catch((err) => {
          ctx.log?.warn(
            { err, sessionId: settings.sessionId },
            "throwaway PDF editor session cleanup failed",
          );
        });
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function runApply(
  inPath: string,
  dir: string,
  data: ToolJobData,
  settings: z.infer<typeof applySettingsSchema>,
  ops: EditDocument,
  assets: SessionAsset[],
  ctx: Parameters<Parameters<typeof registerAiJobHandler>[1]>[2],
) {
  const sources: Record<string, string> = {};
  const images: Record<string, string> = {};
  const attachments: Record<string, string> = {};
  let certPath: string | null = null;
  for (const asset of assets) {
    ctx.signal.throwIfAborted();
    const path = join(dir, `a-${asset.assetId}${extname(asset.key)}`);
    await fetchAsset(asset, path, ctx.signal);
    if (asset.kind === "pdf") sources[asset.assetId] = path;
    else if (asset.kind === "image") images[asset.assetId] = path;
    else if (asset.kind === "cert") certPath = path;
    else attachments[asset.assetId] = path;
  }

  ctx.report(10, "applying");
  let current = join(dir, "applied.pdf");
  const applied = await pdfEditorApplyPy(
    {
      input: inPath,
      output: current,
      sources,
      images,
      attachments,
      fonts: resolveFontPaths(),
      ops,
      author: settings.author,
      date: settings.date,
    },
    { signal: ctx.signal },
  );

  const { encrypt, linearize, digitalSignature } = ops.export;
  if (encrypt) {
    ctx.report(75, "encrypting");
    const next = join(dir, "encrypted.pdf");
    await qpdfEncryptWithPermissions(
      current,
      next,
      {
        userPassword: encrypt.userPassword,
        ownerPassword: encrypt.ownerPassword,
        permissions: encryptPermissions(encrypt),
        linearize,
      },
      { signal: ctx.signal },
    );
    current = next;
  } else if (linearize) {
    ctx.report(75, "linearizing");
    const next = join(dir, "linearized.pdf");
    await qpdfLinearize(current, next, { signal: ctx.signal });
    current = next;
  }

  if (digitalSignature) {
    if (!certPath) {
      throw new ToolInputError("The signing certificate is not uploaded to this session.", {
        code: "ASSET_MISSING",
      });
    }
    ctx.report(85, "signing");
    const next = join(dir, "signed.pdf");
    await pdfEditorSignPy(
      {
        input: current,
        output: next,
        // The owner password opens the file with full rights, including when
        // the user password is empty.
        password: encrypt ? encrypt.ownerPassword : null,
        cert: certPath,
        certPassword: digitalSignature.certPassword,
        field: signFieldFor(ops, digitalSignature.field),
        reason: digitalSignature.reason,
        location: digitalSignature.location,
        contactInfo: digitalSignature.contactInfo,
      },
      { signal: ctx.signal },
    );
    current = next;
  }

  ctx.report(95, "saving");
  const buffer = await readFile(current);
  return {
    buffer,
    filename: `${data.filename.replace(/\.[^.]+$/, "")}_edited.pdf`,
    contentType: "application/pdf",
    resultPayload: {
      warnings: applied.warnings,
      replaceSkipped: applied.replaceSkipped,
      readOnlyFilled: applied.readOnlyFilled,
    },
  };
}
