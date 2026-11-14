// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const JS = join(__dirname, "../../../apps/desktop/src-tauri/src/js");
const dropBridge = readFileSync(join(JS, "drop-bridge.js"), "utf8");
const pasteBridge = readFileSync(join(JS, "paste-bridge.js"), "utf8");

// jsdom has neither DataTransfer nor the drag and clipboard event inits, so
// these stand in with the parts the bridges and the page's handlers use.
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
class FakeClipboardEvent extends Event {
  clipboardData: FakeDataTransfer | null;
  constructor(type: string, init: EventInit & { clipboardData?: FakeDataTransfer | null } = {}) {
    super(type, init);
    this.clipboardData = init.clipboardData ?? null;
  }
}

/** Runs drop-bridge.js the way the shell does: the expression called with x, y. */
function runDrop(x: number, y: number) {
  const fn = new Function(`return (${dropBridge.trim().replace(/;$/, "")});`)();
  fn(x, y);
}

describe("the Linux drop bridge", () => {
  let clicked: HTMLInputElement[];
  beforeEach(() => {
    vi.stubGlobal("DataTransfer", FakeDataTransfer);
    vi.stubGlobal("DragEvent", FakeDragEvent);
    clicked = [];
    vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (
      this: HTMLInputElement,
    ) {
      clicked.push(this);
    });
    document.body.innerHTML = '<header id="h"></header><section id="zone"></section>';
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Answers the bridge's file chooser like the shell does. */
  function choose(files: File[]) {
    const input = clicked.at(-1);
    if (!input) throw new Error("the bridge opened no chooser");
    Object.defineProperty(input, "files", { value: files });
    input.dispatchEvent(new Event("change"));
  }

  it("opens one multi-file chooser and nothing else", () => {
    runDrop(10, 20);
    expect(clicked).toHaveLength(1);
    expect(clicked[0].type).toBe("file");
    expect(clicked[0].multiple).toBe(true);
    expect(clicked[0].accept).toBe("");
  });

  it("keeps the input attached until the chooser answers, so WebKit can't collect it", () => {
    document.elementFromPoint = () => document.body;
    runDrop(1, 1);
    const input = clicked[0];
    expect(input.isConnected).toBe(true);
    expect(input.hidden).toBe(true);
    choose([new File(["x"], "x.png")]);
    expect(input.isConnected).toBe(false);
    runDrop(1, 1);
    clicked[1].dispatchEvent(new Event("cancel"));
    expect(clicked[1].isConnected).toBe(false);
  });

  it("replays the drop with the chosen files on the element under the point", () => {
    const zone = document.getElementById("zone") as HTMLElement;
    const at = vi.fn((x: number, y: number) => (x === 30 && y === 40 ? zone : null));
    document.elementFromPoint = at;
    const seen: string[] = [];
    let dropped: File[] = [];
    for (const type of ["dragenter", "dragover", "drop"]) {
      document.addEventListener(type, (e) => {
        seen.push(`${type}@${(e.target as HTMLElement).id}`);
        if (type === "drop") dropped = (e as unknown as FakeDragEvent).dataTransfer.files;
      });
    }
    runDrop(30, 40);
    const a = new File(["a"], "a.png", { type: "image/png" });
    const b = new File(["bb"], "b.jpg", { type: "image/jpeg" });
    choose([a, b]);
    expect(at).toHaveBeenCalledWith(30, 40);
    expect(seen).toEqual(["dragenter@zone", "dragover@zone", "drop@zone"]);
    expect(dropped).toEqual([a, b]);
  });

  it("falls back to the body when nothing is under the point", () => {
    document.elementFromPoint = () => null;
    const targets: EventTarget[] = [];
    document.addEventListener("drop", (e) => targets.push(e.target as EventTarget));
    runDrop(5, 5);
    choose([new File(["x"], "x.png")]);
    expect(targets).toEqual([document.body]);
  });

  it("dispatches nothing when the chooser came back empty", () => {
    document.elementFromPoint = () => document.body;
    const drops = vi.fn();
    document.addEventListener("drop", drops);
    runDrop(5, 5);
    choose([]);
    expect(drops).not.toHaveBeenCalled();
  });
});

describe("the Linux paste bridge", () => {
  let read: ReturnType<typeof vi.fn>;
  let installed = false;
  beforeEach(() => {
    vi.stubGlobal("DataTransfer", FakeDataTransfer);
    vi.stubGlobal("ClipboardEvent", FakeClipboardEvent);
    read = vi.fn();
    Object.defineProperty(navigator, "clipboard", { value: { read }, configurable: true });
    // One install per document, as an initialization script runs once.
    if (!installed) {
      new Function(pasteBridge)();
      installed = true;
    }
    document.body.innerHTML = '<main id="m"></main>';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function paste(target: EventTarget, data: FakeDataTransfer | null) {
    target.dispatchEvent(new FakeClipboardEvent("paste", { bubbles: true, clipboardData: data }));
  }
  const image = (type: string, body = "png-bytes") => ({
    types: ["text/html", type],
    getType: vi.fn(async () => new Blob([body], { type })),
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it("re-fires an empty paste with the clipboard's image as a file", async () => {
    read.mockResolvedValue([image("image/png")]);
    const main = document.getElementById("m") as HTMLElement;
    const seen: { target: string; files: File[] }[] = [];
    const onPaste = (e: Event) => {
      const files = (e as FakeClipboardEvent).clipboardData?.files ?? [];
      seen.push({ target: (e.target as HTMLElement).id, files: [...files] });
    };
    document.addEventListener("paste", onPaste);
    paste(main, new FakeDataTransfer());
    await settle();
    document.removeEventListener("paste", onPaste);
    expect(read).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(2);
    expect(seen[0].files).toEqual([]);
    expect(seen[1].target).toBe("m");
    expect(seen[1].files).toHaveLength(1);
    expect(seen[1].files[0].name).toBe("image.png");
    expect(seen[1].files[0].type).toBe("image/png");
    expect(await seen[1].files[0].text()).toBe("png-bytes");
  });

  it("names a JPEG by its type", async () => {
    read.mockResolvedValue([image("image/jpeg")]);
    let name = "";
    const onPaste = (e: Event) => {
      const f = (e as FakeClipboardEvent).clipboardData?.files[0];
      if (f) name = f.name;
    };
    document.addEventListener("paste", onPaste);
    paste(document.body, new FakeDataTransfer());
    await settle();
    document.removeEventListener("paste", onPaste);
    expect(name).toBe("image.jpeg");
  });

  it("leaves a paste that already carries data alone", async () => {
    const withText = new FakeDataTransfer();
    Object.defineProperty(withText, "types", { value: ["text/plain"] });
    paste(document.body, withText);
    paste(document.body, null);
    await settle();
    expect(read).not.toHaveBeenCalled();
  });

  it("does not re-fire its own paste or one without an image", async () => {
    read.mockResolvedValue([{ types: ["text/plain"], getType: vi.fn() }]);
    const pastes = vi.fn();
    document.addEventListener("paste", pastes);
    paste(document.body, new FakeDataTransfer());
    await settle();
    document.removeEventListener("paste", pastes);
    expect(read).toHaveBeenCalledTimes(1);
    expect(pastes).toHaveBeenCalledTimes(1);
  });

  it("swallows a refused clipboard read", async () => {
    read.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    const pastes = vi.fn();
    document.addEventListener("paste", pastes);
    paste(document.body, new FakeDataTransfer());
    await settle();
    document.removeEventListener("paste", pastes);
    expect(pastes).toHaveBeenCalledTimes(1);
  });
});
