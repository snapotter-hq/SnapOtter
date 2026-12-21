/**
 * The PDF editor's draft database, named apart from the draft code so the
 * logout path can wipe it without loading the editor.
 */
export const DRAFT_DB = "snapotter-pdf-editor";

/**
 * Delete every stored draft on this device. Drafts hold users' documents,
 * so signing out leaves none behind for the next person at this browser.
 * Never throws: storage that refuses has nothing to delete.
 */
export function clearDraftStorage(): Promise<void> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") {
        resolve();
        return;
      }
      const request = indexedDB.deleteDatabase(DRAFT_DB);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      // Another tab holding the database open: it closes on versionchange,
      // and the delete completes once it has.
      request.onblocked = () => {};
    } catch {
      resolve();
    }
  });
}
