import { ToolInputError } from "@snapotter/shared";
import { unzipSync, zipSync } from "fflate";

/**
 * Office protection lives in the package XML, not in an encryption layer:
 * Excel enforces `<sheetProtection>` and `<workbookProtection>` themselves,
 * Word enforces `<w:documentProtection>`, and PowerPoint enforces
 * `<p:modifyVerifier>`. Removing the element is the whole job for files that
 * are protected but not encrypted.
 */
const PROTECTION_RULES: ReadonlyArray<{ path: RegExp; element: string }> = [
  { path: /^xl\/worksheets\/[^/]+\.xml$/i, element: "sheetProtection" },
  { path: /^xl\/workbook\.xml$/i, element: "workbookProtection" },
  { path: /^word\/settings\.xml$/i, element: "documentProtection" },
  { path: /^ppt\/presentation\.xml$/i, element: "modifyVerifier" },
];

/** What the package's main part says the file is. */
export type OfficeKind = "xlsx" | "docx" | "pptx";

const MAIN_PART: Record<OfficeKind, string> = {
  xlsx: "xl/workbook.xml",
  docx: "word/document.xml",
  pptx: "ppt/presentation.xml",
};

/**
 * A zip bomb has to fit through an 8-byte header before it costs anything, so
 * the ceiling is applied to the declared uncompressed sizes before fflate
 * inflates a single entry.
 */
export const MAX_OFFICE_UNCOMPRESSED_BYTES = 512 * 1024 * 1024;

export interface OfficeUnlockResult {
  buffer: Buffer;
  kind: OfficeKind;
  /** Local names of the protection elements that were removed. */
  removed: string[];
  /** Parts whose XML changed. */
  modifiedParts: string[];
}

const NOT_OFFICE_MESSAGE =
  "This file couldn't be opened as an Office document. Upload a .xlsx, .docx, or .pptx file.";

function invalidPackage(cause?: unknown): ToolInputError {
  return new ToolInputError(NOT_OFFICE_MESSAGE, { code: "NOT_OFFICE_PACKAGE", cause });
}

/**
 * Names are never written to disk here, but a package that carries traversal
 * segments is malformed and is refused before anything is inflated.
 */
function isSafeEntryName(name: string): boolean {
  if (!name || name.includes("\\") || name.startsWith("/")) return false;
  if (/^[A-Za-z]:/.test(name)) return false;
  return name.split("/").every((segment) => segment !== ".." && segment !== ".");
}

/**
 * Drop a protection element from one XML part, prefixed or not. A paired
 * element is removed with its contents first so the self-closing pass cannot
 * leave the closing tag behind.
 */
export function removeProtectionElement(xml: string, localName: string): string {
  const name = `(?:[A-Za-z_][\\w.-]*:)?${localName}`;
  // Attribute values may contain ">" when quoted, so the matcher steps over
  // quoted runs instead of stopping at the first one.
  const attrs = `(?:[^>"']|"[^"]*"|'[^']*')*`;
  const paired = new RegExp(`<(${name})\\b${attrs}>[\\s\\S]*?<\\/\\1\\s*>`, "g");
  const selfClosing = new RegExp(`<${name}\\b${attrs}\\/\\s*>`, "g");
  return xml.replace(paired, "").replace(selfClosing, "");
}

function detectKind(files: Record<string, Uint8Array>): OfficeKind | null {
  if (!files["[Content_Types].xml"]) return null;
  for (const kind of Object.keys(MAIN_PART) as OfficeKind[]) {
    if (files[MAIN_PART[kind]]) return kind;
  }
  return null;
}

/**
 * Unzip an OOXML package, strip every protection element, and rezip it. The
 * bytes of untouched parts are recompressed but never rewritten, so content,
 * styles, and relationships keep their original XML.
 */
export function stripOfficeProtection(buffer: Buffer): OfficeUnlockResult {
  let files: Record<string, Uint8Array>;
  let declaredBytes = 0;
  try {
    files = unzipSync(new Uint8Array(buffer), {
      filter(file) {
        if (!isSafeEntryName(file.name)) {
          throw new ToolInputError(
            "This Office package contains an unsafe path and can't be opened.",
            { code: "NOT_OFFICE_PACKAGE" },
          );
        }
        declaredBytes += file.originalSize;
        if (declaredBytes > MAX_OFFICE_UNCOMPRESSED_BYTES) {
          throw new ToolInputError("This Office package expands past the size limit (512 MB).", {
            code: "OFFICE_PACKAGE_TOO_LARGE",
          });
        }
        return true;
      },
    });
  } catch (err) {
    if (err instanceof ToolInputError) throw err;
    throw invalidPackage(err);
  }

  const kind = detectKind(files);
  if (!kind) throw invalidPackage();

  const removed: string[] = [];
  const modifiedParts: string[] = [];
  for (const [path, data] of Object.entries(files)) {
    const rule = PROTECTION_RULES.find((candidate) => candidate.path.test(path));
    if (!rule) continue;
    const xml = new TextDecoder("utf-8").decode(data);
    const stripped = removeProtectionElement(xml, rule.element);
    if (stripped === xml) continue;
    files[path] = new TextEncoder().encode(stripped);
    removed.push(rule.element);
    modifiedParts.push(path);
  }

  let zipped: Uint8Array;
  try {
    zipped = zipSync(files, { level: 6 });
  } catch (err) {
    throw invalidPackage(err);
  }
  return { buffer: Buffer.from(zipped), kind, removed, modifiedParts };
}

/** The OLE2 compound-file header: an encrypted OOXML package starts with it. */
export function isEncryptedOfficeContainer(buffer: Buffer): boolean {
  return (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))
  );
}
