import type { InspectResult, PageRef } from "@snapotter/shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import {
  createSession,
  deleteSession,
  deleteSessionOnUnload,
  getSource,
  isAbortError,
  PdfEditorError,
} from "@/lib/pdf-editor/api";
import { clearAssets, registerAsset } from "@/lib/pdf-editor/assets";
import { type DraftRecord, missingDraftAssets } from "@/lib/pdf-editor/draft";
import { isPasswordError, pdfEditorErrorMessage } from "@/lib/pdf-editor/error-messages";
import { newId } from "@/lib/pdf-editor/ids";
import { loadPdf } from "@/lib/pdf-editor/pdfjs-doc";
import { setRecoverySource } from "@/lib/pdf-editor/session-recovery";
import { normalizeRotation } from "@/lib/pdf-editor/viewport-math";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { type LoadedPdf, type PdfDocuments, readPageInfo } from "./pdf-documents-context";

export type OpenState =
  | { phase: "idle" }
  | { phase: "uploading"; filename: string; progress: number }
  | { phase: "preparing"; filename: string }
  | { phase: "password"; filename: string; wrong: boolean }
  | { phase: "error"; filename: string; message: string }
  | { phase: "ready" };

export interface OpenRequest {
  file: File;
  /** Library file the PDF came from. */
  fileId?: string;
  /** Unsaved work to put back once the file is open. */
  draft?: DraftRecord;
}

const NO_DOCUMENTS: PdfDocuments = new Map();

function destroyQuietly(proxy: Promise<PDFDocumentProxy> | PDFDocumentProxy): void {
  void Promise.resolve(proxy)
    .then((p) => p.loadingTask.destroy())
    .catch(() => {});
}

/**
 * Put a draft's assets back in the registry and load its inserted PDFs into
 * pdf.js, keyed by asset id like any inserted PDF. They upload to the new
 * session at the next save.
 */
async function loadDraftAssets(draft: DraftRecord, into: Map<string, LoadedPdf>): Promise<void> {
  for (const [assetId, asset] of Object.entries(draft.assets)) {
    registerAsset(assetId, { blob: asset.blob, kind: asset.kind, filename: asset.filename });
    if (asset.kind !== "pdf") continue;
    const proxy = await loadPdf(new Uint8Array(await asset.blob.arrayBuffer()));
    into.set(assetId, { proxy, pages: await readPageInfo(proxy) });
  }
}

/**
 * The open flow: upload to a session (with progress), ask for a password when
 * the server needs one, load pdf.js, then hand the pages to the store.
 * Replacing or closing a document ends its server session.
 */
export function usePdfOpen() {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const [state, setState] = useState<OpenState>({ phase: "idle" });
  const [documents, setDocuments] = useState<PdfDocuments>(NO_DOCUMENTS);
  /** The file behind the open document, for drafts. */
  const [openedFile, setOpenedFile] = useState<File | null>(null);
  const documentsRef = useRef<PdfDocuments>(NO_DOCUMENTS);
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<OpenRequest | null>(null);
  /** pdf.js documents swapped out, freed once the pages showing them re-render. */
  const retiredRef = useRef<Array<Promise<PDFDocumentProxy> | PDFDocumentProxy>>([]);

  /** End whatever is open or opening: abort, delete the session, free pdf.js. */
  const teardown = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    const sessionId = usePdfEditorStore.getState().session?.id;
    if (sessionId) void deleteSession(sessionId).catch(() => {});
    for (const loaded of documentsRef.current.values()) destroyQuietly(loaded.proxy);
    for (const proxy of retiredRef.current.splice(0)) destroyQuietly(proxy);
    documentsRef.current = NO_DOCUMENTS;
    setDocuments(NO_DOCUMENTS);
    setOpenedFile(null);
    setRecoverySource(null);
    clearAssets();
    if (usePdfEditorStore.getState().session) usePdfEditorStore.getState().closeSession();
  }, []);

  const open = useCallback(
    async (request: OpenRequest, password?: string) => {
      const run = ++runRef.current;
      const live = () => run === runRef.current;
      teardown();
      const controller = new AbortController();
      abortRef.current = controller;
      const { file, fileId, draft } = request;
      const filename = file.name;
      lastRequestRef.current = request;
      setState({ phase: "uploading", filename, progress: 0 });

      // pdf.js parses the local copy while the upload runs. An encrypted file
      // is read back decrypted from the session instead, so the user types
      // the password once.
      const local = file.arrayBuffer().then((buffer) => loadPdf(new Uint8Array(buffer)));
      local.catch(() => {});

      let sessionId: string;
      let inspect: Awaited<ReturnType<typeof createSession>>["inspect"];
      try {
        const created = await createSession(file, {
          ...(password ? { password } : {}),
          ...(fileId ? { fileId } : {}),
          signal: controller.signal,
          onUploadProgress: (fraction) => {
            if (!live()) return;
            setState((s) => (s.phase === "uploading" ? { ...s, progress: fraction } : s));
          },
        });
        sessionId = created.sessionId;
        inspect = created.inspect;
      } catch (err) {
        destroyQuietly(local);
        if (!live() || isAbortError(err)) return;
        if (isPasswordError(err)) {
          setState({
            phase: "password",
            filename,
            wrong: err.code === "WRONG_PASSWORD" || Boolean(password),
          });
          return;
        }
        setState({ phase: "error", filename, message: pdfEditorErrorMessage(tRef.current, err) });
        return;
      }
      if (!live()) {
        destroyQuietly(local);
        void deleteSession(sessionId).catch(() => {});
        return;
      }

      setState({ phase: "preparing", filename });
      let proxy: PDFDocumentProxy | null = null;
      try {
        const fromSession = async () => loadPdf(await getSource(sessionId, controller.signal));
        if (inspect.document?.flags.encrypted) {
          destroyQuietly(local);
          proxy = await fromSession();
        } else {
          try {
            proxy = await local;
          } catch (err) {
            if (!isPasswordError(err)) throw err;
            proxy = await fromSession();
          }
        }
        const pageInfo = await readPageInfo(proxy);
        if (!live()) {
          destroyQuietly(proxy);
          void deleteSession(sessionId).catch(() => {});
          return;
        }
        const inspected = new Map(inspect.pages.map((page) => [page.index, page]));
        const pageCount = Math.min(inspect.document?.pageCount ?? pageInfo.length, pageInfo.length);
        const pages: PageRef[] = [];
        for (let index = 0; index < pageCount; index++) {
          pages.push({
            id: newId(),
            kind: "source",
            source: "base",
            index,
            rotate: normalizeRotation(inspected.get(index)?.rotation ?? pageInfo[index].rotate),
            cropBox: null,
          });
        }
        const loaded = new Map<string, LoadedPdf>([["base", { proxy, pages: pageInfo }]]);
        if (draft) await loadDraftAssets(draft, loaded);
        if (!live()) {
          for (const entry of loaded.values()) destroyQuietly(entry.proxy);
          void deleteSession(sessionId).catch(() => {});
          return;
        }
        documentsRef.current = loaded;
        setDocuments(loaded);
        usePdfEditorStore.getState().openSession({
          session: { id: sessionId, filename, fileId: fileId ?? null },
          inspectDocument: inspect.document,
          pages,
          inspectPages: inspect.pages,
        });
        const decrypted = proxy;
        setRecoverySource({
          filename,
          fileId: fileId ?? null,
          // pdf.js holds the decrypted bytes of an encrypted input; the picked
          // file would need the password again.
          bytes: inspect.document?.flags.encrypted
            ? async () => new Blob([(await decrypted.getData()).slice()])
            : async () => file,
        });
        if (draft) {
          usePdfEditorStore.getState().restoreDocument(draft.doc);
          if (missingDraftAssets(draft).length > 0) {
            toast.warning(tRef.current.pdfEditor.draft.missingAssets, {
              id: "pdf-editor-draft-missing",
            });
          }
        }
        setOpenedFile(file);
        setState({ phase: "ready" });
      } catch (err) {
        if (proxy) destroyQuietly(proxy);
        void deleteSession(sessionId).catch(() => {});
        if (!live() || isAbortError(err)) return;
        setState({ phase: "error", filename, message: pdfEditorErrorMessage(tRef.current, err) });
      }
    },
    [teardown],
  );

  /**
   * Load an inserted PDF into pdf.js beside the open document. A document
   * closed or replaced meanwhile drops the load.
   */
  const loadInsertedPdf = useCallback(async (assetId: string, bytes: Blob) => {
    const known = documentsRef.current.get(assetId);
    if (known) return known;
    const run = runRef.current;
    const proxy = await loadPdf(new Uint8Array(await bytes.arrayBuffer()));
    try {
      const loaded: LoadedPdf = { proxy, pages: await readPageInfo(proxy) };
      if (run !== runRef.current) throw new Error("the document changed while a PDF loaded");
      const raced = documentsRef.current.get(assetId);
      if (raced) {
        destroyQuietly(proxy);
        return raced;
      }
      const next = new Map(documentsRef.current);
      next.set(assetId, loaded);
      documentsRef.current = next;
      setDocuments(next);
      return loaded;
    } catch (err) {
      destroyQuietly(proxy);
      throw err;
    }
  }, []);

  /**
   * Show a rewrite of the base PDF the server made in place (OCR): the same
   * pages with new bytes. Objects and history stay, because page refs and
   * object geometry don't depend on the bytes; the base pages' inspect data
   * and text layers reload from the new copy. The new copy also becomes what
   * a lost session and a draft are rebuilt from, so neither redoes the OCR.
   * `onCommit` runs just before the swap, once nothing can fail any more.
   */
  const replaceBaseSource = useCallback(
    async (bytes: Uint8Array, inspect: InspectResult, onCommit?: () => void) => {
      const run = runRef.current;
      const current = documentsRef.current.get("base");
      const session = usePdfEditorStore.getState().session;
      if (!current || !session) throw new PdfEditorError("SESSION_NOT_FOUND", 404);
      // loadPdf takes the buffer over; the file keeps its own copy.
      const file = new File([bytes.slice()], session.filename, { type: "application/pdf" });
      const proxy = await loadPdf(bytes);
      let pages: LoadedPdf["pages"];
      try {
        pages = await readPageInfo(proxy);
        if (run !== runRef.current)
          throw new Error("the document changed while its source reloaded");
        if (pages.length !== current.pages.length) {
          throw new PdfEditorError("INVALID_RESPONSE", 502);
        }
      } catch (err) {
        destroyQuietly(proxy);
        throw err;
      }
      onCommit?.();
      usePdfEditorStore.getState().replaceInspect({
        document: inspect.document,
        pages: inspect.pages,
      });
      retiredRef.current.push(current.proxy);
      const next = new Map(documentsRef.current);
      next.set("base", { proxy, pages });
      documentsRef.current = next;
      setDocuments(next);
      setRecoverySource({
        filename: session.filename,
        fileId: session.fileId,
        bytes: async () => file,
      });
      setOpenedFile(file);
    },
    [],
  );

  // Pages have moved to the new document by the time this runs (child
  // effects first), so the old one can go without failing a render.
  useEffect(() => {
    void documents;
    for (const proxy of retiredRef.current.splice(0)) destroyQuietly(proxy);
  }, [documents]);

  const submitPassword = useCallback(
    (password: string) => {
      const request = lastRequestRef.current;
      if (request) void open(request, password);
    },
    [open],
  );

  const retry = useCallback(() => {
    const request = lastRequestRef.current;
    if (request) void open(request);
  }, [open]);

  /** Stop an open in progress or close the open document, back to the welcome screen. */
  const close = useCallback(() => {
    runRef.current++;
    teardown();
    lastRequestRef.current = null;
    setState({ phase: "idle" });
  }, [teardown]);

  useEffect(
    () => () => {
      runRef.current++;
      teardown();
    },
    [teardown],
  );

  // Closing the tab or reloading skips React cleanup; end the session anyway.
  // A page kept in the back-forward cache may come back, so it keeps its session.
  useEffect(() => {
    const onPageHide = (event: PageTransitionEvent) => {
      if (event.persisted) return;
      const sessionId = usePdfEditorStore.getState().session?.id;
      if (sessionId) deleteSessionOnUnload(sessionId);
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, []);

  return {
    state,
    documents,
    openedFile,
    open,
    submitPassword,
    retry,
    close,
    loadInsertedPdf,
    replaceBaseSource,
  };
}
