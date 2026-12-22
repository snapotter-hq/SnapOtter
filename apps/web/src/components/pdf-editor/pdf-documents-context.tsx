import type { PDFDocumentProxy } from "pdfjs-dist";
import { createContext, useContext } from "react";

/** What the viewport needs from a page before pdf.js renders it. */
export interface SourcePageInfo {
  /** Crop box in PDF user space, as pdf.js `page.view`. */
  view: [number, number, number, number];
  /** The page's own /Rotate. */
  rotate: number;
}

export interface LoadedPdf {
  proxy: PDFDocumentProxy;
  pages: SourcePageInfo[];
}

/**
 * pdf.js documents keyed by PageRef source: "base" is the session PDF, any
 * other key an inserted PDF's asset id. Held outside the zustand store
 * because proxies are live worker handles, not document state.
 */
export type PdfDocuments = ReadonlyMap<string, LoadedPdf>;

const PdfDocumentsContext = createContext<PdfDocuments>(new Map());

export const PdfDocumentsProvider = PdfDocumentsContext.Provider;

export function usePdfDocuments(): PdfDocuments {
  return useContext(PdfDocumentsContext);
}

/** Load an inserted PDF's bytes into pdf.js under its asset id (once; later calls reuse it). */
export type LoadInsertedPdf = (assetId: string, bytes: Blob) => Promise<LoadedPdf>;

const LoadInsertedPdfContext = createContext<LoadInsertedPdf | null>(null);

export const LoadInsertedPdfProvider = LoadInsertedPdfContext.Provider;

export function useLoadInsertedPdf(): LoadInsertedPdf {
  const load = useContext(LoadInsertedPdfContext);
  if (!load) throw new Error("useLoadInsertedPdf outside LoadInsertedPdfProvider");
  return load;
}

/** Read every page's crop box and rotation up front so placeholders have their real size. */
export async function readPageInfo(proxy: PDFDocumentProxy): Promise<SourcePageInfo[]> {
  const out: SourcePageInfo[] = [];
  const CHUNK = 50;
  for (let start = 1; start <= proxy.numPages; start += CHUNK) {
    const end = Math.min(proxy.numPages, start + CHUNK - 1);
    const batch: Promise<SourcePageInfo>[] = [];
    for (let n = start; n <= end; n++) {
      batch.push(
        proxy.getPage(n).then((page) => ({
          view: [page.view[0], page.view[1], page.view[2], page.view[3]],
          rotate: page.rotate,
        })),
      );
    }
    out.push(...(await Promise.all(batch)));
  }
  return out;
}
