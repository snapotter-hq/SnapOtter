import { readFile } from "node:fs/promises";
import { runDocsScript, runDocsScriptWithWarnings } from "@snapotter/ai";
import {
  type ApplyWarning,
  type FontFormat,
  type InspectResult,
  isSafeMessageError,
  SafeError,
  type SignPlacement,
  ToolInputError,
} from "@snapotter/shared";

const MUPDF_DAMAGE_KEYWORDS = "(?:xref|syntax error|format error|repair|corrupt|page tree)";

/**
 * MuPDF's printer reports document damage as prefixed lines on the stream the
 * scripts should have redirected to stderr ("error:" / "warning:", or "MuPDF
 * error:" on newer releases): "error: cannot find object in xref (14 0 R)",
 * "MuPDF error: syntax error: invalid key in dict". When such lines reach the
 * JSON channel and nothing on it parses, the input PDF is broken (it passed
 * `qpdf --check` only via recovery, exit 3), not our code (#898, NODE-60).
 * The prefix requirement keeps Python tracebacks that merely mention these
 * words classified as bugs.
 */
const MUPDF_DAMAGE_NOISE = new RegExp(
  `(?:^|\\n)(?:MuPDF error:|error:|warning:).*${MUPDF_DAMAGE_KEYWORDS}`,
  "i",
);

const MUPDF_DAMAGE_ERROR = new RegExp(`(?:^|\\n)code=\\d+:\\s*.*${MUPDF_DAMAGE_KEYWORDS}`, "i");

const DAMAGED_PDF_MESSAGE =
  "This PDF is damaged (the PDF engine reported broken document structure). Run it through the Repair PDF tool, then try again.";

/**
 * Parse the JSON line the docs dispatcher prints on stdout. Every doc_* script
 * is contract-bound to emit a single JSON object, but a crashed interpreter, a
 * library warning, or a partial write can leave non-JSON on stdout. A bare
 * JSON.parse then throws an opaque SyntaxError that discards the real output;
 * wrap it so the failure carries a safe, authored message and the raw stdout
 * (in the cause) survives for triage instead of a context-free SyntaxError.
 */
function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDocsJson<T>(script: string, stdout: string): T {
  const trimmed = stdout.trim();
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (isJsonObject(parsed)) return parsed as T;
  } catch {
    // fall through to line-by-line salvage
  }
  // MuPDF's C-level printer writes "error: ..." lines to the same stdout the
  // JSON contract uses (pdf2docx and the PyMuPDF scripts both drive MuPDF),
  // ahead of the script's single JSON line. Walk the lines from the end and
  // take the last one that parses, so library noise cannot turn a completed
  // conversion into a failure (Sentry NODE-5M).
  const lines = trimmed.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith("{")) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isJsonObject(parsed)) return parsed as T;
    } catch {
      // fall through to the earlier lines
    }
  }
  if (MUPDF_DAMAGE_NOISE.test(trimmed)) {
    // Expected-class errors never reach Sentry or the worker's error log, so
    // keep the raw output on the cause: it is the only artifact left to
    // check when the classification itself is in question.
    throw new ToolInputError(DAMAGED_PDF_MESSAGE, {
      cause: new Error(`${script} stdout (first 200 chars): ${trimmed.slice(0, 200)}`),
      code: "PDF_DAMAGED",
    });
  }
  throw new SafeError("Document tool returned non-JSON output", {
    kind: "bug",
    code: script,
    cause: new Error(`${script} stdout (first 200 chars): ${trimmed.slice(0, 200)}`),
  });
}

function formatDocsError(error: unknown, stdout: string): string {
  const trimmed = typeof error === "string" ? error.trim() : "";
  return trimmed || stdout.slice(0, 200);
}

function withDamageClassification(err: unknown): never {
  if (isSafeMessageError(err) && MUPDF_DAMAGE_ERROR.test(err.message)) {
    throw new ToolInputError(DAMAGED_PDF_MESSAGE, { cause: err, code: "PDF_DAMAGED" });
  }
  throw err;
}

export interface DocsScriptOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

function buildDocsRunOpts(
  opts?: DocsScriptOptions,
  defaultTimeoutMs?: number,
): DocsScriptOptions | undefined {
  const timeoutMs = opts?.timeoutMs ?? defaultTimeoutMs;
  const signal = opts?.signal;
  if (timeoutMs === undefined && signal === undefined) return undefined;
  return {
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(signal !== undefined ? { signal } : {}),
  };
}

/** Page count via the docs-profile Python dispatcher (pikepdf). */
export async function pdfPageCountPy(absPath: string, opts?: DocsScriptOptions): Promise<number> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_pagecount",
    { path: absPath },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ pages?: number; error?: string }>("doc_pagecount", stdout);
  if ("error" in parsed || typeof parsed.pages !== "number") {
    throw new Error(`doc_pagecount failed: ${formatDocsError(parsed.error, stdout)}`);
  }
  return parsed.pages;
}

/** Flatten forms/annotations into page content (PyMuPDF bake). */
export async function pdfFlattenPy(
  inPath: string,
  outPath: string,
  opts?: DocsScriptOptions,
): Promise<void> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_flatten",
    { path: inPath, out: outPath },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ ok?: boolean; error?: string }>("doc_flatten", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_flatten failed: ${formatDocsError(parsed.error, stdout)}`);
  }
}

/** The values set for one AcroForm widget. */
export type PdfFormValue = string | boolean | string[];

export interface PdfFormFillResult {
  filled: number;
  /** Requested names the document has no widget for. */
  unmatched: string[];
  /** Requested names that are read-only, so the fill left them alone. */
  readOnly: string[];
}

/**
 * Why a form cannot be filled. XFA is a different format that PyMuPDF reports
 * but cannot set, a PDF with no widgets is not a form, and a page with no text
 * layer and no widgets is a scan: each one reads differently to the person who
 * uploaded it, so the caller can say which.
 */
const FORM_UNSUPPORTED: Record<string, { message: string; code: string }> = {
  xfa: {
    message:
      "This PDF uses an XFA form, so it cannot be filled here. XFA is a different format from the AcroForm fields this tool sets. Open it in an app that supports XFA, or export it to a standard AcroForm PDF first.",
    code: "XFA_FORM_UNSUPPORTED",
  },
  no_form: {
    message: "This PDF has no fillable form fields.",
    code: "NO_FORM_FIELDS",
  },
  scan: {
    message:
      "This PDF looks like a scan, not a fillable form. It has no form fields, so there is nothing to type into. Run it through OCR first, or use a PDF that was created with form fields.",
    code: "NO_FORM_FIELDS",
  },
};

interface DocFormEnvelope {
  ok?: boolean;
  kind?: string;
  error?: string;
  filled?: unknown;
  unmatched?: unknown;
  readOnly?: unknown;
}

function formUnsupported(envelope: DocFormEnvelope, raw: string): never {
  if (envelope.kind === "unavailable" || envelope.error === "PyMuPDF not installed") {
    throw new SafeError("PDF form processing is unavailable because PyMuPDF is not installed", {
      kind: "operational",
      code: "ENGINE_UNAVAILABLE",
      statusCode: 503,
    });
  }
  const known = envelope.kind ? FORM_UNSUPPORTED[envelope.kind] : undefined;
  if (known) {
    throw new ToolInputError(known.message, { code: known.code });
  }
  throw new Error(`doc_form failed: ${formatDocsError(envelope.error, raw)}`);
}

/**
 * Fill AcroForm fields and optionally bake them into the page content. The
 * values are applied to every widget whose name matches, so a radio group is
 * set by the on-state its chosen option names.
 */
export async function pdfFillFormPy(
  inPath: string,
  outPath: string,
  fields: Record<string, PdfFormValue>,
  flatten: boolean,
  opts?: DocsScriptOptions,
): Promise<PdfFormFillResult> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_form",
    { mode: "fill", path: inPath, out: outPath, fields, flatten },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<DocFormEnvelope>("doc_form", stdout);
  if (parsed.ok !== true) formUnsupported(parsed, stdout);
  if (typeof parsed.filled !== "number") {
    throw new Error(`doc_form fill failed: ${stdout.slice(0, 200)}`);
  }
  return {
    filled: parsed.filled,
    unmatched: Array.isArray(parsed.unmatched) ? parsed.unmatched.map(String) : [],
    readOnly: Array.isArray(parsed.readOnly) ? parsed.readOnly.map(String) : [],
  };
}

/**
 * Stamp SnapOtter as Producer/Creator on a GENERATED PDF (PyMuPDF), replacing
 * the conversion engine's self-promotion (LibreOffice, Ghostscript, pdfcpu,
 * WeasyPrint, PDFKit). Encrypted files are copied through untouched.
 */
export async function pdfScrubProducerPy(
  inPath: string,
  outPath: string,
  opts?: DocsScriptOptions,
): Promise<void> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_scrub_meta",
    { path: inPath, out: outPath },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ ok?: boolean; error?: string }>("doc_scrub_meta", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_scrub_meta failed: ${formatDocsError(parsed.error, stdout)}`);
  }
}

/** A region to black or white out, in fractions of the page as displayed. */
export interface PdfRedactArea {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * True redaction with verification pass (PyMuPDF search + apply_redactions).
 * `terms` may be empty when `areas` carries rects; `found` counts term hits.
 */
export async function pdfRedactPy(
  inPath: string,
  outPath: string,
  terms: string[],
  caseSensitive: boolean,
  opts?: DocsScriptOptions & { areas?: PdfRedactArea[]; fill?: "black" | "white" },
): Promise<{ found: number }> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_redact",
    {
      path: inPath,
      out: outPath,
      terms,
      caseSensitive,
      ...(opts?.areas?.length ? { areas: opts.areas } : {}),
      ...(opts?.fill ? { fill: opts.fill } : {}),
    },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{
    found?: number;
    verified?: boolean;
    error?: string;
    code?: unknown;
  }>("doc_redact", stdout);
  if ("error" in parsed) {
    const detail = formatDocsError(parsed.error, stdout);
    if (typeof parsed.code === "string" && parsed.code) {
      throw new ToolInputError(detail, { code: parsed.code });
    }
    throw new Error(`doc_redact failed: ${detail}`);
  }
  if (typeof parsed.found !== "number") {
    throw new Error(`doc_redact failed: ${stdout.slice(0, 200)}`);
  }
  return { found: parsed.found };
}

/**
 * What doc_text reports. The page counts split the pages with no readable text
 * into ones that came back blank (a scan) and ones whose text failed the
 * readability test (fonts with no usable ToUnicode map), so the caller can say
 * which (#954). partlyUnreadablePages counts pages that did read but also hold
 * text in a font that didn't (#4947). An older sidecar sends no counts, and a
 * #954-era one sends all but the last.
 */
export interface PdfTextResult {
  chars: number;
  hasText: boolean;
  pages?: number;
  emptyPages?: number;
  unreadablePages?: number;
  partlyUnreadablePages?: number;
}

/** Extract plain text from a PDF (PyMuPDF get_text). */
export async function pdfTextPy(
  inPath: string,
  outTxtPath: string,
  opts?: DocsScriptOptions,
): Promise<PdfTextResult> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_text",
    { path: inPath, out: outTxtPath },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{
    chars?: number;
    hasText?: boolean;
    pages?: unknown;
    emptyPages?: unknown;
    unreadablePages?: unknown;
    partlyUnreadablePages?: unknown;
    error?: string;
  }>("doc_text", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_text failed: ${formatDocsError(parsed.error, stdout)}`);
  }
  if (typeof parsed.chars !== "number") {
    throw new Error(`doc_text failed: ${stdout.slice(0, 200)}`);
  }
  // Fall back to a chars>0 heuristic if an older sidecar omits hasText.
  const hasText = parsed.hasText ?? parsed.chars > 0;
  const { pages, emptyPages, unreadablePages, partlyUnreadablePages } = parsed;
  if (
    typeof pages !== "number" ||
    typeof emptyPages !== "number" ||
    typeof unreadablePages !== "number"
  ) {
    return { chars: parsed.chars, hasText };
  }
  return {
    chars: parsed.chars,
    hasText,
    pages,
    emptyPages,
    unreadablePages,
    ...(typeof partlyUnreadablePages === "number" ? { partlyUnreadablePages } : {}),
  };
}

/** One image object lifted out of a PDF, already written to `outDir`. */
export interface PdfExtractedImage {
  page: number;
  name: string;
  width: number;
  height: number;
  size: number;
  ext: string;
}

/** What one extraction run produced and what it deliberately left behind. */
export interface PdfExtractImagesResult {
  pages: number;
  selectedPages: number[];
  images: PdfExtractedImage[];
  skippedSmall: number;
  skippedLarge: number;
  skippedMasks: number;
  duplicates: number;
}

export type PdfImageFormat = "original" | "png" | "jpg";

export interface PdfExtractImagesOptions {
  /** 1-based pages to read, or null for every page. */
  pages: number[] | null;
  /** Skip images narrower or shorter than this, in pixels. 0 keeps every size. */
  minSize: number;
  format: PdfImageFormat;
}

function isExtractedImage(value: unknown): value is PdfExtractedImage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const image = value as Record<string, unknown>;
  return (
    typeof image.page === "number" &&
    typeof image.name === "string" &&
    image.name.length > 0 &&
    typeof image.width === "number" &&
    typeof image.height === "number" &&
    typeof image.size === "number"
  );
}

/**
 * Extract the image objects a PDF embeds, at their native resolution
 * (PyMuPDF `get_page_images` / `extract_image`), writing one file per image
 * into `outDir`. The script reports what it skipped so the caller can say it
 * rather than hand back a shorter list with no explanation.
 */
export async function pdfExtractImagesPy(
  inPath: string,
  outDir: string,
  options: PdfExtractImagesOptions,
  opts?: DocsScriptOptions,
): Promise<PdfExtractImagesResult> {
  const runOpts = buildDocsRunOpts(opts, 300_000);
  const stdout = await runDocsScript(
    "doc_extract_images",
    {
      path: inPath,
      outDir,
      pages: options.pages,
      minSize: options.minSize,
      format: options.format,
    },
    runOpts,
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{
    ok?: boolean;
    error?: unknown;
    code?: unknown;
    pages?: unknown;
    selectedPages?: unknown;
    images?: unknown;
    skippedSmall?: unknown;
    skippedLarge?: unknown;
    skippedMasks?: unknown;
    duplicates?: unknown;
  }>("doc_extract_images", stdout);
  if ("error" in parsed) {
    const detail = formatDocsError(parsed.error, stdout);
    // A build without PyMuPDF is the operator's container, not the caller's
    // file: say which engine is missing instead of a 422 "Processing failed".
    if (detail.includes("PyMuPDF not installed")) {
      throw new SafeError(
        "Image extraction is unavailable on this server because PyMuPDF is not installed.",
        { kind: "operational", code: "ENGINE_UNAVAILABLE", statusCode: 503 },
      );
    }
    // The script's codes describe something the caller can fix (an empty
    // selection, an encrypted file, too many images), so they answer 400
    // instead of becoming a worker fault.
    if (typeof parsed.code === "string" && parsed.code) {
      throw new ToolInputError(detail, { code: parsed.code });
    }
    throw new Error(`doc_extract_images failed: ${detail}`);
  }
  if (!Array.isArray(parsed.images) || !parsed.images.every(isExtractedImage)) {
    throw new Error(`doc_extract_images failed: ${stdout.slice(0, 200)}`);
  }
  const count = (value: unknown) => (typeof value === "number" ? value : 0);
  return {
    pages: count(parsed.pages),
    selectedPages: Array.isArray(parsed.selectedPages) ? parsed.selectedPages.map(Number) : [],
    images: parsed.images,
    skippedSmall: count(parsed.skippedSmall),
    skippedLarge: count(parsed.skippedLarge),
    skippedMasks: count(parsed.skippedMasks),
    duplicates: count(parsed.duplicates),
  };
}

/** PDF to Markdown with inferred headings, lists and tables (PyMuPDF). Long-running: 5 min timeout. */
export async function pdfToMarkdownPy(
  inPath: string,
  outMdPath: string,
  opts?: DocsScriptOptions,
): Promise<{ chars: number }> {
  const stdout = await runDocsScript(
    "doc_markdown",
    { path: inPath, out: outMdPath },
    buildDocsRunOpts(opts, 300_000),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ chars?: number; error?: string }>("doc_markdown", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_markdown failed: ${formatDocsError(parsed.error, stdout)}`);
  }
  if (typeof parsed.chars !== "number") {
    throw new Error(`doc_markdown failed: ${stdout.slice(0, 200)}`);
  }
  return { chars: parsed.chars };
}

/**
 * A table or page block doc_tables found, in reading order. Rows are ragged
 * only in the sense that a cell can be blank (an empty string), never short.
 */
export interface PdfSheetRows {
  /** 1-based page number the rows came from. */
  page: number;
  rows: string[][];
}

/** What doc_tables reports for the selected pages. */
export interface PdfTablesResult {
  pages: number;
  sheets: number;
  tables: number;
  textPages: number;
  scannedPages: number;
  chars: number;
}

/**
 * Extract each detected table's rows, or each page's text lines, for the
 * selected 1-based pages (PyMuPDF find_tables). Table detection keys off ruling
 * lines, so a table drawn with whitespace alone may come back merged or split.
 * Long-running: 5 min timeout.
 */
export async function pdfTablesPy(
  inPath: string,
  outJsonPath: string,
  mode: "tables" | "text",
  pages: number[],
  opts?: DocsScriptOptions,
): Promise<{ sheets: PdfSheetRows[]; stats: PdfTablesResult }> {
  const stdout = await runDocsScript(
    "doc_tables",
    { path: inPath, out: outJsonPath, mode, pages },
    buildDocsRunOpts(opts, 300_000),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<PdfTablesResult & { error?: string }>("doc_tables", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_tables failed: ${formatDocsError(parsed.error, stdout)}`);
  }
  if (typeof parsed.sheets !== "number" || typeof parsed.pages !== "number") {
    throw new Error(`doc_tables failed: ${stdout.slice(0, 200)}`);
  }
  const payload = JSON.parse(await readFile(outJsonPath, "utf8")) as { sheets?: unknown };
  if (!Array.isArray(payload.sheets)) {
    throw new Error(`doc_tables wrote no sheets array to ${outJsonPath}`);
  }
  return { sheets: payload.sheets as PdfSheetRows[], stats: parsed };
}

/** PDF to DOCX conversion (pdf2docx). Long-running: 5 min timeout. */
export async function pdfToWordPy(
  inPath: string,
  outPath: string,
  opts?: DocsScriptOptions,
): Promise<void> {
  const stdout = await runDocsScript(
    "doc_to_word",
    { path: inPath, out: outPath },
    buildDocsRunOpts(opts, 300_000),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ ok?: boolean; error?: string }>("doc_to_word", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_to_word failed: ${formatDocsError(parsed.error, stdout)}`);
  }
}

/** Read PDF document metadata (pikepdf docinfo). */
export async function pdfMetadataGetPy(
  inPath: string,
  opts?: DocsScriptOptions,
): Promise<Record<string, string>> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_metadata",
    { path: inPath, mode: "get" },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ metadata?: Record<string, string>; error?: string }>(
    "doc_metadata",
    stdout,
  );
  if ("error" in parsed) {
    throw new Error(`doc_metadata get failed: ${formatDocsError(parsed.error, stdout)}`);
  }
  if (!parsed.metadata || typeof parsed.metadata !== "object") {
    throw new Error(`doc_metadata get failed: ${stdout.slice(0, 200)}`);
  }
  return parsed.metadata;
}

/** Write PDF document metadata (pikepdf docinfo). */
export async function pdfMetadataSetPy(
  inPath: string,
  outPath: string,
  metadata: Record<string, string>,
  opts?: DocsScriptOptions,
): Promise<void> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_metadata",
    {
      path: inPath,
      out: outPath,
      mode: "set",
      metadata,
    },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ ok?: boolean; error?: string }>("doc_metadata", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_metadata set failed: ${formatDocsError(parsed.error, stdout)}`);
  }
}

export interface PdfMetadataStripResult {
  /** Info dictionary keys that were present, without the leading slash. */
  removed: string[];
  xmpRemoved: boolean;
  /** PDF/A level the input declared in XMP (e.g. "2B"), null when none. */
  pdfa: string | null;
  /** XMP streams removed from pages, images and other objects besides the catalog. */
  objectXmpRemoved: number;
  /** PieceInfo (Illustrator, Acrobat private data) dictionaries removed. */
  pieceInfoRemoved: number;
  /** Embedded files removed; always 0 unless `removeAttachments` was set. */
  attachmentsRemoved: number;
}

/**
 * Drop the whole Info dictionary, every XMP stream and every PieceInfo
 * dictionary, then write `metadata` onto the clean document (pikepdf).
 * Embedded files are kept unless `removeAttachments` is set.
 */
export async function pdfMetadataStripPy(
  inPath: string,
  outPath: string,
  metadata: Record<string, string>,
  opts?: DocsScriptOptions & { removeAttachments?: boolean },
): Promise<PdfMetadataStripResult> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_metadata",
    {
      path: inPath,
      out: outPath,
      mode: "strip",
      metadata,
      ...(opts?.removeAttachments ? { removeAttachments: true } : {}),
    },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{
    removed?: unknown;
    xmpRemoved?: unknown;
    pdfa?: unknown;
    objectXmpRemoved?: unknown;
    pieceInfoRemoved?: unknown;
    attachmentsRemoved?: unknown;
    error?: string;
  }>("doc_metadata", stdout);
  if ("error" in parsed) {
    throw new Error(`doc_metadata strip failed: ${formatDocsError(parsed.error, stdout)}`);
  }
  if (!Array.isArray(parsed.removed)) {
    throw new Error(`doc_metadata strip failed: ${stdout.slice(0, 200)}`);
  }
  return {
    removed: parsed.removed.map(String),
    xmpRemoved: parsed.xmpRemoved === true,
    pdfa: typeof parsed.pdfa === "string" && parsed.pdfa ? parsed.pdfa : null,
    objectXmpRemoved: typeof parsed.objectXmpRemoved === "number" ? parsed.objectXmpRemoved : 0,
    pieceInfoRemoved: typeof parsed.pieceInfoRemoved === "number" ? parsed.pieceInfoRemoved : 0,
    attachmentsRemoved:
      typeof parsed.attachmentsRemoved === "number" ? parsed.attachmentsRemoved : 0,
  };
}

/**
 * HTML or Markdown to PDF (WeasyPrint, SSRF-hardened). 2 min default timeout.
 * Returns any notices the sidecar forwarded about resources it refused to
 * fetch: the conversion still succeeds, the PDF is just missing them (#1203).
 */
export async function htmlToPdfPy(
  inPath: string,
  outPath: string,
  mode: "html" | "markdown",
  opts?: DocsScriptOptions,
): Promise<{ warnings: string[] }> {
  const result = await runDocsScriptWithWarnings(
    "doc_html_pdf",
    { path: inPath, out: outPath, mode },
    buildDocsRunOpts(opts, 120_000),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{ ok?: boolean; error?: string }>("doc_html_pdf", result.stdout);
  if ("error" in parsed) {
    const detail = formatDocsError(parsed.error, result.stdout);
    if (detail.startsWith("remote resources are disabled")) {
      throw new ToolInputError(detail, { code: "REMOTE_RESOURCES_DISABLED" });
    }
    throw new Error(`doc_html_pdf failed: ${detail}`);
  }
  return { warnings: result.warnings };
}

/** Stamp signature images onto a PDF (PyMuPDF insert_image), flattened. */
export async function pdfSignPy(
  inPath: string,
  outPath: string,
  signatures: string[],
  placements: SignPlacement[],
  opts?: DocsScriptOptions,
): Promise<{ placed: number }> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_sign",
    {
      input: inPath,
      output: outPath,
      signatures,
      placements,
    },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{
    ok?: boolean;
    placed?: number;
    error?: string;
    code?: unknown;
  }>("doc_sign", stdout);
  if ("error" in parsed) {
    const detail = formatDocsError(parsed.error, stdout);
    if (typeof parsed.code === "string" && parsed.code) {
      throw new ToolInputError(detail, { code: parsed.code });
    }
    throw new Error(`doc_sign failed: ${detail}`);
  }
  if (typeof parsed.placed !== "number") {
    throw new Error(`doc_sign failed: ${stdout.slice(0, 200)}`);
  }
  return { placed: parsed.placed };
}

/**
 * Decrypt an encrypted Office package with a known password (msoffcrypto).
 * A package that isn't encrypted is copied through unchanged, so the caller
 * can strip sheet or workbook protection in the same request.
 */
export interface OfficeDecryptResult {
  /** False when the input was already a plain OOXML package. */
  decrypted: boolean;
}

export async function decryptOfficePy(
  inPath: string,
  outPath: string,
  password: string,
  opts?: DocsScriptOptions,
): Promise<OfficeDecryptResult> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_unlock_office",
    { path: inPath, out: outPath, password },
    ...(runOpts ? [runOpts] : []),
  ).catch((err: unknown) => {
    // The missing-module branch prints its envelope and exits 1, so the
    // dispatcher rejects before parseDocsJson can see it. Answer 503 here the
    // same way a resolved envelope would.
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("msoffcrypto-tool not installed")) {
      throw new SafeError(
        "Office decryption is unavailable on this server because msoffcrypto-tool is not installed.",
        { kind: "operational", code: "ENGINE_UNAVAILABLE", statusCode: 503 },
      );
    }
    throw err;
  });
  const parsed = parseDocsJson<{
    ok?: boolean;
    decrypted?: boolean;
    code?: string;
    error?: string;
  }>("doc_unlock_office", stdout);
  if (parsed.ok === true) {
    return { decrypted: parsed.decrypted === true };
  }
  const detail = formatDocsError(parsed.error, stdout);
  if (parsed.code === "INVALID_PASSWORD") {
    throw new ToolInputError("The password for this Office file isn't correct.", {
      code: "INVALID_PASSWORD",
    });
  }
  throw new ToolInputError(`This Office file's encryption isn't supported. ${detail}`.trim(), {
    code: "ENCRYPTION_UNSUPPORTED",
  });
}

/**
 * Convert a font between TTF, OTF, WOFF and WOFF2 (fontTools). A file that is
 * not a font this can read comes back as `inputError`, the user's fault rather
 * than a script failure.
 */
export async function convertFontPy(
  inPath: string,
  outPath: string,
  format: FontFormat,
  opts?: DocsScriptOptions,
): Promise<void> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "font_convert",
    { path: inPath, out: outPath, format },
    ...(runOpts ? [runOpts] : []),
  );
  const parsed = parseDocsJson<{ ok?: boolean; inputError?: string; error?: string }>(
    "font_convert",
    stdout,
  );
  if (typeof parsed.inputError === "string") {
    throw new ToolInputError(parsed.inputError, { code: "FONT_UNSUPPORTED" });
  }
  if ("error" in parsed || parsed.ok !== true) {
    throw new Error(`font_convert failed: ${formatDocsError(parsed.error, stdout)}`);
  }
}

/** One item drawn onto a page by annotate-pdf; x/y/w/h are page fractions. */
export type PdfAnnotateItem = {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
} & (
  | {
      kind: "text";
      text: string;
      fontSize: number;
      font: "helv" | "tiro" | "cour";
      bold: boolean;
      color: string;
    }
  | { kind: "rect"; color: string; fill: string | null; strokeWidth: number }
  | { kind: "line"; color: string; strokeWidth: number; flip: boolean }
);

/** Draw text boxes, rectangles and lines onto a PDF (PyMuPDF), flattened. */
export async function pdfAnnotatePy(
  inPath: string,
  outPath: string,
  items: PdfAnnotateItem[],
  opts?: DocsScriptOptions,
): Promise<{ placed: number }> {
  const runOpts = buildDocsRunOpts(opts);
  const stdout = await runDocsScript(
    "doc_annotate",
    { input: inPath, output: outPath, items },
    ...(runOpts ? [runOpts] : []),
  ).catch(withDamageClassification);
  const parsed = parseDocsJson<{
    ok?: boolean;
    placed?: number;
    error?: string;
    code?: unknown;
  }>("doc_annotate", stdout);
  if ("error" in parsed) {
    const detail = formatDocsError(parsed.error, stdout);
    if (typeof parsed.code === "string" && parsed.code) {
      throw new ToolInputError(detail, { code: parsed.code });
    }
    throw new Error(`doc_annotate failed: ${detail}`);
  }
  if (typeof parsed.placed !== "number") {
    throw new Error(`doc_annotate failed: ${stdout.slice(0, 200)}`);
  }
  return { placed: parsed.placed };
}

const PDF_EDITOR_INSPECT_TIMEOUT_MS = 120_000;
const PDF_EDITOR_LONG_TIMEOUT_MS = 600_000;

/**
 * Run one doc_editor_* script and return its parsed result. The scripts exit 0
 * with `{error, code}` for caller-fixable problems (wrong password, bad cert,
 * missing field), which become a coded ToolInputError; a nonzero exit loses
 * the code in the bridge, so it is kept for crashes. A reply without `ok`
 * is a script failure, never a success.
 */
async function runPdfEditorScript<T extends object>(
  script: string,
  args: Record<string, unknown>,
  runOpts: DocsScriptOptions | undefined,
): Promise<T> {
  const stdout = await runDocsScript(script, args, ...(runOpts ? [runOpts] : [])).catch(
    withDamageClassification,
  );
  const parsed = parseDocsJson<T & { ok?: boolean; error?: string; code?: unknown }>(
    script,
    stdout,
  );
  if ("error" in parsed) {
    const detail = formatDocsError(parsed.error, stdout);
    if (typeof parsed.code === "string" && parsed.code) {
      throw new ToolInputError(detail, { code: parsed.code });
    }
    throw new Error(`${script} failed: ${detail}`);
  }
  if (parsed.ok !== true) {
    throw new Error(`${script} failed: ${stdout.slice(0, 200)}`);
  }
  return parsed;
}

/** Read spans, widgets, annotations and document facts for the PDF editor. */
export async function pdfEditorInspectPy(
  args: {
    input: string;
    password?: string | null;
    /** Inclusive 0-based [from, to]; an empty array reads no pages. */
    pages?: [number, number] | [] | null;
    includeDocument?: boolean;
  },
  opts?: DocsScriptOptions,
): Promise<InspectResult> {
  const result = await runPdfEditorScript<InspectResult>(
    "doc_editor_inspect",
    { password: null, pages: null, includeDocument: false, ...args },
    buildDocsRunOpts(opts, PDF_EDITOR_INSPECT_TIMEOUT_MS),
  );
  return { document: result.document ?? null, pages: result.pages ?? [] };
}

export interface PdfEditorApplyArgs {
  input: string;
  output: string;
  password?: string | null;
  /** assetId -> local PDF path, for inserted pages. */
  sources?: Record<string, string>;
  /** assetId -> local image path. */
  images?: Record<string, string>;
  /** assetId -> local file path, for attachments. */
  attachments?: Record<string, string>;
  /** "<fontId>:<styleKey>" -> font file path, null when not installed. */
  fonts?: Record<string, string | null>;
  /** Already validated against editDocumentSchema by the caller. */
  ops: unknown;
  author: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
}

export interface PdfEditorApplyResult {
  pages: number;
  warnings: ApplyWarning[];
  replaceSkipped: number;
  readOnlyFilled: string[];
}

/** Apply an edit document to a PDF (PyMuPDF). Export encryption and signing run afterwards. */
export async function pdfEditorApplyPy(
  args: PdfEditorApplyArgs,
  opts?: DocsScriptOptions,
): Promise<PdfEditorApplyResult> {
  const result = await runPdfEditorScript<Partial<PdfEditorApplyResult>>(
    "doc_editor_apply",
    { password: null, sources: {}, images: {}, attachments: {}, fonts: {}, ...args },
    buildDocsRunOpts(opts, PDF_EDITOR_LONG_TIMEOUT_MS),
  );
  if (typeof result.pages !== "number") {
    throw new Error("doc_editor_apply failed: missing page count");
  }
  return {
    pages: result.pages,
    warnings: result.warnings ?? [],
    replaceSkipped: result.replaceSkipped ?? 0,
    readOnlyFilled: result.readOnlyFilled ?? [],
  };
}

export type PdfEditorSignField =
  | { kind: "existing"; name: string }
  | { kind: "new"; pageIndex: number; rect: { x0: number; y0: number; x1: number; y1: number } }
  | { kind: "invisible" };

/** Add a certificate signature (pyHanko) as an incremental update. */
export async function pdfEditorSignPy(
  args: {
    input: string;
    output: string;
    /** Encryption password of the input, or null. */
    password?: string | null;
    cert: string;
    certPassword: string;
    field: PdfEditorSignField;
    pageTransform?: number[] | null;
    reason?: string;
    location?: string;
    contactInfo?: string;
  },
  opts?: DocsScriptOptions,
): Promise<{ field: string }> {
  const result = await runPdfEditorScript<{ field?: string }>(
    "doc_editor_sign",
    { password: null, ...args },
    buildDocsRunOpts(opts, PDF_EDITOR_LONG_TIMEOUT_MS),
  );
  if (typeof result.field !== "string") {
    throw new Error("doc_editor_sign failed: missing field name");
  }
  return { field: result.field };
}

export interface PdfEditorSignatureInfo {
  field: string;
  signer: string | null;
  signedAt: string | null;
  intact: boolean;
  coversWholeDocument: boolean;
  modifiedAfter: boolean;
  modificationLevel: string | null;
  trusted: false;
}

/** List and validate existing signatures. Never touches the network. */
export async function pdfEditorSigsPy(
  args: { input: string; password?: string | null },
  opts?: DocsScriptOptions,
): Promise<{ signatures: PdfEditorSignatureInfo[] }> {
  const result = await runPdfEditorScript<{ signatures?: PdfEditorSignatureInfo[] }>(
    "doc_editor_sigs",
    { password: null, ...args },
    buildDocsRunOpts(opts, PDF_EDITOR_INSPECT_TIMEOUT_MS),
  );
  return { signatures: result.signatures ?? [] };
}

/** Write an invisible OCR text layer onto pages that have no text. */
export async function pdfEditorOcrPy(
  args: {
    input: string;
    output: string;
    password?: string | null;
    language?: string;
    dpi?: number;
    /** Inclusive 0-based [from, to]; null means every page. */
    pages?: [number, number] | null;
  },
  opts?: DocsScriptOptions,
): Promise<{ pagesProcessed: number; wordCount: number }> {
  const result = await runPdfEditorScript<{ pagesProcessed?: number; wordCount?: number }>(
    "doc_editor_ocr",
    { password: null, language: "eng", pages: null, ...args },
    buildDocsRunOpts(opts, PDF_EDITOR_LONG_TIMEOUT_MS),
  );
  if (typeof result.pagesProcessed !== "number") {
    throw new Error("doc_editor_ocr failed: missing page count");
  }
  return { pagesProcessed: result.pagesProcessed, wordCount: result.wordCount ?? 0 };
}
