import type { EditDocument } from "@snapotter/shared";
import type { AssetKind } from "./api";
import { type ClientAsset, referencedAssetIds } from "./assets";
import { DRAFT_DB } from "./draft-storage";

/**
 * Unsaved editor work kept in IndexedDB so a crash, a closed tab or an
 * expired session costs nothing. One draft per user and original file, keyed
 * by the owner and a hash of the file's bytes, holding everything needed to
 * rebuild the session: the file, the edit document and the bytes of every
 * asset it uses. The original file is stored once per key, apart from the
 * draft record that is rewritten on every change.
 *
 * Every IndexedDB call degrades to "no draft" on failure: private windows,
 * blocked storage and quota errors must never break editing.
 */

export { DRAFT_DB };
export const DRAFT_STORE = "drafts";
export const ORIGINAL_STORE = "originals";
const DB_VERSION = 2;
export const DRAFT_VERSION = 2;
/** Quiet time after the last change before the draft is written. */
export const DRAFT_DEBOUNCE_MS = 1500;
/** How many drafts the welcome screen lists. */
export const DRAFTS_LISTED = 5;
/** Past this much original plus asset data a document gets no recovery copy. */
export const DRAFT_MAX_BYTES = 150 * 1024 * 1024;
/** The owner of drafts made while nobody is signed in (auth off). */
export const LOCAL_OWNER = "local";

export interface DraftAsset {
  blob: Blob;
  kind: AssetKind;
  filename: string;
}

/** The record rewritten on every change. */
export interface StoredDraft {
  key: string;
  version: number;
  owner: string;
  filename: string;
  fileId: string | null;
  doc: EditDocument;
  assets: Record<string, DraftAsset>;
  savedAt: number;
}

/** A stored draft joined with its original file, ready to restore. */
export interface DraftRecord extends StoredDraft {
  file: Blob;
}

export type DraftSaveResult = "saved" | "tooLarge" | "failed" | "unavailable";

export function draftOwner(userId: string | null): string {
  return userId ?? LOCAL_OWNER;
}

/**
 * The document as it may be stored: an encryption password or a certificate
 * password never reaches disk, and neither does the certificate it names.
 */
export function sanitizeDraftDoc(doc: EditDocument): EditDocument {
  if (!doc.export.encrypt && !doc.export.digitalSignature) return doc;
  return { ...doc, export: { ...doc.export, encrypt: null, digitalSignature: null } };
}

export function buildDraftRecord(input: {
  key: string;
  owner: string;
  filename: string;
  fileId: string | null;
  doc: EditDocument;
  assets: Iterable<[string, Pick<ClientAsset, "blob" | "kind" | "filename">]>;
  savedAt: number;
}): StoredDraft {
  const doc = sanitizeDraftDoc(input.doc);
  const used = referencedAssetIds(doc);
  const assets: Record<string, DraftAsset> = {};
  for (const [assetId, asset] of input.assets) {
    if (!used.has(assetId) || asset.kind === "cert") continue;
    assets[assetId] = { blob: asset.blob, kind: asset.kind, filename: asset.filename };
  }
  return {
    key: input.key,
    version: DRAFT_VERSION,
    owner: input.owner,
    filename: input.filename,
    fileId: input.fileId,
    doc,
    assets,
    savedAt: input.savedAt,
  };
}

/** Bytes a draft keeps: the original file plus every asset. */
export function draftBytes(record: Pick<StoredDraft, "assets">, original: Blob): number {
  let total = original.size;
  for (const asset of Object.values(record.assets)) total += asset.blob.size;
  return total;
}

/** Asset ids the draft's document uses but whose bytes the draft lacks. */
export function missingDraftAssets(record: Pick<StoredDraft, "doc" | "assets">): string[] {
  return [...referencedAssetIds(sanitizeDraftDoc(record.doc))].filter(
    (assetId) => !Object.hasOwn(record.assets, assetId),
  );
}

/** A stored value that is a draft record this build can read. */
export function isStoredDraft(value: unknown): value is StoredDraft {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<StoredDraft>;
  return (
    record.version === DRAFT_VERSION &&
    typeof record.key === "string" &&
    typeof record.owner === "string" &&
    typeof record.filename === "string" &&
    typeof record.savedAt === "number" &&
    !!record.doc &&
    Array.isArray(record.doc.pages) &&
    !!record.assets
  );
}

function joined(draft: unknown, original: unknown): DraftRecord | null {
  if (!isStoredDraft(draft)) return null;
  const file = (original as { file?: unknown } | undefined)?.file;
  return file instanceof Blob ? { ...draft, file } : null;
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Two FNV-1a passes with different seeds: an identity key, not a security hash. */
function fnvKey(bytes: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ bytes.length;
  for (const byte of bytes) {
    a = Math.imul(a ^ byte, 0x01000193) >>> 0;
    b = Math.imul(b ^ byte, 0x01000197) >>> 0;
  }
  return `${a.toString(16).padStart(8, "0")}${b.toString(16).padStart(8, "0")}`;
}

/**
 * The hash part of a draft key. SHA-256 where the browser offers it;
 * crypto.subtle exists only in secure contexts, and a self-hosted server on
 * plain http over the LAN is not one, so there it falls back to a
 * non-cryptographic hash.
 */
export async function fileHash(file: Blob): Promise<string> {
  const buffer = await file.arrayBuffer();
  try {
    if (globalThis.crypto?.subtle) {
      return `sha256:${hex(await crypto.subtle.digest("SHA-256", buffer))}`;
    }
  } catch {
    // Fall through to the fallback key.
  }
  return `fnv:${buffer.byteLength}:${fnvKey(new Uint8Array(buffer))}`;
}

/** The draft key of a file for one user. */
export async function draftKey(file: Blob, owner: string): Promise<string> {
  return `${owner}/${await fileHash(file)}`;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const request = indexedDB.open(DRAFT_DB, DB_VERSION);
      request.onupgradeneeded = (event) => {
        const db = request.result;
        // Version 1 kept the file inside each draft; those drafts are dropped.
        if (event.oldVersion < 2 && db.objectStoreNames.contains(DRAFT_STORE)) {
          db.deleteObjectStore(DRAFT_STORE);
        }
        if (!db.objectStoreNames.contains(DRAFT_STORE)) {
          db.createObjectStore(DRAFT_STORE, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(ORIGINAL_STORE)) {
          db.createObjectStore(ORIGINAL_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab upgrading, or logout deleting the database, needs this
        // connection closed; the next call opens a fresh one.
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  void dbPromise.then((db) => {
    if (!db) dbPromise = null;
  });
  return dbPromise;
}

type Stores = { drafts: IDBObjectStore; originals: IDBObjectStore };

/**
 * One transaction over both stores. `body` issues its requests and returns a
 * reader for the outcome, called once the transaction commits. Resolves
 * `unavailable` without a database and `failed` when the transaction does.
 */
async function transact<T>(
  mode: IDBTransactionMode,
  body: (stores: Stores) => () => T,
): Promise<{ ok: true; value: T } | { ok: false; reason: "unavailable" | "failed" }> {
  const db = await openDb().catch(() => null);
  if (!db) return { ok: false, reason: "unavailable" };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([DRAFT_STORE, ORIGINAL_STORE], mode);
      const read = body({
        drafts: tx.objectStore(DRAFT_STORE),
        originals: tx.objectStore(ORIGINAL_STORE),
      });
      tx.oncomplete = () => {
        try {
          resolve({ ok: true, value: read() });
        } catch {
          resolve({ ok: false, reason: "failed" });
        }
      };
      tx.onerror = () => resolve({ ok: false, reason: "failed" });
      tx.onabort = () => resolve({ ok: false, reason: "failed" });
    } catch {
      resolve({ ok: false, reason: "failed" });
    }
  });
}

/**
 * Write a draft. The original file goes in only when its key has none yet:
 * it never changes, and rewriting a large PDF on every edit would be slow.
 */
export async function saveDraft(record: StoredDraft, original: Blob): Promise<DraftSaveResult> {
  if (draftBytes(record, original) > DRAFT_MAX_BYTES) return "tooLarge";
  const result = await transact("readwrite", ({ drafts, originals }) => {
    const existing = originals.getKey(record.key);
    existing.onsuccess = () => {
      if (existing.result === undefined) originals.put({ key: record.key, file: original });
    };
    drafts.put(record);
    return () => undefined;
  });
  return result.ok ? "saved" : result.reason;
}

export async function loadDraft(key: string): Promise<DraftRecord | null> {
  const result = await transact("readonly", ({ drafts, originals }) => {
    const draft = drafts.get(key);
    const original = originals.get(key);
    return () => joined(draft.result, original.result);
  });
  return result.ok ? result.value : null;
}

export async function deleteDraft(key: string): Promise<void> {
  await transact("readwrite", ({ drafts, originals }) => {
    drafts.delete(key);
    originals.delete(key);
    return () => undefined;
  });
}

/** One user's restorable drafts, newest first. */
export async function listDrafts(owner: string, limit = DRAFTS_LISTED): Promise<DraftRecord[]> {
  const result = await transact("readonly", ({ drafts, originals }) => {
    const all = drafts.getAll();
    const files = originals.getAll();
    return () => {
      const byKey = new Map(
        (files.result as Array<{ key: string }>).map((entry) => [entry.key, entry]),
      );
      return (all.result as unknown[])
        .filter((draft): draft is StoredDraft => isStoredDraft(draft) && draft.owner === owner)
        .map((draft) => joined(draft, byKey.get(draft.key)))
        .filter((draft): draft is DraftRecord => draft !== null)
        .sort((a, b) => b.savedAt - a.savedAt)
        .slice(0, limit);
    };
  });
  return result.ok ? result.value : [];
}
