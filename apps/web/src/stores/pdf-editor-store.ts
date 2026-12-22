import {
  ANALYTICS_EVENTS,
  type ApplyWarning,
  type DocumentOps,
  type EditDocument,
  type EditObject,
  type ExportOptions,
  emptyEditDocument,
  type InspectDocument,
  type InspectPage,
  type MeasureScale,
  type PageRef,
  PDF_EDITOR_TOOL_IDS,
  type Rect,
} from "@snapotter/shared";
import { create } from "zustand";
import { withAnalytics } from "@/lib/lazy-analytics";
import {
  addObjects,
  duplicatePages,
  insertPages,
  movePages,
  type ObjectPatch,
  type ObjectUpdate,
  removeObjects,
  removePages,
  reorderObjects,
  replaceDocument,
  rotatePages,
  setPageCropBoxes,
  setPages,
  updateDocumentOps,
  updateExport,
  type ZOrderMove,
} from "@/lib/pdf-editor/doc-commands";
import {
  clearExistingDisplayCache,
  deleteWithExisting,
  displayById,
  type ExistingDisplay,
  editableObjects,
  existingDisplays,
  updateWithExisting,
} from "@/lib/pdf-editor/existing-annots";
import { type InspectPages, inspectKey, replaceSourcePages } from "@/lib/pdf-editor/inspect-pages";
import { type Command, createHistory, type History } from "./pdf-editor-history";

// The tuple lives in shared so the analytics event type can name the same ids.
export const PDF_EDITOR_TOOLS = PDF_EDITOR_TOOL_IDS;

export type PdfEditorToolId = (typeof PDF_EDITOR_TOOLS)[number];
export type PdfEditorLayout = "continuous" | "single" | "twoUp";
export type PdfEditorLeftPanel =
  | "pages"
  | "outline"
  | "comments"
  | "search"
  | "signatures"
  | "redactions"
  | "attachments"
  | "layers";

export interface PdfEditorSession {
  id: string;
  filename: string;
  /** Library file the PDF was opened from, if any. */
  fileId: string | null;
}

export interface PdfEditorLastSave {
  downloadUrl: string;
  savedFileId: string | null;
  warnings: ApplyWarning[];
  /** Replace-all matches the server left alone because they cross two spans. */
  replaceSkipped?: number;
  /** Read-only form fields the save filled anyway (the server sets them; the file is the user's). */
  readOnlyFilled?: string[];
}

/** How many notes the last save left: its warnings plus one for skipped replacements. */
export function saveNoteCount(save: PdfEditorLastSave | null): number {
  if (!save) return 0;
  return (
    save.warnings.length +
    ((save.replaceSkipped ?? 0) > 0 ? 1 : 0) +
    ((save.readOnlyFilled?.length ?? 0) > 0 ? 1 : 0)
  );
}

export interface PdfEditorPanels {
  left: PdfEditorLeftPanel | null;
  properties: boolean;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

/** Changes with the same key merge into one undo step; see PushOptions in pdf-editor-history. */
export interface CoalesceOptions {
  coalesceKey?: string;
  /** Merge window in ms (default 750); Infinity for a gesture that ends explicitly. */
  coalesceWindowMs?: number;
}

interface PdfEditorState {
  session: PdfEditorSession | null;
  /** Source pages' inspect data, keyed by inspectKey(source, index). */
  inspect: { document: InspectDocument | null; pages: InspectPages };
  doc: EditDocument;
  selection: string[];
  tool: PdfEditorToolId;
  toolOptions: Record<string, unknown>;
  zoom: number;
  viewRotation: 0 | 90 | 180 | 270;
  /** Index into doc.pages of the page the viewport shows most of. */
  currentPage: number;
  layout: PdfEditorLayout;
  panels: PdfEditorPanels;
  dirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  saving: boolean;
  lastSave: PdfEditorLastSave | null;
  /** The last save's warning list is on screen. */
  warningsOpen: boolean;
  /**
   * Each displayed page's box in its own U-space, reported by the page view.
   * View state, not document state: never undone or saved.
   */
  pageBounds: ReadonlyMap<string, Rect>;
  /**
   * The measuring scale of this document, set in the scale dialog. A view
   * setting like zoom: never undone or saved, but copied into every measurement.
   */
  measureScale: MeasureScale | null;

  openSession: (input: {
    session: PdfEditorSession;
    inspectDocument: InspectDocument | null;
    pages: PageRef[];
    inspectPages?: InspectPage[];
  }) => void;
  closeSession: () => void;
  /** The server replaced the session (it expired); same document, new id. */
  setSessionId: (id: string) => void;
  /** The library file a save to library versions next. */
  setSessionFileId: (fileId: string) => void;
  /** Replace the whole document without history. */
  loadDocument: (doc: EditDocument) => void;
  /**
   * Replace the whole document as one undoable step (restoring a draft), so
   * the restored work counts as unsaved and undo returns to the file as opened.
   */
  restoreDocument: (doc: EditDocument) => void;
  /** Add inspected pages of `source` ("base" by default, or an inserted PDF's asset id). */
  mergeInspect: (result: {
    document?: InspectDocument | null;
    pages: InspectPage[];
    source?: string;
  }) => void;
  /**
   * The server rewrote a source PDF (OCR): forget every inspected page of
   * `source` and keep only `pages`, so the rest are inspected again.
   */
  replaceInspect: (result: {
    document?: InspectDocument | null;
    pages: InspectPage[];
    source?: string;
  }) => void;

  addObject: (object: EditObject, options?: { select?: boolean } & CoalesceOptions) => void;
  addObjects: (objects: EditObject[], options?: { select?: boolean }) => void;
  updateObject: (id: string, patch: ObjectPatch, options?: CoalesceOptions) => void;
  /** Several object edits as one undo step. */
  updateObjects: (updates: readonly ObjectUpdate[], options?: CoalesceOptions) => void;
  /** Restack objects within their page (z-order is array order). */
  reorderObjects: (ids: readonly string[], move: ZOrderMove) => void;
  removeObjects: (ids: readonly string[], options?: CoalesceOptions) => void;
  /**
   * Delete objects the user picked: an annotation already in the PDF (or an
   * object replacing one) becomes an annotDelete instead of showing again.
   */
  deleteObjects: (ids: readonly string[], options?: CoalesceOptions) => void;
  setPages: (pages: PageRef[]) => void;
  /** Crop (or, with null, uncrop) pages as one undoable step. */
  cropPages: (updates: ReadonlyMap<string, Rect | null>) => void;
  movePages: (pageIds: readonly string[], toIndex: number) => void;
  rotatePages: (pageIds: readonly string[], delta: 90 | 180 | 270 | -90) => void;
  duplicatePages: (pageIds: readonly string[]) => void;
  insertPages: (pages: PageRef[], atIndex: number) => void;
  removePages: (pageIds: readonly string[]) => void;
  updateDocumentOps: (patch: Partial<DocumentOps>) => void;
  updateExport: (patch: Partial<ExportOptions>) => void;
  /**
   * Run a command builder from lib/pdf-editor (one that touches objects and
   * document ops together, say) as one undoable step.
   */
  runCommand: (build: (doc: EditDocument) => Command | null, options?: CoalesceOptions) => void;

  undo: () => void;
  redo: () => void;
  select: (ids: string[]) => void;
  /**
   * `userInitiated` marks a switch the user asked for (rail, tool sheet); only
   * those count as tool use. Switches the editor makes itself do not.
   */
  setTool: (tool: PdfEditorToolId, options?: { userInitiated?: boolean }) => void;
  setToolOptions: (patch: Record<string, unknown>) => void;
  setZoom: (zoom: number) => void;
  setViewRotation: (rotation: 0 | 90 | 180 | 270) => void;
  setCurrentPage: (index: number) => void;
  setLayout: (layout: PdfEditorLayout) => void;
  setPanels: (patch: Partial<PdfEditorPanels>) => void;
  setSaving: (saving: boolean) => void;
  markSaved: (save?: PdfEditorLastSave) => void;
  /** Record an output that does not save the document (print, or edits made during the save). */
  setLastSave: (save: PdfEditorLastSave) => void;
  setWarningsOpen: (open: boolean) => void;
  setPageBounds: (pageId: string, bounds: Rect) => void;
  setMeasureScale: (scale: MeasureScale | null) => void;
}

// Held outside zustand state: it is mutable and nothing renders from it directly.
// Derived flags (dirty, canUndo, canRedo) are copied into state after each change.
let history: History = createHistory();

function placeholderDocument(): EditDocument {
  // A document needs one page to be valid; the empty state has no session, so
  // this page is never rendered or sent.
  return emptyEditDocument([
    { id: "placeholder", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
  ]);
}

function freshState() {
  return {
    session: null,
    inspect: { document: null, pages: new Map<string, InspectPage>() as InspectPages },
    doc: placeholderDocument(),
    selection: [] as string[],
    tool: "select" as PdfEditorToolId,
    toolOptions: {} as Record<string, unknown>,
    zoom: 1,
    viewRotation: 0 as const,
    currentPage: 0,
    layout: "continuous" as PdfEditorLayout,
    panels: { left: "pages", properties: true } as PdfEditorPanels,
    dirty: false,
    canUndo: false,
    canRedo: false,
    saving: false,
    lastSave: null as PdfEditorLastSave | null,
    warningsOpen: false,
    pageBounds: new Map<string, Rect>() as ReadonlyMap<string, Rect>,
    measureScale: null as MeasureScale | null,
  };
}

function historyFlags() {
  return {
    dirty: history.isDirtySinceSave,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
  };
}

export const usePdfEditorStore = create<PdfEditorState>()((set, get) => {
  /** Run a command builder against the current document, record it, update state. */
  const commit = (
    build: (doc: EditDocument) => Command | null,
    options: CoalesceOptions & { select?: string[]; pruneSelection?: boolean } = {},
  ) => {
    const command = build(get().doc);
    if (!command) return;
    const doc = command.apply(get().doc);
    history.push(
      command,
      options.coalesceKey
        ? {
            coalesceKey: options.coalesceKey,
            now: Date.now(),
            ...(options.coalesceWindowMs !== undefined
              ? { windowMs: options.coalesceWindowMs }
              : {}),
          }
        : undefined,
    );
    const selection = options.select
      ? options.select
      : options.pruneSelection
        ? prunedSelection(doc, get().selection)
        : get().selection;
    set({ doc, ...historyFlags(), selection });
  };

  /** Drop selected ids that no longer exist after the document changed. */
  const prunedSelection = (doc: EditDocument, selection: string[]) => {
    const ids = new Set(
      selectEditableObjects({ doc, inspect: get().inspect }).map((object) => object.id),
    );
    const kept = selection.filter((id) => ids.has(id));
    return kept.length === selection.length ? selection : kept;
  };

  const displaysFor = (doc: EditDocument) =>
    selectExistingDisplayMap({ doc, inspect: get().inspect });

  return {
    ...freshState(),

    openSession: ({ session, inspectDocument, pages, inspectPages = [] }) => {
      history = createHistory();
      clearExistingDisplayCache();
      set({
        ...freshState(),
        session,
        inspect: {
          document: inspectDocument,
          pages: new Map(inspectPages.map((page) => [inspectKey("base", page.index), page])),
        },
        doc: emptyEditDocument(pages),
      });
    },
    closeSession: () => {
      history = createHistory();
      clearExistingDisplayCache();
      set(freshState());
    },
    setSessionId: (id) =>
      set((state) => (state.session ? { session: { ...state.session, id } } : state)),
    setSessionFileId: (fileId) =>
      set((state) => (state.session ? { session: { ...state.session, fileId } } : state)),
    restoreDocument: (next) => commit((doc) => replaceDocument(doc, next), { select: [] }),
    loadDocument: (doc) => {
      history = createHistory();
      set({ doc, selection: [], ...historyFlags() });
    },
    mergeInspect: ({ document, pages, source = "base" }) =>
      set((state) => {
        const merged = new Map(state.inspect.pages);
        for (const page of pages) merged.set(inspectKey(source, page.index), page);
        return {
          inspect: {
            document: document === undefined ? state.inspect.document : document,
            pages: merged,
          },
        };
      }),
    replaceInspect: ({ document, pages, source = "base" }) =>
      set((state) => ({
        inspect: {
          document: document === undefined ? state.inspect.document : document,
          pages: replaceSourcePages(state.inspect.pages, source, pages),
        },
      })),

    addObject: (object, { select, ...coalesce } = {}) =>
      commit((doc) => addObjects(doc, [object]), {
        ...coalesce,
        ...(select ? { select: [object.id] } : {}),
      }),
    addObjects: (objects, options) =>
      commit(
        (doc) => addObjects(doc, objects),
        options?.select ? { select: objects.map((object) => object.id) } : {},
      ),
    updateObject: (id, patch, options) =>
      commit((doc) => updateWithExisting(doc, displaysFor(doc), [{ id, patch }]), options),
    updateObjects: (updates, options) =>
      commit((doc) => updateWithExisting(doc, displaysFor(doc), updates), options),
    reorderObjects: (ids, move) => commit((doc) => reorderObjects(doc, ids, move)),
    removeObjects: (ids, options) =>
      commit((doc) => removeObjects(doc, ids), { ...options, pruneSelection: true }),
    deleteObjects: (ids, options) =>
      commit((doc) => deleteWithExisting(doc, displaysFor(doc), ids), {
        ...options,
        pruneSelection: true,
      }),
    setPages: (pages) =>
      commit((doc) => {
        const current = new Set(doc.pages.map((page) => page.id));
        const next = new Set(pages.map((page) => page.id));
        if (next.size !== pages.length) throw new Error("setPages: duplicate page ids");
        const sameSet = next.size === current.size && [...next].every((id) => current.has(id));
        if (!sameSet) {
          throw new Error(
            next.size < current.size || [...next].every((id) => current.has(id))
              ? "setPages cannot drop pages: use removePages"
              : "setPages cannot add pages: use insertPages or duplicatePages",
          );
        }
        return setPages(doc, pages);
      }),
    cropPages: (updates) => commit((doc) => setPageCropBoxes(doc, updates)),
    movePages: (pageIds, toIndex) => commit((doc) => movePages(doc, pageIds, toIndex)),
    rotatePages: (pageIds, delta) => commit((doc) => rotatePages(doc, pageIds, delta)),
    duplicatePages: (pageIds) => commit((doc) => duplicatePages(doc, pageIds)),
    insertPages: (pages, atIndex) => commit((doc) => insertPages(doc, pages, atIndex)),
    removePages: (pageIds) => commit((doc) => removePages(doc, pageIds), { pruneSelection: true }),
    updateDocumentOps: (patch) => commit((doc) => updateDocumentOps(doc, patch)),
    updateExport: (patch) => commit((doc) => updateExport(doc, patch)),
    runCommand: (build, options) => commit(build, { ...options, pruneSelection: true }),

    undo: () => {
      if (!history.canUndo) return;
      const doc = history.undo(get().doc);
      set({ doc, selection: prunedSelection(doc, get().selection), ...historyFlags() });
    },
    redo: () => {
      if (!history.canRedo) return;
      const doc = history.redo(get().doc);
      set({ doc, selection: prunedSelection(doc, get().selection), ...historyFlags() });
    },
    select: (ids) =>
      set((state) =>
        ids.length === state.selection.length && ids.every((id, i) => id === state.selection[i])
          ? state
          : { selection: ids },
      ),
    setTool: (tool, options) => {
      if (options?.userInitiated && tool !== get().tool) {
        withAnalytics(({ track }) =>
          track(ANALYTICS_EVENTS.PDF_EDITOR_TOOL_USED, { pdf_editor_tool: tool }),
        );
      }
      set({ tool });
    },
    setToolOptions: (patch) =>
      set((state) => ({ toolOptions: { ...state.toolOptions, ...patch } })),
    setZoom: (zoom) => set({ zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)) }),
    setViewRotation: (viewRotation) => set({ viewRotation }),
    setCurrentPage: (currentPage) =>
      set((state) => (state.currentPage === currentPage ? state : { currentPage })),
    setLayout: (layout) => set({ layout }),
    setPanels: (patch) => set((state) => ({ panels: { ...state.panels, ...patch } })),
    setSaving: (saving) => set({ saving }),
    markSaved: (save) => {
      history.markSaved();
      set({ ...historyFlags(), saving: false, ...(save ? { lastSave: save } : {}) });
    },
    setLastSave: (lastSave) => set({ lastSave }),
    setWarningsOpen: (warningsOpen) => set({ warningsOpen }),
    setMeasureScale: (measureScale) => set({ measureScale }),
    setPageBounds: (pageId, bounds) =>
      set((state) => {
        const current = state.pageBounds.get(pageId);
        if (
          current &&
          current.x0 === bounds.x0 &&
          current.y0 === bounds.y0 &&
          current.x1 === bounds.x1 &&
          current.y1 === bounds.y1
        ) {
          return state;
        }
        const pageBounds = new Map(state.pageBounds);
        pageBounds.set(pageId, bounds);
        return { pageBounds };
      }),
  };
});

const EMPTY_OBJECTS: readonly EditObject[] = Object.freeze([]);
let cachedFor: EditObject[] | null = null;
let cachedPages = new Map<string, readonly EditObject[]>();

/**
 * Objects grouped by page id, z-order kept. Returns the same Map while the
 * objects array is unchanged, and reuses a page's previous array when that
 * page's objects are the same references, so one page's overlay does not
 * re-render when another page changes. Pages without objects are absent from
 * the map: read with `?? EMPTY_PAGE_OBJECTS`.
 */
export function selectObjectsByPage(
  state: Pick<PdfEditorState, "doc">,
): ReadonlyMap<string, readonly EditObject[]> {
  const objects = state.doc.objects;
  if (objects === cachedFor) return cachedPages;
  const grouped = new Map<string, EditObject[]>();
  for (const object of objects) {
    const list = grouped.get(object.pageId);
    if (list) list.push(object);
    else grouped.set(object.pageId, [object]);
  }
  const next = new Map<string, readonly EditObject[]>();
  for (const [pageId, list] of grouped) {
    const previous = cachedPages.get(pageId);
    const same =
      previous && previous.length === list.length && previous.every((o, i) => o === list[i]);
    next.set(pageId, same ? previous : list);
  }
  cachedFor = objects;
  cachedPages = next;
  return next;
}

export const EMPTY_PAGE_OBJECTS = EMPTY_OBJECTS;

type DisplayState = Pick<PdfEditorState, "doc" | "inspect">;

let displayMemo: {
  pages: unknown;
  objects: unknown;
  inspect: unknown;
  displays: ExistingDisplay[];
  byId: Map<string, ExistingDisplay>;
  editable: EditObject[];
} | null = null;

function displayState(state: DisplayState) {
  const { doc, inspect } = state;
  if (
    displayMemo &&
    displayMemo.pages === doc.pages &&
    displayMemo.objects === doc.objects &&
    displayMemo.inspect === inspect.pages
  ) {
    return displayMemo;
  }
  const displays = existingDisplays(doc, inspect.pages);
  displayMemo = {
    pages: doc.pages,
    objects: doc.objects,
    inspect: inspect.pages,
    displays,
    byId: displayById(displays),
    editable: editableObjects(doc, displays),
  };
  return displayMemo;
}

/** The PDF's own annotations still shown on the overlay (see existing-annots.ts). */
export function selectExistingDisplays(state: DisplayState): readonly ExistingDisplay[] {
  return displayState(state).displays;
}

export function selectExistingDisplayMap(
  state: DisplayState,
): ReadonlyMap<string, ExistingDisplay> {
  return displayState(state).byId;
}

/**
 * Every object the select tool can pick, existing annotations included, in
 * z-order. Use it wherever the user's selection is resolved to objects.
 */
export function selectEditableObjects(state: DisplayState): readonly EditObject[] {
  return displayState(state).editable;
}

let editableCachedFor: readonly EditObject[] | null = null;
let editablePages = new Map<string, readonly EditObject[]>();

/** selectEditableObjects grouped by page, with the same reuse rules as selectObjectsByPage. */
export function selectEditableObjectsByPage(
  state: DisplayState,
): ReadonlyMap<string, readonly EditObject[]> {
  const objects = selectEditableObjects(state);
  if (objects === editableCachedFor) return editablePages;
  const grouped = new Map<string, EditObject[]>();
  for (const object of objects) {
    const list = grouped.get(object.pageId);
    if (list) list.push(object);
    else grouped.set(object.pageId, [object]);
  }
  const next = new Map<string, readonly EditObject[]>();
  for (const [pageId, list] of grouped) {
    const previous = editablePages.get(pageId);
    const same =
      previous && previous.length === list.length && previous.every((o, i) => o === list[i]);
    next.set(pageId, same ? previous : list);
  }
  editableCachedFor = objects;
  editablePages = next;
  return next;
}
