import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { inspectPages, isAbortError } from "@/lib/pdf-editor/api";
import { InspectLoader } from "@/lib/pdf-editor/inspect-loader";
import { withSessionRecovery } from "@/lib/pdf-editor/session-recovery";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

/**
 * Inspect base pages as they come into the rendered window. Returns the
 * function the viewport calls with the base page indexes it renders.
 */
export function useLazyInspect(sessionId: string | null, basePageCount: number) {
  const { t } = useTranslation();
  const failedMessage = useRef(t.pdfEditor.errors.inspectFailed);
  failedMessage.current = t.pdfEditor.errors.inspectFailed;
  const loaderRef = useRef<InspectLoader | null>(null);
  // The viewport may report its window before the loader exists.
  const wantedRef = useRef<number[]>([]);

  useEffect(() => {
    if (!sessionId || basePageCount === 0) return;
    let warned = false;
    const loader = new InspectLoader({
      pageCount: basePageCount,
      // An expired session is recreated; the new id re-runs this effect.
      fetchRange: (from, to, signal) =>
        withSessionRecovery((id) => inspectPages(id, from, to, signal)).then(
          (result) => result.pages,
        ),
      onPages: (pages) => usePdfEditorStore.getState().mergeInspect({ pages }),
      onError: (err) => {
        if (isAbortError(err) || warned) return;
        warned = true;
        toast.error(failedMessage.current, { id: "pdf-editor-inspect-failed" });
      },
    });
    loader.markKnown(usePdfEditorStore.getState().inspect.pages.keys());
    loaderRef.current = loader;
    loader.request(wantedRef.current);
    return () => {
      loader.dispose();
      if (loaderRef.current === loader) loaderRef.current = null;
    };
  }, [sessionId, basePageCount]);

  return useRef((indexes: number[]) => {
    wantedRef.current = indexes;
    loaderRef.current?.request(indexes);
  }).current;
}
