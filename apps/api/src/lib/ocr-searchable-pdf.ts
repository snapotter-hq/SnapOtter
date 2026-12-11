import { qpdfAssemblePages } from "@snapotter/doc-engine";

/**
 * Stitch the per-page searchable PDFs from Fast PDF OCR into one document, in
 * page-selection order. qpdf copies each page's content stream as-is, so the
 * invisible text layer and the page image survive byte for byte; Ghostscript
 * would re-encode both.
 */
export async function assembleSearchablePdf(
  pages: readonly { page: number; path: string }[],
  outPath: string,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  if (pages.length === 0) {
    throw new Error("Searchable PDF has no OCR pages to assemble");
  }
  const ordered = [...pages].sort((left, right) => left.page - right.page);
  await qpdfAssemblePages(
    ordered.map((page) => page.path),
    ordered.map((_page, doc) => ({ doc, page: 1 })),
    outPath,
    { signal: options.signal },
  );
}
