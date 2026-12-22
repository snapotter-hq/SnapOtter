import type { EditDocument } from "@snapotter/shared";
import { type AssetKind, type UploadedAsset, uploadAsset } from "./api";

/**
 * Asset ids in an edit document are the id the server gave on the first
 * upload, and they never change in the document, its history or a draft.
 * When the session is recreated (expired, or a draft restored) the bytes go up
 * again under new server ids; the registry remembers the current one, and the
 * outgoing document is translated at save time. Mutating the document instead
 * would leave undo steps pointing at ids the new session never had.
 */
export interface ClientAsset {
  blob: Blob;
  kind: AssetKind;
  filename: string;
  /** Where the bytes are uploaded now, or null when they must go up again. */
  uploaded: { sessionId: string; serverId: string } | null;
}

const registry = new Map<string, ClientAsset>();

export function registerAsset(
  assetId: string,
  asset: Omit<ClientAsset, "uploaded"> & { uploaded?: ClientAsset["uploaded"] },
): void {
  registry.set(assetId, { ...asset, uploaded: asset.uploaded ?? null });
}

/** The bytes of a base64 data URL, decoded at once (no fetch). */
export function dataUrlBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "application/octet-stream";
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Drop an asset's bytes, e.g. a certificate once the save that used it is over. */
export function forgetAsset(assetId: string): void {
  registry.delete(assetId);
}

export function getAsset(assetId: string): ClientAsset | undefined {
  return registry.get(assetId);
}

export function getAssetBlob(assetId: string): Blob | undefined {
  return registry.get(assetId)?.blob;
}

const objectUrls = new Map<Blob, string>();

/** A blob: URL for an asset's bytes, made once per blob and kept until clearAssets. */
export function assetObjectUrl(assetId: string): string | null {
  const blob = registry.get(assetId)?.blob;
  if (!blob || typeof URL.createObjectURL !== "function") return null;
  let url = objectUrls.get(blob);
  if (!url) {
    url = URL.createObjectURL(blob);
    objectUrls.set(blob, url);
  }
  return url;
}

export function clearAssets(): void {
  registry.clear();
  for (const url of objectUrls.values()) URL.revokeObjectURL(url);
  objectUrls.clear();
}

export function assetEntries(): Array<[string, ClientAsset]> {
  return [...registry];
}

/** Upload a file to the session and keep its bytes, so it can render offline and go up again. */
export async function uploadEditorAsset(
  sessionId: string,
  file: File | Blob,
  kind: AssetKind,
  signal?: AbortSignal,
): Promise<UploadedAsset> {
  const uploaded = await uploadAsset(sessionId, file, kind, signal);
  registerAsset(uploaded.assetId, {
    blob: file,
    kind,
    filename: file instanceof File ? file.name : "asset",
    uploaded: { sessionId, serverId: uploaded.assetId },
  });
  return uploaded;
}

/**
 * Upload every asset the document uses that is not on this session yet, and
 * return the canonical-to-server id map for the ids that differ. An asset
 * missing from the registry is left alone: the server's ASSET_MISSING answer
 * is the honest error for it.
 */
export async function ensureAssetsUploaded(
  sessionId: string,
  doc: EditDocument,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const assetId of referencedAssetIds(doc)) {
    if (!registry.has(assetId)) continue;
    const serverId = await serverAssetId(sessionId, assetId, signal);
    if (serverId !== assetId) map.set(assetId, serverId);
  }
  return map;
}

/**
 * The id `assetId` has on `sessionId`, uploading its bytes first when the
 * session does not have them yet (it was recreated, or a draft restored).
 */
export async function serverAssetId(
  sessionId: string,
  assetId: string,
  signal?: AbortSignal,
): Promise<string> {
  const asset = registry.get(assetId);
  if (!asset) return assetId;
  if (asset.uploaded?.sessionId !== sessionId) {
    const file = new File([asset.blob], asset.filename, { type: asset.blob.type });
    const { assetId: serverId } = await uploadAsset(sessionId, file, asset.kind, signal);
    asset.uploaded = { sessionId, serverId };
  }
  return asset.uploaded?.serverId ?? assetId;
}

/** The server deletes a certificate right after the save that used it. */
export function forgetConsumedCertificates(): void {
  for (const asset of registry.values()) if (asset.kind === "cert") asset.uploaded = null;
}

/**
 * Rewrite every asset id the document references through `fn`, returning a
 * new document (the input is never mutated). The single list of places an
 * edit document names an asset; keep it in step with the server's
 * referencedAssets in apps/api/src/lib/pdf-editor/apply-plan.ts.
 */
export function mapAssetIds(doc: EditDocument, fn: (assetId: string) => string): EditDocument {
  const pages = doc.pages.map((page) => {
    if (page.kind === "source" && page.source !== "base") {
      const source = fn(page.source);
      return source === page.source ? page : { ...page, source };
    }
    if (page.kind === "image") {
      const assetId = fn(page.assetId);
      return assetId === page.assetId ? page : { ...page, assetId };
    }
    return page;
  });
  const objects = doc.objects.map((object) => {
    if (object.type === "image") {
      const assetId = fn(object.assetId);
      return assetId === object.assetId ? object : { ...object, assetId };
    }
    if (object.type === "stamp" && object.stamp.kind === "image") {
      const assetId = fn(object.stamp.assetId);
      return assetId === object.stamp.assetId
        ? object
        : { ...object, stamp: { ...object.stamp, assetId } };
    }
    return object;
  });
  let document = doc.document;
  const watermark = document.watermark;
  if (watermark?.assetId) {
    const assetId = fn(watermark.assetId);
    if (assetId !== watermark.assetId)
      document = { ...document, watermark: { ...watermark, assetId } };
  }
  const add = document.attachments.add;
  if (add.length > 0) {
    const mapped = add.map((item) => {
      const assetId = fn(item.assetId);
      return assetId === item.assetId ? item : { ...item, assetId };
    });
    if (mapped.some((item, i) => item !== add[i])) {
      document = { ...document, attachments: { ...document.attachments, add: mapped } };
    }
  }
  let exportOptions = doc.export;
  const signature = exportOptions.digitalSignature;
  if (signature) {
    const certAssetId = fn(signature.certAssetId);
    if (certAssetId !== signature.certAssetId) {
      exportOptions = { ...exportOptions, digitalSignature: { ...signature, certAssetId } };
    }
  }
  return { ...doc, pages, objects, document, export: exportOptions };
}

export function referencedAssetIds(doc: EditDocument): Set<string> {
  const ids = new Set<string>();
  mapAssetIds(doc, (assetId) => {
    ids.add(assetId);
    return assetId;
  });
  return ids;
}

/** Replace asset ids found in `map`; any other id stays. */
export function remapAssetIds(doc: EditDocument, map: ReadonlyMap<string, string>): EditDocument {
  if (map.size === 0) return doc;
  return mapAssetIds(doc, (assetId) => map.get(assetId) ?? assetId);
}
