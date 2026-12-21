import type { EditDocument } from "@snapotter/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { assetEntries } from "@/lib/pdf-editor/assets";
import {
  buildDraftRecord,
  DRAFT_DEBOUNCE_MS,
  type DraftRecord,
  deleteDraft,
  draftKey,
  loadDraft,
  saveDraft,
} from "@/lib/pdf-editor/draft";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

interface DraftAutosaveOptions {
  /** The file behind the open document; null while nothing is open. */
  file: File | null;
  /** The draft this document was restored from, which needs no banner. */
  restoredKey: string | null;
}

/**
 * Keeps the open document's draft in IndexedDB: written 1.5 s after the last
 * change once there is unsaved work, then kept in step (a saved document's
 * draft stays until the document is closed cleanly). Finds an older draft of
 * the same file on open and offers it.
 */
export function useDraftAutosave({ file, restoredKey }: DraftAutosaveOptions) {
  const [key, setKey] = useState<string | null>(null);
  const [found, setFound] = useState<DraftRecord | null>(null);
  const keyRef = useRef<string | null>(null);
  const existsRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  // The last open state seen, so a write on unmount still has it after the
  // store was reset.
  const latestRef = useRef<{ filename: string; fileId: string | null; doc: EditDocument } | null>(
    null,
  );

  useEffect(() => {
    setKey(null);
    setFound(null);
    keyRef.current = null;
    existsRef.current = false;
    if (!file) return;
    let cancelled = false;
    void (async () => {
      const next = await draftKey(file).catch(() => null);
      if (cancelled || !next) return;
      keyRef.current = next;
      setKey(next);
      if (next === restoredKey) {
        existsRef.current = true;
        return;
      }
      const stored = await loadDraft(next);
      if (cancelled || !stored) return;
      existsRef.current = true;
      // Edits made before the lookup finished already replace the old draft.
      if (!usePdfEditorStore.getState().dirty) setFound(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, [file, restoredKey]);

  useEffect(() => {
    const cancelTimer = () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    const write = () => {
      cancelTimer();
      const draftFor = keyRef.current;
      const latest = latestRef.current;
      if (!draftFor || !file || !latest) return;
      existsRef.current = true;
      void saveDraft(
        buildDraftRecord({
          key: draftFor,
          file,
          filename: latest.filename,
          fileId: latest.fileId,
          doc: latest.doc,
          assets: assetEntries(),
          savedAt: Date.now(),
        }),
      );
    };
    latestRef.current = null;
    const unsubscribe = usePdfEditorStore.subscribe((state, previous) => {
      if (state.doc === previous.doc || !state.session || !file) return;
      if (!state.dirty && !existsRef.current) return;
      latestRef.current = {
        filename: state.session.filename,
        fileId: state.session.fileId,
        doc: state.doc,
      };
      // The older draft is about to be replaced by this one.
      setFound(null);
      cancelTimer();
      timerRef.current = window.setTimeout(write, DRAFT_DEBOUNCE_MS);
    });
    // A tab going away gets one last write; IndexedDB usually finishes it.
    const flush = () => {
      if (timerRef.current !== null) write();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      flush();
      unsubscribe();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [file]);

  /** Drop the open document's draft (closed cleanly or changes discarded). */
  const discard = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    existsRef.current = false;
    const current = keyRef.current;
    if (current) void deleteDraft(current);
  }, []);

  /** Throw away the older draft offered on open. */
  const discardFound = useCallback(() => {
    setFound(null);
    if (!usePdfEditorStore.getState().dirty) discard();
  }, [discard]);

  return { key, found, discard, discardFound };
}
