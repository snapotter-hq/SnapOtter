import type { EditDocument } from "@snapotter/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { assetEntries, type ClientAsset } from "@/lib/pdf-editor/assets";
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
  /** Whose drafts these are (draftOwner of the signed-in user). */
  owner: string;
  /** The draft this document was restored from, which needs no banner. */
  restoredKey: string | null;
}

/** What one draft write needs, captured when the change happened. */
interface PendingDraft {
  filename: string;
  fileId: string | null;
  doc: EditDocument;
  /**
   * The asset registry as it was at the change. Closing the document clears
   * the registry before this hook's unmount flush runs, so the flush must
   * not read it then.
   */
  assets: Array<[string, ClientAsset]>;
}

function pendingFromStore(): PendingDraft | null {
  const state = usePdfEditorStore.getState();
  if (!state.session || !state.dirty) return null;
  return {
    filename: state.session.filename,
    fileId: state.session.fileId,
    doc: state.doc,
    assets: assetEntries(),
  };
}

/**
 * Keeps the open document's draft in IndexedDB: written 1.5 s after the last
 * change once there is unsaved work, then kept in step (a saved document's
 * draft stays until the document is closed cleanly). Finds an older draft of
 * the same file on open and offers it; until the user restores or discards
 * it, new edits are not written over it.
 */
export function useDraftAutosave({ file, owner, restoredKey }: DraftAutosaveOptions) {
  const { t } = useTranslation();
  const noticeText = useRef(t.pdfEditor.draft.tooLarge);
  noticeText.current = t.pdfEditor.draft.tooLarge;
  const [key, setKey] = useState<string | null>(null);
  const [found, setFound] = useState<DraftRecord | null>(null);
  const keyRef = useRef<string | null>(null);
  const foundRef = useRef<DraftRecord | null>(null);
  const existsRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const latestRef = useRef<PendingDraft | null>(null);
  /** No recovery copy for this document (too large, or storage refused). */
  const disabledRef = useRef(false);
  const scheduleRef = useRef<() => void>(() => {});

  const showFound = useCallback((draft: DraftRecord | null) => {
    foundRef.current = draft;
    setFound(draft);
  }, []);

  useEffect(() => {
    setKey(null);
    showFound(null);
    keyRef.current = null;
    existsRef.current = false;
    disabledRef.current = false;
    if (!file) return;
    let cancelled = false;
    void (async () => {
      const next = await draftKey(file, owner).catch(() => null);
      if (cancelled || !next) return;
      keyRef.current = next;
      setKey(next);
      if (next === restoredKey) {
        existsRef.current = true;
        return;
      }
      const stored = await loadDraft(next);
      if (cancelled || !stored) {
        if (cancelled) return;
        // The file can change under unsaved work (OCR rewrites the source):
        // that work becomes this file's draft without waiting for an edit.
        latestRef.current ??= pendingFromStore();
        // Edits made while the lookup ran wait for the key; write them now.
        if (latestRef.current) scheduleRef.current();
        return;
      }
      existsRef.current = true;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
      showFound(stored);
    })();
    return () => {
      cancelled = true;
    };
  }, [file, owner, restoredKey, showFound]);

  useEffect(() => {
    const cancelTimer = () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    const write = () => {
      cancelTimer();
      const draftFor = keyRef.current;
      const latest = latestRef.current;
      if (!draftFor || !file || !latest || disabledRef.current || foundRef.current) return;
      existsRef.current = true;
      const record = buildDraftRecord({
        key: draftFor,
        owner,
        filename: latest.filename,
        fileId: latest.fileId,
        doc: latest.doc,
        assets: latest.assets,
        savedAt: Date.now(),
      });
      void saveDraft(record, file).then((result) => {
        if (result !== "tooLarge" && result !== "failed") return;
        if (disabledRef.current) return;
        disabledRef.current = true;
        toast.info(noticeText.current, { id: "pdf-editor-draft-off" });
      });
    };
    const schedule = () => {
      cancelTimer();
      if (disabledRef.current || foundRef.current || !keyRef.current) return;
      timerRef.current = window.setTimeout(write, DRAFT_DEBOUNCE_MS);
    };
    scheduleRef.current = schedule;
    latestRef.current = null;
    const unsubscribe = usePdfEditorStore.subscribe((state, previous) => {
      if (state.doc === previous.doc || !state.session || !file) return;
      if (!state.dirty && !existsRef.current) return;
      latestRef.current = {
        filename: state.session.filename,
        fileId: state.session.fileId,
        doc: state.doc,
        assets: assetEntries(),
      };
      schedule();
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
  }, [file, owner]);

  /** Drop the open document's draft (closed cleanly or changes discarded). */
  const discard = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    existsRef.current = false;
    latestRef.current = null;
    const current = keyRef.current;
    if (current) void deleteDraft(current);
  }, []);

  /**
   * Throw away the older draft offered on open. Edits made while it was
   * offered become the draft from here on.
   */
  const discardFound = useCallback(() => {
    showFound(null);
    existsRef.current = false;
    const current = keyRef.current;
    const pending = latestRef.current;
    void (async () => {
      if (current) await deleteDraft(current);
      if (pending && usePdfEditorStore.getState().dirty) scheduleRef.current();
    })();
  }, [showFound]);

  return { key, found, discard, discardFound };
}
