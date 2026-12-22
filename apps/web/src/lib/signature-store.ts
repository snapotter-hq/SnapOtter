import { safeRandomUUID } from "@/lib/uuid";

export interface SavedSignature {
  id: string;
  dataUrl: string;
  createdAt: number;
}

export const MAX_SIGNATURES = 10;
const KEY = "snapotter.signatures.v1";

function isSavedSignature(value: unknown): value is SavedSignature {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.dataUrl === "string" &&
    typeof record.createdAt === "number" &&
    Number.isFinite(record.createdAt)
  );
}

function read(): SavedSignature[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every(isSavedSignature)) {
      return [];
    }
    return parsed;
  } catch {
    return [];
  }
}

function write(list: SavedSignature[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false; // QuotaExceededError -> caller falls back to session-only
  }
}

export function listSignatures(): SavedSignature[] {
  return read().sort((a, b) => b.createdAt - a.createdAt);
}

export function addSignature(dataUrl: string): SavedSignature {
  const sig: SavedSignature = {
    id: safeRandomUUID(),
    dataUrl,
    createdAt: Date.now(),
  };
  const list = [...read(), sig].slice(-MAX_SIGNATURES); // keep newest MAX
  write(list);
  return sig;
}

export function deleteSignature(id: string): void {
  write(read().filter((s) => s.id !== id));
}

/*
 * Saved initials, kept apart from full signatures so the editor's Initials
 * stamp can place them without asking each time.
 */
const INITIALS_KEY = "snapotter.initials.v1";

function readInitials(): SavedSignature[] {
  try {
    const raw = localStorage.getItem(INITIALS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every(isSavedSignature) ? parsed : [];
  } catch {
    return [];
  }
}

/** Saved initials, newest first. */
export function listInitials(): SavedSignature[] {
  return readInitials().sort((a, b) => b.createdAt - a.createdAt);
}

/** The newest saved initials, or null when none were saved. */
export function latestInitials(): SavedSignature | null {
  return listInitials()[0] ?? null;
}

export function deleteInitials(id: string): void {
  try {
    localStorage.setItem(
      INITIALS_KEY,
      JSON.stringify(readInitials().filter((initials) => initials.id !== id)),
    );
  } catch {
    // Storage blocked: nothing was kept to delete.
  }
}

export function saveInitials(dataUrl: string): SavedSignature {
  const initials: SavedSignature = { id: safeRandomUUID(), dataUrl, createdAt: Date.now() };
  try {
    localStorage.setItem(INITIALS_KEY, JSON.stringify([...readInitials(), initials].slice(-3)));
  } catch {
    // Storage full or blocked: the initials still go on the page this once.
  }
  return initials;
}
