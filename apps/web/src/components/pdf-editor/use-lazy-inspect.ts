import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { inspectAssetPages, inspectPages, isAbortError } from "@/lib/pdf-editor/api";
import { serverAssetId } from "@/lib/pdf-editor/assets";
import { InspectLoader } from "@/lib/pdf-editor/inspect-loader";
import { withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { PdfDocuments } from "./pdf-documents-context";

/** A source page: `source` is "base" or an inserted PDF's asset id. */
export interface SourcePageKey {
  source: string;
  index: number;
}

/** Inspect pages `from..to` of a source PDF on the current session. */
export function fetchSourcePages(source: string, from: number, to: number, signal?: AbortSignal) {
  return withSessionRecovery(async (id) =>
    source === "base"
      ? inspectPages(id, from, to, signal)
      : inspectAssetPages(id, await serverAssetId(id, source, signal), from, to, signal),
  );
}

function knownIndexes(source: string): number[] {
  const prefix = `${source}:`;
  const out: number[] = [];
  for (const key of usePdfEditorStore.getState().inspect.pages.keys()) {
    if (key.startsWith(prefix)) out.push(Number(key.slice(prefix.length)));
  }
  return out;
}

/**
 * Inspect source pages, the base PDF's and inserted PDFs', as they come into
 * the rendered window: one loader per source PDF. Returns the function the
 * viewport calls with the source pages it renders.
 */
export function useLazyInspect(sessionId: string | null, documents: PdfDocuments) {
  const { t } = useTranslation();
  const failedMessage = useRef(t.pdfEditor.errors.inspectFailed);
  failedMessage.current = t.pdfEditor.errors.inspectFailed;
  const loadersRef = useRef(new Map<string, InspectLoader>());
  // The viewport may report its window before a loader exists.
  const wantedRef = useRef<SourcePageKey[]>([]);

  useEffect(() => {
    if (!sessionId) return;
    let warned = false;
    const loaders = new Map<string, InspectLoader>();
    for (const [source, loaded] of documents) {
      if (loaded.pages.length === 0) continue;
      const loader = new InspectLoader({
        pageCount: loaded.pages.length,
        // An expired session is recreated; the new id re-runs this effect.
        fetchRange: (from, to, signal) =>
          fetchSourcePages(source, from, to, signal).then((result) => result.pages),
        onPages: (pages) => usePdfEditorStore.getState().mergeInspect({ pages, source }),
        onError: (err) => {
          if (isAbortError(err) || warned) return;
          warned = true;
          toast.error(failedMessage.current, { id: "pdf-editor-inspect-failed" });
        },
      });
      loader.markKnown(knownIndexes(source));
      loaders.set(source, loader);
    }
    loadersRef.current = loaders;
    request(loaders, wantedRef.current);
    return () => {
      for (const loader of loaders.values()) loader.dispose();
      if (loadersRef.current === loaders) loadersRef.current = new Map();
    };
  }, [sessionId, documents]);

  return useRef((pages: SourcePageKey[]) => {
    wantedRef.current = pages;
    request(loadersRef.current, pages);
  }).current;
}

function request(loaders: ReadonlyMap<string, InspectLoader>, pages: readonly SourcePageKey[]) {
  const bySource = new Map<string, number[]>();
  for (const { source, index } of pages) {
    const list = bySource.get(source);
    if (list) list.push(index);
    else bySource.set(source, [index]);
  }
  for (const [source, loader] of loaders) loader.request(bySource.get(source) ?? []);
}
