import type { EditDocument } from "@snapotter/shared";
import type { AssetKind } from "./api";
import { type ClientAsset, referencedAssetIds } from "./assets";

/**
 * Unsaved editor work kept in IndexedDB so a crash, a closed tab or an
 * expired session costs nothing. One draft per original file, keyed by a hash
 * of its bytes, holding everything needed to rebuild the session: the file,
 * the edit document and the bytes of every asset it uses.
 *
 * Every IndexedDB call degrades to "no draft" on failure: private windows,
 * blocked storage and quota errors must never break editing.
 */

export const DRAFT_DB = "snapotter-pdf-editor";
export const DRAFT_STORE = "drafts";
const DB_VERSION = 1;
export const DRAFT_VERSION = 1;
/** Quiet time after the last change before the draft is written. */
export const DRAFT_DEBOUNCE_MS = 1500;
/** How many drafts the welcome screen lists. */
export const DRAFTS_LISTED = 5;

export interface DraftAsset {
  blob: Blob;
  kind: AssetKind;
  filename: string;
}

export interface DraftRecord {
  key: string;
  version: number;
  file: Blob;
  filename: string;
  fileId: string | null;
  doc: EditDocument;
  assets: Record<string, DraftAsset>;
  savedAt: number;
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
  file: Blob;
  filename: string;
  fileId: string | null;
  doc: EditDocument;
  assets: Iterable<[string, Pick<ClientAsset, "blob" | "kind" | "filename">]>;
  savedAt: number;
}): DraftRecord {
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
    file: input.file,
    filename: input.filename,
    fileId: input.fileId,
    doc,
    assets,
    savedAt: input.savedAt,
  };
}

/** A stored value that is a draft this build can restore. */
export function isDraftRecord(value: unknown): value is DraftRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<DraftRecord>;
  return (
    record.version === DRAFT_VERSION &&
    typeof record.key === "string" &&
    record.file instanceof Blob &&
    typeof record.filename === "string" &&
    typeof record.savedAt === "number" &&
    !!record.doc &&
    Array.isArray(record.doc.pages) &&
    !!record.assets
  );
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
 * The draft key of a file. SHA-256 where the browser offers it; crypto.subtle
 * exists only in secure contexts, and a self-hosted server on plain http over
 * the LAN is not one, so there the key falls back to a non-cryptographic hash.
 */
export async function draftKey(file: Blob): Promise<string> {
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
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DRAFT_STORE)) {
          request.result.createObjectStore(DRAFT_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        // Another tab upgrading the schema closes this connection; reopen next time.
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

function run<T>(
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore) => IDBRequest | null,
  fallback: T,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve) => {
        if (!db) {
          resolve(fallback);
          return;
        }
        try {
          const tx = db.transaction(DRAFT_STORE, mode);
          const request = body(tx.objectStore(DRAFT_STORE));
          tx.oncomplete = () => resolve(request ? (request.result as T) : fallback);
          tx.onerror = () => resolve(fallback);
          tx.onabort = () => resolve(fallback);
        } catch {
          resolve(fallback);
        }
      }),
    () => fallback,
  );
}

export async function saveDraft(record: DraftRecord): Promise<boolean> {
  const done = await run<IDBValidKey | null>("readwrite", (store) => store.put(record), null);
  return done !== null;
}

export async function loadDraft(key: string): Promise<DraftRecord | null> {
  const value = await run<unknown>("readonly", (store) => store.get(key), null);
  return isDraftRecord(value) ? value : null;
}

export async function deleteDraft(key: string): Promise<void> {
  await run<undefined>("readwrite", (store) => store.delete(key), undefined);
}

/** Restorable drafts, newest first. */
export async function listDrafts(limit = DRAFTS_LISTED): Promise<DraftRecord[]> {
  const values = await run<unknown[]>("readonly", (store) => store.getAll(), []);
  return (Array.isArray(values) ? values : [])
    .filter(isDraftRecord)
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, limit);
}
