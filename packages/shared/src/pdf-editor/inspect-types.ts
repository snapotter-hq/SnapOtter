import { z } from "zod";

export type Matrix = [number, number, number, number, number, number];
export interface URect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface InspectSpan {
  /** `${pageIndex}:${block}:${line}:${span}`; stable for one source PDF. */
  id: string;
  text: string;
  bbox: URect;
  origin: { x: number; y: number };
  dir: [number, number];
  font: {
    name: string;
    xref: number | null;
    flags: number;
    size: number;
    color: string;
    embedded: boolean;
    ascender: number;
    descender: number;
  };
  /** Render mode 3 (OCR layer or hidden text). */
  invisible: boolean;
  lineId: string;
}

export type WidgetType =
  | "text"
  | "checkbox"
  | "radio"
  | "combo"
  | "list"
  | "signature"
  | "button"
  | "unknown";
/** One choice of a combo or list box: `value` is the export value (what /V holds), `label` the text shown. */
export interface InspectOption {
  value: string;
  label: string;
}

export interface InspectWidget {
  xref: number;
  name: string;
  fieldType: WidgetType;
  rect: URect;
  value: string | boolean | string[];
  options: InspectOption[];
  onState: string | null;
  required: boolean;
  readOnly: boolean;
  multiline: boolean;
  comb: boolean;
  password: boolean;
  maxLength: number;
  fontSize: number;
  textColor: string;
  tooltip: string;
  /** List box that allows several picks (Ff bit 22). Absent from older inspect results. */
  multiSelect?: boolean;
  /** Combo box that also takes typed text (Ff bit 19). Absent from older inspect results. */
  editable?: boolean;
  /** /Q: how the value is aligned in the field. */
  alignment?: "left" | "center" | "right";
  /** Base-14 family named by /DA; anything else reads as "helv". */
  fontFamily?: "helv" | "tiro" | "cour";
  /** /MK /R: how far the field's content is turned counterclockwise on the unrotated page. */
  rotation?: 0 | 90 | 180 | 270;
}

export interface InspectAnnot {
  xref: number;
  /** PyMuPDF annot type name, e.g. "Highlight", "Ink", "Square", "FreeText", "Stamp". */
  type: string;
  rect: URect;
  color: string | null;
  fill: string | null;
  opacity: number;
  width: number;
  dash: number[] | null;
  contents: string;
  author: string;
  created: string;
  modified: string;
  quads?: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ][];
  points?: { x: number; y: number }[];
  inkList?: { x: number; y: number }[][];
  lineEnds?: [string, string];
  icon?: string;
  clouds?: number;
  /** /RD rectangle differences [left, top, right, bottom]: how far the shape sits inside `rect`. */
  rd: [number, number, number, number] | null;
  irtXref: number | null;
  state: string | null;
  /** PNG data URL of the appearance, for types the editor does not draw as vectors. */
  appearance: string | null;
}

export interface InspectLink {
  xref: number;
  rect: URect;
  kind: "uri" | "goto" | "other";
  uri?: string;
  page?: number;
}

export interface InspectPage {
  index: number;
  /** Original /Rotate of the page. */
  rotation: 0 | 90 | 180 | 270;
  /** page.rect at rotation 0 (U-space bounds). */
  rect: URect;
  /**
   * mediabox and cropbox share PyMuPDF's set_cropbox frame: x as in PDF user
   * space, y measured down from the MediaBox top (so mediabox.y0 is 0). This is
   * not the crop-relative U-space that `rect` and every other coordinate use.
   */
  mediabox: URect;
  cropbox: URect;
  /** page.transformation_matrix at rotation 0: PDF user space -> U-space. */
  transform: Matrix;
  label: string;
  spans: InspectSpan[];
  widgets: InspectWidget[];
  annots: InspectAnnot[];
  links: InspectLink[];
}

export interface OutlineItem {
  title: string;
  page: number;
  y: number | null;
  children: OutlineItem[];
}

export interface InspectDocument {
  pageCount: number;
  metadata: {
    title: string;
    author: string;
    subject: string;
    keywords: string;
    creator: string;
    producer: string;
  };
  outline: OutlineItem[];
  attachments: { name: string; filename: string; size: number; description: string }[];
  layers: { xref: number; name: string; on: boolean }[];
  pageLabels: { startPage: number; style: string; prefix: string; firstNumber: number }[];
  /** Every AcroForm field once (all pages), so names can be validated without inspecting each page. */
  fieldNames: { name: string; fieldType: WidgetType }[];
  flags: {
    tagged: boolean;
    xfa: boolean;
    hasSignatures: boolean;
    hasForms: boolean;
    encrypted: boolean;
    scanned: boolean;
  };
}

export interface InspectResult {
  document: InspectDocument | null;
  pages: InspectPage[];
}

export interface ApplyWarning {
  code:
    | "FONT_FALLBACK"
    | "SPAN_NOT_FOUND"
    | "TEXT_EDIT_REDACTED"
    | "TEXT_OVERFLOW"
    | "REDACT_NO_MATCH"
    | "REDACT_REMOVED_ANNOT"
    | "REDACT_SCRUBBED_DOCUMENT"
    | "SIGNATURE_INVALIDATED"
    | "FIELD_NOT_FOUND"
    | "ANNOT_NOT_FOUND"
    | "XFA_PRESENT"
    | "TAGS_STALE"
    | "ROTATION_SNAPPED"
    | "FIELD_NAME_CONFLICT";
  objectId: string | null;
  message: string;
}

export const inspectResultSchema = z.object({
  document: z
    .object({ pageCount: z.number().int().min(1) })
    .passthrough()
    .nullable(),
  pages: z.array(
    z
      .object({
        index: z.number().int(),
        transform: z.array(z.number()).length(6),
        spans: z.array(z.object({ id: z.string(), text: z.string() }).passthrough()),
      })
      .passthrough(),
  ),
});
