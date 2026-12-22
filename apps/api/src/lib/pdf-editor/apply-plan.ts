import type { PdfEditorSignField, QpdfPermissions } from "@snapotter/doc-engine";
import type { EditDocument, ExportOptions } from "@snapotter/shared";
import type { SessionAsset, SessionAssetKind } from "./session-store.js";

/**
 * Pure planning steps of a PDF editor save: which uploaded assets an edit
 * document needs, the limits it must stay under, and the arguments the
 * qpdf and pyHanko passes take. Kept free of IO so the route and the worker
 * agree on them and they can be tested without a server.
 */

/** What an asset is used as. An attachment can be any uploaded file. */
export type AssetUse = "pdf" | "image" | "attachment" | "cert";

const ACCEPTS: Record<AssetUse, readonly SessionAssetKind[]> = {
  pdf: ["pdf"],
  image: ["image"],
  attachment: ["image", "pdf", "attachment"],
  cert: ["cert"],
};

export function referencedAssets(doc: EditDocument): Map<string, AssetUse> {
  const uses = new Map<string, AssetUse>();
  for (const page of doc.pages) {
    if (page.kind === "source" && page.source !== "base") uses.set(page.source, "pdf");
    if (page.kind === "image") uses.set(page.assetId, "image");
  }
  for (const obj of doc.objects) {
    if (obj.type === "image") uses.set(obj.assetId, "image");
    if (obj.type === "stamp" && obj.stamp.kind === "image") uses.set(obj.stamp.assetId, "image");
  }
  const watermark = doc.document.watermark;
  if (watermark?.kind === "image" && watermark.assetId) uses.set(watermark.assetId, "image");
  for (const item of doc.document.attachments.add) {
    if (!uses.has(item.assetId)) uses.set(item.assetId, "attachment");
  }
  const signature = doc.export.digitalSignature;
  if (signature) uses.set(signature.certAssetId, "cert");
  return uses;
}

export type AssetCheck =
  | { ok: true; assets: Record<string, SessionAsset> }
  | { ok: false; assetId: string; use: AssetUse };

/** The session assets an edit document needs, or the first one it lacks. */
export function resolveAssets(doc: EditDocument, available: SessionAsset[]): AssetCheck {
  const byId = new Map(available.map((a) => [a.assetId, a]));
  const assets: Record<string, SessionAsset> = {};
  for (const [assetId, use] of referencedAssets(doc)) {
    const asset = byId.get(assetId);
    if (!asset || !ACCEPTS[use].includes(asset.kind)) return { ok: false, assetId, use };
    assets[assetId] = asset;
  }
  return { ok: true, assets };
}

export interface EditLimits {
  maxPages: number;
  maxObjects: number;
}

/** A 413 body when the document is over a configured limit (0 means unlimited). */
export function limitViolation(
  doc: EditDocument,
  limits: EditLimits,
): { error: string; code: string } | null {
  if (limits.maxPages > 0 && doc.pages.length > limits.maxPages) {
    return {
      error: `The edited document has ${doc.pages.length} pages; this server allows ${limits.maxPages}.`,
      code: "TOO_MANY_PAGES",
    };
  }
  if (limits.maxObjects > 0 && doc.objects.length > limits.maxObjects) {
    return {
      error: `The edit has ${doc.objects.length} objects; this server allows ${limits.maxObjects}.`,
      code: "TOO_MANY_OBJECTS",
    };
  }
  return null;
}

/**
 * The signature field in output terms: a new field's pageId becomes its index
 * in the saved file, which is the position of that page in `doc.pages`.
 */
export function signFieldFor(
  doc: EditDocument,
  field: NonNullable<ExportOptions["digitalSignature"]>["field"],
): PdfEditorSignField {
  if (field.kind !== "new") return field;
  const pageIndex = doc.pages.findIndex((p) => p.id === field.pageId);
  if (pageIndex < 0) throw new Error(`signature page ${field.pageId} is not in the document`);
  return { kind: "new", pageIndex, rect: field.rect };
}

export function encryptPermissions(
  encrypt: NonNullable<ExportOptions["encrypt"]>,
): QpdfPermissions {
  return {
    print: encrypt.allowPrint,
    copy: encrypt.allowCopy,
    modify: encrypt.allowModify,
    annotate: encrypt.allowAnnotate,
    fillForms: encrypt.allowFillForms,
  };
}

/** The passwords an edit document carries, kept apart from the document. */
export interface EditSecrets {
  userPassword?: string;
  ownerPassword?: string;
  certPassword?: string;
}

/**
 * The save stores its edit document redacted (object storage, jobs row) and
 * hands the worker only these strings through the queue payload.
 */
export function editSecrets(doc: EditDocument): EditSecrets {
  const { encrypt, digitalSignature } = doc.export;
  return {
    ...(encrypt && { userPassword: encrypt.userPassword, ownerPassword: encrypt.ownerPassword }),
    ...(digitalSignature && { certPassword: digitalSignature.certPassword }),
  };
}

export function restoreEditSecrets(doc: EditDocument, secrets: EditSecrets): EditDocument {
  const { encrypt, digitalSignature } = doc.export;
  return {
    ...doc,
    export: {
      ...doc.export,
      encrypt: encrypt
        ? {
            ...encrypt,
            userPassword: secrets.userPassword ?? "",
            ownerPassword: secrets.ownerPassword ?? "",
          }
        : null,
      digitalSignature: digitalSignature
        ? { ...digitalSignature, certPassword: secrets.certPassword ?? "" }
        : null,
    },
  };
}
