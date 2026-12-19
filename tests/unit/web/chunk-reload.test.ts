// @vitest-environment jsdom

/**
 * Regression coverage for Sentry WEB-8/WEB-5/WEB-S/WEB-1: after a container
 * update, an open tab's next lazy route import requests a chunk hash that no
 * longer exists, the import rejects, and the app is dead until the user
 * reloads by hand. Vite reports exactly this as a window "vite:preloadError"
 * event; the handler reloads once, with a guard so a genuinely broken server
 * cannot cause a reload loop.
 *
 * Firefox and Safari also reject in-flight imports when the page starts
 * navigating away, which fires the same event. Reloading then reloaded the
 * page being left and cancelled the navigation (#912), so failures that
 * follow a beforeunload are left alone.
 */

import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  CHUNK_RELOAD_GUARD_KEY,
  CHUNK_RELOAD_GUARD_MS,
  installChunkReloadHandler,
  isAbortedByLeaving,
  isChunkLoadFailure,
  isReloadingFor,
  LEAVING_WINDOW_MS,
  quietImport,
} from "@/lib/chunk-reload";

function fireChunkErrorWith(payload: unknown): Event {
  const event = Object.assign(new Event("vite:preloadError", { cancelable: true }), { payload });
  window.dispatchEvent(event);
  return event;
}

function fireChunkError(): Event {
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

function startLeaving(): void {
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

describe("installChunkReloadHandler", () => {
  let reload: Mock<() => void>;
  let uninstall: () => void;

  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-18T12:00:00Z"));
    reload = vi.fn();
    uninstall = installChunkReloadHandler(reload);
  });

  afterEach(() => {
    uninstall();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it("reloads once on a chunk preload error and lets Vite rethrow it", () => {
    const stale = new TypeError("Failed to fetch dynamically imported module: /assets/a.js");
    const event = fireChunkErrorWith(stale);

    expect(reload).toHaveBeenCalledTimes(1);
    // preventDefault would make Vite resolve the import with undefined, and
    // React's lazy() then crashed on "reading 'default'" (WEB-2P, #4668).
    expect(event.defaultPrevented).toBe(false);
    expect(isReloadingFor(stale)).toBe(true);
  });

  it("does not mark an error it left to the boundary as reloading", () => {
    fireChunkError();
    const second = new TypeError("Importing a module script failed.");
    fireChunkErrorWith(second);

    expect(reload).toHaveBeenCalledTimes(1);
    expect(isReloadingFor(second)).toBe(false);
  });

  describe("isChunkLoadFailure (#4668)", () => {
    it.each([
      "Failed to fetch dynamically imported module: /assets/tool-page-x.js",
      "error loading dynamically imported module: /assets/tool-page-x.js",
      "Importing a module script failed.",
      "Unable to preload CSS for /assets/tool-page-x.css",
    ])("recognises the load failure %s", (message) => {
      const error = new TypeError(message);
      fireChunkErrorWith(error);
      expect(isChunkLoadFailure(error)).toBe(true);
    });

    it("recognises one raised while a quiet import is in flight or the page is leaving", async () => {
      const quiet = new TypeError("Importing a module script failed.");
      await quietImport(async () => {
        fireChunkErrorWith(quiet);
      });
      startLeaving();
      const leaving = new TypeError("Importing a module script failed.");
      fireChunkErrorWith(leaving);

      expect(isChunkLoadFailure(quiet)).toBe(true);
      expect(isChunkLoadFailure(leaving)).toBe(true);
    });

    it("does not count a module that loaded and then threw while evaluating", () => {
      const evaluation = new ReferenceError("Iterator is not defined");
      fireChunkErrorWith(evaluation);
      expect(isChunkLoadFailure(evaluation)).toBe(false);
    });

    it("does not count the same message when Vite never reported it", () => {
      expect(isChunkLoadFailure(new TypeError("Importing a module script failed."))).toBe(false);
      expect(isChunkLoadFailure("Importing a module script failed.")).toBe(false);
    });
  });

  it("does not reload again within the guard window (broken server, not an update)", () => {
    fireChunkError();
    vi.advanceTimersByTime(1000);
    const second = fireChunkError();

    expect(reload).toHaveBeenCalledTimes(1);
    // The second failure is left to propagate so the error boundary shows.
    expect(second.defaultPrevented).toBe(false);
  });

  it("reloads again after the guard window has passed (a later, separate update)", () => {
    fireChunkError();
    vi.advanceTimersByTime(CHUNK_RELOAD_GUARD_MS + 1000);
    fireChunkError();

    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("persists the guard across the reload via sessionStorage", () => {
    fireChunkError();
    expect(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).not.toBeNull();

    // Simulate the post-reload page: a fresh handler, same sessionStorage.
    uninstall();
    const reloadAfter = vi.fn();
    uninstall = installChunkReloadHandler(reloadAfter);
    fireChunkError();

    expect(reloadAfter).not.toHaveBeenCalled();
  });

  it("still reloads when sessionStorage is unavailable (Safari private mode)", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });

    fireChunkError();
    expect(reload).toHaveBeenCalledTimes(1);

    setItem.mockRestore();
    getItem.mockRestore();
  });

  describe("isAbortedByLeaving (#1480)", () => {
    it("recognises exactly the error it left alone while leaving", () => {
      startLeaving();
      const aborted = new TypeError("error loading dynamically imported module: /assets/a.js");
      fireChunkErrorWith(aborted);

      expect(isAbortedByLeaving(aborted)).toBe(true);
      // Same message, different object: a real failure elsewhere still counts.
      expect(isAbortedByLeaving(new TypeError(aborted.message))).toBe(false);
    });

    it("does not mark an error the handler reloaded for", () => {
      const stale = new TypeError("Importing a module script failed.");
      fireChunkErrorWith(stale);

      expect(reload).toHaveBeenCalledTimes(1);
      expect(isAbortedByLeaving(stale)).toBe(false);
    });

    it("ignores payloads that are not objects", () => {
      startLeaving();
      expect(() => fireChunkErrorWith("string payload")).not.toThrow();
      expect(() => fireChunkErrorWith(undefined)).not.toThrow();

      expect(isAbortedByLeaving("string payload")).toBe(false);
      expect(isAbortedByLeaving(undefined)).toBe(false);
      expect(isAbortedByLeaving(null)).toBe(false);
    });
  });

  describe("while the page is being left (#912)", () => {
    it("does not reload, which would cancel the navigation", () => {
      startLeaving();
      vi.advanceTimersByTime(200);
      const event = fireChunkError();

      expect(reload).not.toHaveBeenCalled();
      // Left unhandled: if the navigation was cancelled after all, the
      // boundary shows the real chunk error, not an undefined module.
      expect(event.defaultPrevented).toBe(false);
      // Nothing reloaded, so a real deploy afterwards still gets its reload.
      expect(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
    });

    it("reloads again once the leaving window has passed (the leave was cancelled)", () => {
      startLeaving();
      vi.advanceTimersByTime(LEAVING_WINDOW_MS + 1);
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("reloads again after the page comes back from the back/forward cache", () => {
      startLeaving();
      vi.advanceTimersByTime(500);
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("keeps leaving through a pageshow that is not a back/forward restore", () => {
      // A slow first load can still fire load/pageshow while being left.
      startLeaving();
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
      fireChunkError();

      expect(reload).not.toHaveBeenCalled();
    });

    it("removes every listener it added once uninstalled", () => {
      const remove = vi.spyOn(window, "removeEventListener");
      uninstall();

      const removed = remove.mock.calls.map(([type]) => type);
      expect(removed).toEqual(
        expect.arrayContaining(["beforeunload", "blur", "focus", "pageshow", "vite:preloadError"]),
      );
      remove.mockRestore();
      uninstall = installChunkReloadHandler(reload);
    });
  });

  describe("a leave from Safari's own UI (#1710)", () => {
    // iOS Safari fires neither beforeunload nor navigate for address-bar
    // navigations. Tapping the address bar blurs the page before the browser
    // aborts an in-flight import, which is the only earlier signal available
    // there.
    it("does not reload after the page loses focus to browser UI", () => {
      window.dispatchEvent(new Event("blur"));
      const aborted = new TypeError("Importing a module script failed.");
      fireChunkErrorWith(aborted);

      expect(reload).not.toHaveBeenCalled();
      expect(isAbortedByLeaving(aborted)).toBe(true);
    });

    it("reloads again after focus returns because the browser UI was dismissed", () => {
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("keeps a beforeunload leave when focus comes back", () => {
      startLeaving();
      window.dispatchEvent(new Event("focus"));
      fireChunkError();

      expect(reload).not.toHaveBeenCalled();
    });

    it("reloads again once the leaving window has passed following a blur", () => {
      window.dispatchEvent(new Event("blur"));
      vi.advanceTimersByTime(LEAVING_WINDOW_MS + 1);
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });
  });

  describe("a leave announced only by the Navigation API (#1479)", () => {
    // iOS Safari never fires beforeunload, so on iPhone and iPad the handler
    // used to reload and cancel the navigation. Verified in the iOS 27
    // Simulator: `navigate` does fire, with a cross-document destination,
    // before the import is aborted.
    let navigation: EventTarget;

    function navigate(init: {
      sameDocument: boolean;
      downloadRequest?: string | null;
      url?: string;
    }): void {
      const event = Object.assign(new Event("navigate"), {
        destination: {
          sameDocument: init.sameDocument,
          url: init.url ?? "https://snapotter.example/logout",
        },
        downloadRequest: init.downloadRequest ?? null,
      });
      navigation.dispatchEvent(event);
    }

    beforeEach(() => {
      uninstall();
      navigation = new EventTarget();
      Object.defineProperty(window, "navigation", { value: navigation, configurable: true });
      uninstall = installChunkReloadHandler(reload);
    });

    afterEach(() => {
      Reflect.deleteProperty(window, "navigation");
    });

    it("does not reload after a cross-document navigation starts", () => {
      navigate({ sameDocument: false });
      vi.advanceTimersByTime(200);
      const event = fireChunkError();

      expect(reload).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it("still reloads after an in-app (same-document) navigation", () => {
      // React Router's pushState navigations fire `navigate` too; the page
      // stays, so a chunk failure there is a real one.
      navigate({ sameDocument: true });
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("still reloads after a download, which does not leave the page", () => {
      navigate({ sameDocument: false, downloadRequest: "result.zip" });
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("still reloads after a bare <a download>, whose downloadRequest is an empty string", () => {
      // ResultDownloadLink renders download="" (download={name ?? true}).
      navigate({ sameDocument: false, downloadRequest: "" });
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("still reloads after a mailto: link, which hands off to another app", () => {
      // Chromium fires a cross-document navigate for mailto: while the page
      // stays put (checked in Chromium 1.61's build; Firefox and WebKit don't).
      navigate({ sameDocument: false, url: "mailto:contact@snapotter.com" });
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("reloads again once the leaving window has passed", () => {
      navigate({ sameDocument: false });
      vi.advanceTimersByTime(LEAVING_WINDOW_MS + 1);
      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("stops listening to the Navigation API once uninstalled", () => {
      const remove = vi.spyOn(navigation, "removeEventListener");
      uninstall();

      expect(remove).toHaveBeenCalledWith("navigate", expect.any(Function));
      remove.mockRestore();
      uninstall = installChunkReloadHandler(reload);
    });
  });
  describe("quietImport", () => {
    // Vite fires vite:preloadError before the importer's catch runs, so the
    // event is dispatched from inside the loader, like the real thing.
    const failingImport = (payload: Error) => () =>
      new Promise<never>((_, reject) => {
        fireChunkErrorWith(payload);
        reject(payload);
      });

    it("does not reload or swallow a failure raised while the import is in flight (#1680)", async () => {
      const error = new Error("Failed to fetch dynamically imported module");
      let event: Event | undefined;
      const load = () =>
        new Promise<never>((_, reject) => {
          event = fireChunkErrorWith(error);
          reject(error);
        });

      await expect(quietImport(load)).rejects.toBe(error);

      expect(reload).not.toHaveBeenCalled();
      expect(event?.defaultPrevented).toBe(false);
      expect(sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
    });

    it("resolves with the module when the import succeeds", async () => {
      await expect(quietImport(async () => 42)).resolves.toBe(42);
    });

    it("reloads again for a route chunk once the quiet import has settled", async () => {
      await expect(quietImport(failingImport(new Error("gone")))).rejects.toThrow("gone");

      fireChunkError();

      expect(reload).toHaveBeenCalledTimes(1);
    });
  });
});
