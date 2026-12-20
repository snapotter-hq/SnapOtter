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

/** Runs open-files-bridge.js the way the shell does: called with jobId and file names. */
function runBridge(jobId: string, files: string[]) {
  const fn = new Function(`return (${bridgeJs.trim().replace(/;$/, "")});`)();
  fn(jobId, files);
}

describe("the open-files bridge script", () => {
  beforeEach(() => {
    vi.stubGlobal("DataTransfer", FakeDataTransfer);
    vi.stubGlobal("DragEvent", FakeDragEvent);
    document.body.innerHTML =
      '<section data-testid="home-dropzone"></section><input data-search-input />';
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("fetches the uploaded files and replays a drop on the home dropzone", async () => {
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
        seen.push(type);
        if (type === "drop") dropped = (event as unknown as FakeDragEvent).dataTransfer.files;
      });
    }
    const done = new Promise<void>((resolve) => zone.addEventListener("drop", () => resolve()));

    runBridge("job-1", ["a b.png", "b.pdf"]);
    await done;

    expect(fetched).toEqual(["/api/v1/download/job-1/a%20b.png", "/api/v1/download/job-1/b.pdf"]);
    expect(seen).toEqual(["dragenter", "dragover", "drop"]);
    expect(dropped.map((f) => [f.name, f.type, f.size])).toEqual([
      ["a b.png", "image/png", 9],
      ["b.pdf", "application/pdf", 5],
    ]);
  });

  it("skips a file that failed to download and still drops the rest", async () => {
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
        dropped = (event as unknown as FakeDragEvent).dataTransfer.files;
        resolve();
      }),
    );
    runBridge("job-2", ["gone.png", "kept.png"]);
    await done;
    expect(dropped.map((f) => f.name)).toEqual(["kept.png"]);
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
        zone.addEventListener("drop", (event) =>
          resolve((event as unknown as FakeDragEvent).dataTransfer.files.map((f) => f.name)),
        );
      });
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x", { status: 200, headers: { "content-type": "image/png" } }),
      ),
    );
    runBridge("job-3", ["x.png"]);
    expect(await dropped).toEqual(["x.png"]);
    expect(cleared).toBe(true);
  });

  it("dispatches nothing when every download fails", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const drops = vi.fn();
    document.addEventListener("drop", drops);
    runBridge("job-4", ["gone.png"]);
    await fetchMock.mock.results[0]?.value;
    await Promise.resolve();
    await Promise.resolve();
    expect(drops).not.toHaveBeenCalled();
    document.removeEventListener("drop", drops);
  });
});
