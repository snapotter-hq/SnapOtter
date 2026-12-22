import type { DocumentOps, InspectDocument } from "@snapotter/shared";

export type AttachmentOps = DocumentOps["attachments"];
type OriginalAttachment = InspectDocument["attachments"][number];

export const MAX_ADDED_ATTACHMENTS = 100;

export interface AttachmentRow {
  name: string;
  filename: string;
  size: number;
  description: string;
  /** Present in the opened PDF (downloadable through pdf.js) or added in this session. */
  origin: "original" | "added";
  assetId?: string;
}

/**
 * What the saved file will carry: the original attachments minus the removed
 * ones, with this session's additions on top (a same-name addition replaces
 * the original, as it does on the server).
 */
export function attachmentRows(
  original: OriginalAttachment[],
  ops: AttachmentOps,
  sizeOfAsset: (assetId: string) => number,
): AttachmentRow[] {
  const added = new Set(ops.add.map((item) => item.name));
  const removed = new Set(ops.remove);
  const kept: AttachmentRow[] = original
    .filter((file) => !removed.has(file.name) && !added.has(file.name))
    .map((file) => ({
      name: file.name,
      filename: file.filename || file.name,
      size: file.size,
      description: file.description,
      origin: "original",
    }));
  const additions: AttachmentRow[] = ops.add.map((item) => ({
    name: item.name,
    filename: item.name,
    size: sizeOfAsset(item.assetId),
    description: item.description,
    origin: "added",
    assetId: item.assetId,
  }));
  return [...kept, ...additions];
}

export function addAttachment(
  ops: AttachmentOps,
  item: AttachmentOps["add"][number],
): AttachmentOps | null {
  const others = ops.add.filter((existing) => existing.name !== item.name);
  if (others.length >= MAX_ADDED_ATTACHMENTS) return null;
  return { ...ops, add: [...others, item] };
}

export function removeAttachment(
  ops: AttachmentOps,
  row: Pick<AttachmentRow, "name">,
  original: OriginalAttachment[],
): AttachmentOps {
  const inOriginal = original.some((file) => file.name === row.name);
  return {
    add: ops.add.filter((item) => item.name !== row.name),
    remove: inOriginal && !ops.remove.includes(row.name) ? [...ops.remove, row.name] : ops.remove,
  };
}

/** A name not used by any current row, so adding "a.txt" twice does not silently replace it. */
export function uniqueAttachmentName(name: string, taken: ReadonlySet<string>): string {
  const clean = name.slice(0, 255);
  if (!taken.has(clean)) return clean;
  const dot = clean.lastIndexOf(".");
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : "";
  for (let n = 2; n < 1000; n++) {
    const candidate = `${stem.slice(0, 250 - ext.length)} (${n})${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
  return clean;
}
