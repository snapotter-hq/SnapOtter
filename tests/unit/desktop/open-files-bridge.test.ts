// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridgeJs = readFileSync(
  join(__dirname, "../../../apps/desktop/src-tauri/src/js/open-files-bridge.js"),
  "utf8",
);

class FakeDataTransfer {
  files: File[] = [];
  items = { add: (file: File) => this.files.push(file) };
  get types() {
    return this.files.length ? ["Files"] : [];
  }
}
class FakeDragEvent extends MouseEvent {
  dataTransfer: FakeDataTransfer;
  constructor(type: string, init: MouseEventInit & { dataTransfer: FakeDataTransfer }) {
    super(type, init);
    this.dataTransfer = init.dataTransfer;
  }
}

const MARKER = "snapotter-open-test";
const DROP_RESULT_PROPERTY = "snapotterOpenDropResult";

function markDropResult(event: Event, result: "accepted" | "rejected") {
  (event as unknown as Record<string, unknown>)[DROP_RESULT_PROPERTY] = result;
}

/** What a page does with files it takes: it lists them. */
function listFiles(zone: Element, event: Event) {
  const files = (event as unknown as FakeDragEvent).dataTransfer.files;
  zone.replaceChildren(
    ...files.map((file) => {
      const row = document.createElement("span");
      row.textContent = file.name;
      return row;
    }),
  );
}

const settled = () => vi.waitFor(() => expect(hash()).not.toBe(""));

function runBridge(
  files: { jobId: string; name: string }[],
  message = "Couldn't open the file",
  marker = MARKER,
) {
  const fn = new Function(`return (${bridgeJs.trim().replace(/;$/, "")});`)();
  fn(files, message, marker);
}

function waitForBanner(): Promise<HTMLElement> {
  return new Promise((resolve) => {
    const existing = document.getElementById("snapotter-open-error");
    if (existing) {
      resolve(existing);
      return;
    }
    const observer = new MutationObserver(() => {
      const box = document.getElementById("snapotter-open-error");
      if (box) {
        observer.disconnect();
        resolve(box);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

const hash = () => decodeURIComponent(window.location.hash.slice(1));

describe("the open-files bridge script", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    vi.stubGlobal("DataTransfer", FakeDataTransfer);
    vi.stubGlobal("DragEvent", FakeDragEvent);
    document.body.innerHTML =
      '<section data-testid="home-dropzone"></section><input data-search-input />';
  });
  afterEach(() => {
    document.head.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("fetches the uploaded files, replays a drop and signals completion", async () => {
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        fetched.push(url);
        if (url.endsWith("/a%20b.png")) {
          return new Response("png-bytes", {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        if (url.endsWith("/b.pdf")) {
          return new Response("%PDF-", {
            status: 200,
            headers: { "content-type": "application/pdf" },
          });
        }
        return new Response(null, { status: 404 });
      }),
    );
    const zone = document.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
    let dropped: File[] = [];
    const seen: string[] = [];
    for (const type of ["dragenter", "dragover", "drop"]) {
      zone.addEventListener(type, (event) => {
        if (type === "drop") {
          event.preventDefault();
          markDropResult(event, "accepted");
          listFiles(zone, event);
        }
        seen.push(type);
        if (type === "drop") dropped = (event as unknown as FakeDragEvent).dataTransfer.files;
      });
    }
    const done = new Promise<void>((resolve) => zone.addEventListener("drop", () => resolve()));

    runBridge([
      { jobId: "job-1", name: "a b.png" },
      { jobId: "job-2", name: "b.pdf" },
    ]);
    await done;
    await settled();

    expect(fetched).toEqual(["/api/v1/download/job-1/a%20b.png", "/api/v1/download/job-2/b.pdf"]);
    expect(seen).toEqual(["dragenter", "dragover", "drop"]);
    expect(dropped.map((f) => [f.name, f.type, f.size])).toEqual([
      ["a b.png", "image/png", 9],
      ["b.pdf", "application/pdf", 5],
    ]);
    expect(hash()).toBe(`${MARKER}-ok`);
    expect(document.getElementById("snapotter-open-error")).toBeNull();
  });

  it("skips a file that failed to download, drops the rest and reports the failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (String(input).endsWith("/gone.png")) return new Response(null, { status: 404 });
        return new Response("ok", { status: 200, headers: { "content-type": "image/png" } });
      }),
    );
    const zone = document.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
    let dropped: File[] = [];
    const done = new Promise<void>((resolve) =>
      zone.addEventListener("drop", (event) => {
        event.preventDefault();
        markDropResult(event, "accepted");
        listFiles(zone, event);
        dropped = (event as unknown as FakeDragEvent).dataTransfer.files;
        resolve();
      }),
    );
    runBridge(
      [
        { jobId: "job-2", name: "gone.png" },
        { jobId: "job-2", name: "kept.png" },
      ],
      "Could not open",
    );
    await done;
    await settled();
    expect(dropped.map((f) => f.name)).toEqual(["kept.png"]);
    expect(hash()).toBe(`${MARKER}-ok`);
    const banner = await waitForBanner();
    expect(banner.textContent).toBe("Could not open");
    expect(banner.getAttribute("role")).toBe("alert");
  });

  it("targets a page-level drop container when no dropzone is mounted", async () => {
    document.body.innerHTML =
      '<main id="main-content"><div id="page-drop" class="flex h-full w-full"></div></main>';
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    let dropped: File[] = [];
    let bubbles = false;
    const done = new Promise<void>((resolve) => {
      const main = document.getElementById("main-content") as HTMLElement;
      main.addEventListener("drop", (event) => {
        event.preventDefault();
        markDropResult(event, "accepted");
        bubbles = event.bubbles;
        dropped = (event as unknown as FakeDragEvent).dataTransfer.files;
        resolve();
      });
    });
    runBridge([{ jobId: "job-3", name: "x.png" }]);
    await done;
    await settled();
    expect(bubbles).toBe(true);
    expect(dropped.map((f) => f.name)).toEqual(["x.png"]);
    expect(hash()).toBe(`${MARKER}-ok`);
  });

  it("does not claim success when a matching container has no drop handler", async () => {
    document.body.innerHTML =
      '<main id="main-content"><div id="shell" class="flex h-full w-full"></div></main>';
    vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) => {
      if (ms < 1000) fn();
      return 0;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    const drops = vi.fn();
    document.getElementById("shell")?.addEventListener("drop", drops);
    const banner = waitForBanner();
    runBridge([{ jobId: "job-6", name: "x.png" }], "Couldn't open the file");
    const box = await banner;
    expect(box.textContent).toBe("Couldn't open the file");
    expect(drops).toHaveBeenCalled();
    expect(hash()).toBe(`${MARKER}-error`);
  });

  it("clears a home search and waits for the dropzone to mount", async () => {
    document.body.innerHTML =
      '<section id="app"></section><input data-search-input value="resize" />';
    const input = document.querySelector("[data-search-input]") as HTMLInputElement;
    let cleared = false;
    const dropped = new Promise<string[]>((resolve) => {
      input.addEventListener("input", () => {
        cleared = true;
        input.value = "";
        const app = document.getElementById("app");
        if (!app) return;
        app.innerHTML = '<section data-testid="home-dropzone"></section>';
        const zone = app.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
        zone.addEventListener("drop", (event) => {
          event.preventDefault();
          markDropResult(event, "accepted");
          listFiles(zone, event);
          resolve((event as unknown as FakeDragEvent).dataTransfer.files.map((f) => f.name));
        });
      });
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    runBridge([{ jobId: "job-4", name: "x.png" }]);
    expect(await dropped).toEqual(["x.png"]);
    await settled();
    expect(cleared).toBe(true);
  });

  it("shows the shell's error when every download fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 404 })),
    );
    const banner = waitForBanner();
    runBridge([{ jobId: "job-5", name: "gone.png" }], "Couldn't open the file");
    const box = await banner;
    expect(box.textContent).toBe("Couldn't open the file");
    expect(box.getAttribute("role")).toBe("alert");
    expect(hash()).toBe(`${MARKER}-error`);
  });

  it("does not treat preventDefault without an acceptance signal as success on a page that marks drops", async () => {
    document.head.innerHTML = '<meta name="snapotter-drop-result" content="1" />';
    vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) => {
      if (ms < 1000) fn();
      return 0;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    const zone = document.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
    let drops = 0;
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      drops += 1;
    });
    const banner = waitForBanner();
    runBridge([{ jobId: "job-7", name: "x.png" }], "Couldn't open the file");
    const box = await banner;
    expect(box.textContent).toBe("Couldn't open the file");
    expect(drops).toBeGreaterThan(0);
    expect(hash()).toBe(`${MARKER}-error`);
  });

  it("drops the files again when the page took them and then lost them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    const zone = document.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
    let drops = 0;
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      markDropResult(event, "accepted");
      drops += 1;
      if (drops > 1) listFiles(zone, event);
    });
    runBridge([{ jobId: "job-9", name: "x.png" }]);
    await settled();
    expect(drops).toBe(2);
    expect(hash()).toBe(`${MARKER}-ok`);
    expect(document.getElementById("snapotter-open-error")).toBeNull();
  });

  it("reports an error, after a few drops only, when the page never keeps the files", async () => {
    const realSetTimeout = globalThis.setTimeout;
    vi.stubGlobal("setTimeout", (fn: () => void, ms = 0) =>
      realSetTimeout(fn, ms === 100 ? 0 : ms),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    const zone = document.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
    let drops = 0;
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      markDropResult(event, "accepted");
      drops += 1;
    });
    const banner = waitForBanner();
    runBridge([{ jobId: "job-10", name: "x.png" }], "Couldn't open the file");
    expect((await banner).textContent).toBe("Couldn't open the file");
    expect(drops).toBe(5);
    expect(hash()).toBe(`${MARKER}-error`);
  });

  it("shows the error immediately when a page handler marks the drop rejected", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    const zone = document.querySelector('[data-testid="home-dropzone"]') as HTMLElement;
    let drops = 0;
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      drops += 1;
      markDropResult(event, "rejected");
    });
    const banner = waitForBanner();
    runBridge([{ jobId: "job-8", name: "x.png" }], "Can't take this file right now");
    const box = await banner;
    expect(box.textContent).toBe("Can't take this file right now");
    expect(drops).toBe(1);
    expect(hash()).toBe(`${MARKER}-error`);
  });

  it("reports an error instead of silently accepting an empty DataTransfer", async () => {
    class EmptyDataTransfer {
      files: File[] = [];
      items = { add: () => {} };
      get types() {
        return [];
      }
    }
    vi.stubGlobal("DataTransfer", EmptyDataTransfer);
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    const dropListener = vi.fn();
    document.addEventListener("drop", dropListener);
    const banner = waitForBanner();
    runBridge([{ jobId: "job-6", name: "x.png" }], "Couldn't open the file");
    const box = await banner;
    expect(box.textContent).toBe("Couldn't open the file");
    expect(dropListener).not.toHaveBeenCalled();
    expect(hash()).toBe(`${MARKER}-error`);
    document.removeEventListener("drop", dropListener);
  });
});
