import type {
  DocumentOps,
  EditDocument,
  EditObject,
  ExportOptions,
  PageRef,
} from "@snapotter/shared";

/**
 * One changed object. `index` is the entry's position in the array the patch
 * produces; `object: null` means the id is absent from that array.
 */
export interface ObjectChange {
  id: string;
  object: EditObject | null;
  index: number;
}

/** Whole changed entries, never diffs: each field replaces what the document holds. */
export interface Patch {
  pages?: PageRef[];
  objects?: ObjectChange[];
  document?: DocumentOps;
  export?: ExportOptions;
}

export interface Command {
  label: string;
  before: Patch;
  after: Patch;
  apply(doc: EditDocument): EditDocument;
  revert(doc: EditDocument): EditDocument;
}

export function applyPatch(doc: EditDocument, patch: Patch): EditDocument {
  let objects = doc.objects;
  if (patch.objects && patch.objects.length > 0) {
    const touched = new Set(patch.objects.map((change) => change.id));
    objects = doc.objects.filter((object) => !touched.has(object.id));
    const inserts = patch.objects
      .filter((change) => change.object !== null)
      .sort((a, b) => a.index - b.index);
    for (const change of inserts) {
      objects.splice(Math.min(change.index, objects.length), 0, change.object as EditObject);
    }
  }
  return {
    ...doc,
    pages: patch.pages ?? doc.pages,
    objects,
    document: patch.document ?? doc.document,
    export: patch.export ?? doc.export,
  };
}

export function createCommand(label: string, before: Patch, after: Patch): Command {
  return {
    label,
    before,
    after,
    apply: (doc) => applyPatch(doc, after),
    revert: (doc) => applyPatch(doc, before),
  };
}

function mergeObjectChanges(
  winner: ObjectChange[] | undefined,
  other: ObjectChange[] | undefined,
): ObjectChange[] | undefined {
  if (!winner && !other) return undefined;
  const seen = new Set((winner ?? []).map((change) => change.id));
  return [...(winner ?? []), ...(other ?? []).filter((change) => !seen.has(change.id))];
}

/** One command that undoes `first` and `second` together and redoes to `second`'s result. */
function mergeCommands(first: Command, second: Command): Command {
  const before: Patch = {
    pages: first.before.pages ?? second.before.pages,
    objects: mergeObjectChanges(first.before.objects, second.before.objects),
    document: first.before.document ?? second.before.document,
    export: first.before.export ?? second.before.export,
  };
  const after: Patch = {
    pages: second.after.pages ?? first.after.pages,
    objects: mergeObjectChanges(second.after.objects, first.after.objects),
    document: second.after.document ?? first.after.document,
    export: second.after.export ?? first.after.export,
  };
  return createCommand(first.label, before, after);
}

interface Entry {
  seq: number;
  command: Command;
  key: string | null;
  at: number;
}

export interface PushOptions {
  /** Pushes with the same key within COALESCE_WINDOW_MS merge into one undo step. */
  coalesceKey?: string;
  /** Caller-supplied clock reading in ms; required with coalesceKey (the module never reads Date). */
  now?: number;
  /**
   * How long after the previous push with the same key this one still merges.
   * Defaults to COALESCE_WINDOW_MS; Infinity keeps one step for a whole
   * gesture that pauses (typing into a text box until editing ends).
   */
  windowMs?: number;
}

export const COALESCE_WINDOW_MS = 750;
export const DEFAULT_HISTORY_LIMIT = 500;

export interface History {
  push(command: Command, options?: PushOptions): void;
  undo(doc: EditDocument): EditDocument;
  redo(doc: EditDocument): EditDocument;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /** Label of the command undo would revert, or null. */
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  markSaved(): void;
  readonly isDirtySinceSave: boolean;
  clear(): void;
}

export function createHistory(limit = DEFAULT_HISTORY_LIMIT): History {
  let undoStack: Entry[] = [];
  let redoStack: Entry[] = [];
  let nextSeq = 1;
  // Seq of the stack top when the document was last saved; 0 is the empty stack.
  let savedSeq = 0;

  const topSeq = () => undoStack.at(-1)?.seq ?? 0;
  // After an undo or redo the next push is a new gesture, whatever its key and timing.
  const sealTop = () => {
    const top = undoStack.at(-1);
    if (top && top.key !== null) undoStack[undoStack.length - 1] = { ...top, key: null };
  };

  return {
    push(command, options = {}) {
      redoStack = [];
      const { coalesceKey, now, windowMs = COALESCE_WINDOW_MS } = options;
      const top = undoStack.at(-1);
      if (
        coalesceKey !== undefined &&
        now !== undefined &&
        top &&
        top.key === coalesceKey &&
        top.seq !== savedSeq &&
        now - top.at <= windowMs
      ) {
        undoStack[undoStack.length - 1] = {
          ...top,
          command: mergeCommands(top.command, command),
          at: now,
        };
        return;
      }
      undoStack.push({
        seq: nextSeq++,
        command,
        key: coalesceKey !== undefined && now !== undefined ? coalesceKey : null,
        at: now ?? 0,
      });
      if (undoStack.length > limit) undoStack = undoStack.slice(undoStack.length - limit);
    },
    undo(doc) {
      const entry = undoStack.pop();
      if (!entry) return doc;
      redoStack.push(entry);
      sealTop();
      return entry.command.revert(doc);
    },
    redo(doc) {
      const entry = redoStack.pop();
      if (!entry) return doc;
      undoStack.push(entry);
      sealTop();
      return entry.command.apply(doc);
    },
    get canUndo() {
      return undoStack.length > 0;
    },
    get canRedo() {
      return redoStack.length > 0;
    },
    get undoLabel() {
      return undoStack.at(-1)?.command.label ?? null;
    },
    get redoLabel() {
      return redoStack.at(-1)?.command.label ?? null;
    },
    markSaved() {
      savedSeq = topSeq();
    },
    get isDirtySinceSave() {
      return topSeq() !== savedSeq;
    },
    clear() {
      undoStack = [];
      redoStack = [];
      savedSeq = 0;
    },
  };
}
