import type {
  EditDocument,
  EditObject,
  ExportOptions,
  InspectDocument,
  PageRef,
  Point,
  Rect,
} from "@snapotter/shared";
import { type FieldView, knownFields } from "./forms";
import type { InspectPages } from "./inspect-pages";

/*
 * Signing, both kinds. A visual signature is a picture placed on the page
 * (an image object with the signature or initials role). A digital signature
 * is applied by the server at save time from a certificate; its settings,
 * password included, travel only in the one save request and never enter the
 * edit document, its history or a draft.
 */

export type SignatureRole = "signature" | "initials";
export type DigitalSignature = NonNullable<ExportOptions["digitalSignature"]>;
export type SignatureFieldChoice = DigitalSignature["field"];

/** The largest box a signature or initials take when placed with a click, in points. */
export const SIGNATURE_MAX_SIZE: Readonly<
  Record<SignatureRole, { width: number; height: number }>
> = {
  signature: { width: 200, height: 100 },
  initials: { width: 100, height: 60 },
};

/** A new signature field drawn with a click instead of a drag, in points. */
export const DEFAULT_SIGNATURE_FIELD_SIZE = { width: 180, height: 50 } as const;

/** Certificates the server accepts: PKCS#12 files of at most 100 KB. */
export const CERT_MAX_BYTES = 100 * 1024;
export const CERT_ACCEPT = ".p12,.pfx,application/x-pkcs12";

export type CertFileProblem = "type" | "size" | null;

export function certFileProblem(file: Pick<File, "name" | "size">): CertFileProblem {
  if (!/\.(p12|pfx)$/i.test(file.name)) return "type";
  if (file.size > CERT_MAX_BYTES) return "size";
  return null;
}

function contains(rect: Rect, point: Point): boolean {
  return point.x >= rect.x0 && point.x <= rect.x1 && point.y >= rect.y0 && point.y <= rect.y1;
}

/**
 * The unsigned signature field under `point` on a page, if any: a click there
 * places the signature inside the field instead of around the click.
 */
export function signatureFieldAt(
  views: readonly FieldView[],
  point: Point,
  signedNames: ReadonlySet<string>,
): FieldView | null {
  for (const view of views) {
    if (view.fieldType !== "signature" || signedNames.has(view.name)) continue;
    if (contains(view.rect, point)) return view;
  }
  return null;
}

/** The box a new field gets from a click (centred on it) or a drag (as drawn), on the page. */
export function signatureFieldRect(start: Point, end: Point, sized: boolean, page: Rect): Rect {
  const raw = sized
    ? {
        x0: Math.min(start.x, end.x),
        y0: Math.min(start.y, end.y),
        x1: Math.max(start.x, end.x),
        y1: Math.max(start.y, end.y),
      }
    : {
        x0: start.x - DEFAULT_SIGNATURE_FIELD_SIZE.width / 2,
        y0: start.y - DEFAULT_SIGNATURE_FIELD_SIZE.height / 2,
        x1: start.x + DEFAULT_SIGNATURE_FIELD_SIZE.width / 2,
        y1: start.y + DEFAULT_SIGNATURE_FIELD_SIZE.height / 2,
      };
  const width = Math.min(raw.x1 - raw.x0, page.x1 - page.x0);
  const height = Math.min(raw.y1 - raw.y0, page.y1 - page.y0);
  const x0 = Math.min(Math.max(raw.x0, page.x0), page.x1 - width);
  const y0 = Math.min(Math.max(raw.y0, page.y0), page.y1 - height);
  return { x0, y0, x1: x0 + width, y1: y0 + height };
}

/**
 * Signature fields a certificate can sign: every signature field of the file
 * or made in this session, minus the ones already signed and those queued
 * for deletion, in document order.
 */
export function unsignedSignatureFields(
  inspectDocument: Pick<InspectDocument, "fieldNames"> | null,
  pages: readonly PageRef[],
  inspectPages: InspectPages,
  objects: readonly EditObject[],
  deleteFields: readonly string[],
  signedNames: ReadonlySet<string>,
): string[] {
  const deleted = new Set(deleteFields);
  const names: string[] = [];
  for (const [name, kind] of knownFields(inspectDocument, pages, inspectPages, objects)) {
    if (kind === "signature" && !signedNames.has(name) && !deleted.has(name)) names.push(name);
  }
  return names;
}

/** The document one signing save sends: the store's document is never changed. */
export function withDigitalSignature(doc: EditDocument, signature: DigitalSignature): EditDocument {
  return { ...doc, export: { ...doc.export, digitalSignature: signature } };
}
