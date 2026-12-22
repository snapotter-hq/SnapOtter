import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { createSession, PdfEditorError } from "./api";

/**
 * What a new session can be built from when the server forgets the open one
 * (idle sweep, server restart). `bytes` reads the PDF the editor is showing:
 * the picked file, or for an encrypted input the decrypted copy pdf.js holds,
 * so recovery never needs the password again.
 */
export interface RecoverySource {
  filename: string;
  fileId: string | null;
  bytes: () => Promise<Blob>;
}

let source: RecoverySource | null = null;
let inflight: Promise<string> | null = null;

export function setRecoverySource(next: RecoverySource | null): void {
  source = next;
  inflight = null;
}

export function isSessionGone(err: unknown): boolean {
  return err instanceof PdfEditorError && err.code === "SESSION_NOT_FOUND";
}

/**
 * Create a replacement session and point the store at it. Single-flight: two
 * calls failing at once share one new session. Assets go up again lazily, at
 * the next save (ensureAssetsUploaded), because the registry tracks which
 * session each upload belongs to.
 */
export function recoverSession(): Promise<string> {
  if (inflight) return inflight;
  const from = source;
  if (!from) return Promise.reject(new PdfEditorError("SESSION_NOT_FOUND", 404));
  const run = (async () => {
    const blob = await from.bytes();
    const file = new File([blob], from.filename, { type: "application/pdf" });
    const created = await createSession(file, from.fileId ? { fileId: from.fileId } : {});
    // The document may have been closed or replaced while this ran.
    if (source !== from) throw new PdfEditorError("SESSION_NOT_FOUND", 404);
    usePdfEditorStore.getState().setSessionId(created.sessionId);
    return created.sessionId;
  })();
  inflight = run;
  run.then(
    () => {
      if (inflight === run) inflight = null;
    },
    () => {
      if (inflight === run) inflight = null;
    },
  );
  return run;
}

/**
 * Run a call against the open session; when the server says the session is
 * gone, recreate it once and run the call again on the new one.
 */
export async function withSessionRecovery<T>(call: (sessionId: string) => Promise<T>): Promise<T> {
  const sessionId = usePdfEditorStore.getState().session?.id;
  if (!sessionId) throw new PdfEditorError("SESSION_NOT_FOUND", 404);
  try {
    return await call(sessionId);
  } catch (err) {
    if (!isSessionGone(err)) throw err;
    return call(await recoverSession());
  }
}
