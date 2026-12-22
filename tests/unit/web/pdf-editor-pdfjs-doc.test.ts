// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => {
  class PasswordException extends Error {
    constructor(
      message: string,
      readonly code: number,
    ) {
      super(message);
    }
  }
  class RenderingCancelledException extends Error {}
  return {
    PasswordException,
    RenderingCancelledException,
    getDocument: vi.fn(),
    TextLayer: vi.fn(),
  };
});

vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  PasswordException: pdf.PasswordException,
  RenderingCancelledException: pdf.RenderingCancelledException,
  PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
  AnnotationMode: { DISABLE: 0 },
  getDocument: pdf.getDocument,
  TextLayer: pdf.TextLayer,
}));

import {
  containRect,
  createTextLayer,
  imagePageLayout,
  LOW_MEMORY_CANVAS_PIXELS,
  loadPdf,
  MAX_CANVAS_PIXELS,
  maxCanvasPixels,
  renderImagePage,
  renderPage,
  renderRatio,
  renderThumbnail,
} from "../../../apps/web/src/lib/pdf-editor/pdfjs-doc";

function fakePage(width = 612, height = 792) {
  let cancel = vi.fn();
  const render = vi.fn((_params?: unknown): Record<string, unknown> => {
    let resolve!: () => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    cancel = vi.fn(() => reject(new pdf.RenderingCancelledException("c")));
    return { promise, cancel: () => cancel(), resolve };
  });
  const page = {
    getViewport: vi.fn(({ scale }: { scale: number }) => ({
      width: width * scale,
      height: height * scale,
      scale,
    })),
    render,
    streamTextContent: vi.fn(() => "stream"),
    cleanup: vi.fn(),
  };
  return { page: page as never, render, getCancel: () => cancel };
}

describe("canvas budget", () => {
  it("halves the budget on 4 GB devices or less", () => {
    expect(maxCanvasPixels(undefined)).toBe(MAX_CANVAS_PIXELS);
    expect(maxCanvasPixels(8)).toBe(MAX_CANVAS_PIXELS);
    expect(maxCanvasPixels(4)).toBe(LOW_MEMORY_CANVAS_PIXELS);
    expect(maxCanvasPixels(2)).toBe(LOW_MEMORY_CANVAS_PIXELS);
  });

  it("keeps the screen ratio when the page fits", () => {
    expect(renderRatio(612, 792, 2, MAX_CANVAS_PIXELS)).toBe(2);
    expect(renderRatio(612, 792, 0.5, MAX_CANVAS_PIXELS)).toBe(1);
  });

  it("lowers the ratio below 1 for a huge page", () => {
    const ratio = renderRatio(8000, 8000, 2, MAX_CANVAS_PIXELS);
    expect(ratio).toBeLessThan(1);
    expect(8000 * ratio * 8000 * ratio).toBeLessThanOrEqual(MAX_CANVAS_PIXELS);
    expect(8000 * ratio * 8000 * ratio).toBeGreaterThan(MAX_CANVAS_PIXELS * 0.99);
  });

  it("handles an empty page", () => {
    expect(renderRatio(0, 0, 2)).toBe(2);
  });
});

describe("renderPage", () => {
  it("sizes the canvas to the capped backing store and CSS-scales it", async () => {
    const { page, render } = fakePage(8000, 8000);
    render.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });
    const canvas = document.createElement("canvas");
    const out = await renderPage(page, {
      scale: 1,
      canvas,
      devicePixelRatio: 2,
      maxPixels: 1_000_000,
    });
    expect(out.ratio).toBeCloseTo(1000 / 8000);
    expect(canvas.width).toBe(1000);
    expect(canvas.style.width).toBe("8000px");
    const args = render.mock.calls[0]?.[0] as { annotationMode: number; transform: unknown };
    expect(args.annotationMode).toBe(0);
    expect(args.transform).toEqual([0.125, 0, 0, 0.125, 0, 0]);
  });

  it("passes rotation through to the viewport", async () => {
    const { page, render } = fakePage();
    render.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });
    await renderPage(page, { scale: 1, rotation: 90, canvas: document.createElement("canvas") });
    expect((page as { getViewport: ReturnType<typeof vi.fn> }).getViewport).toHaveBeenCalledWith({
      scale: 1,
      rotation: 90,
    });
  });

  it("cancels the render task on abort and rejects with an AbortError", async () => {
    const { page, getCancel } = fakePage();
    const ctrl = new AbortController();
    const p = renderPage(page, {
      scale: 1,
      canvas: document.createElement("canvas"),
      signal: ctrl.signal,
    });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(getCancel()).toHaveBeenCalled();
  });

  it("rejects without rendering when already aborted", async () => {
    const { page, render } = fakePage();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      renderPage(page, { scale: 1, canvas: document.createElement("canvas"), signal: ctrl.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(render).not.toHaveBeenCalled();
  });
});

describe("renderThumbnail", () => {
  it("renders 160 px wide and returns a JPEG data url", async () => {
    const { page, render } = fakePage(612, 792);
    render.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/jpeg;base64,AAA");
    const thumb = await renderThumbnail(page);
    expect(thumb.dataUrl).toBe("data:image/jpeg;base64,AAA");
    expect(thumb.width).toBe(160);
    expect(thumb.height).toBe(Math.round((792 / 612) * 160));
    expect(spy).toHaveBeenCalledWith("image/jpeg", 0.8);
    spy.mockRestore();
  });
});

describe("loadPdf", () => {
  beforeEach(() => pdf.getDocument.mockReset());

  function task(behaviour: (t: Record<string, unknown>) => Promise<unknown>) {
    const t: Record<string, unknown> = { destroy: vi.fn(() => Promise.resolve()) };
    t.promise = behaviour(t);
    return t;
  }

  it("resolves the document", async () => {
    const doc = { numPages: 3 };
    pdf.getDocument.mockReturnValue(task(async () => doc));
    await expect(loadPdf(new Uint8Array(1))).resolves.toBe(doc);
  });

  function pendingTask() {
    const t = task(() => new Promise(() => {}));
    pdf.getDocument.mockReturnValue(t);
    return t;
  }

  it("maps a password request to PASSWORD_REQUIRED", async () => {
    const t = pendingTask();
    const result = loadPdf(new Uint8Array(1));
    (t.onPassword as (u: unknown, r: number) => void)(vi.fn(), 1);
    await expect(result).rejects.toMatchObject({ code: "PASSWORD_REQUIRED", status: 400 });
    expect(t.destroy).toHaveBeenCalled();
  });

  it("maps an incorrect password to WRONG_PASSWORD", async () => {
    const t = pendingTask();
    const result = loadPdf(new Uint8Array(1), { password: "no" });
    (t.onPassword as (u: unknown, r: number) => void)(vi.fn(), 2);
    await expect(result).rejects.toMatchObject({ code: "WRONG_PASSWORD" });
    expect(pdf.getDocument.mock.calls[0][0].password).toBe("no");
  });

  it("maps a thrown PasswordException", async () => {
    pdf.getDocument.mockReturnValue(
      task(async () => {
        throw new pdf.PasswordException("p", 2);
      }),
    );
    await expect(loadPdf(new Uint8Array(1))).rejects.toMatchObject({ code: "WRONG_PASSWORD" });
  });

  it("passes other failures through", async () => {
    pdf.getDocument.mockReturnValue(
      task(async () => {
        throw new Error("bad pdf");
      }),
    );
    await expect(loadPdf(new Uint8Array(1))).rejects.toThrow("bad pdf");
  });
});

describe("createTextLayer", () => {
  it("builds a TextLayer from the page's text stream", async () => {
    const render = vi.fn(() => Promise.resolve());
    const update = vi.fn();
    pdf.TextLayer.mockImplementation(function (this: object) {
      Object.assign(this, { render, update, cancel: vi.fn() });
    });
    const { page } = fakePage();
    const container = document.createElement("div");
    const layer = createTextLayer(page, container, { scale: 1.5 } as never);
    await layer.done;
    expect(pdf.TextLayer.mock.calls[0][0]).toMatchObject({
      textContentSource: "stream",
      container,
    });
    expect(container.classList.contains("textLayer")).toBe(true);
    expect(container.style.getPropertyValue("--total-scale-factor")).toBe("1.5");
    layer.update({ scale: 2 } as never);
    expect(container.style.getPropertyValue("--total-scale-factor")).toBe("2");
    expect(update).toHaveBeenCalled();
  });
});

describe("createTextLayer setScale", () => {
  it("resizes the runs at once through the CSS scale factor, without a relayout", async () => {
    const update = vi.fn();
    pdf.TextLayer.mockImplementation(function (this: object) {
      Object.assign(this, { render: vi.fn(() => Promise.resolve()), update, cancel: vi.fn() });
    });
    const { page } = fakePage();
    const container = document.createElement("div");
    const layer = createTextLayer(page, container, { scale: 1 } as never);
    layer.setScale(2.5);
    expect(container.style.getPropertyValue("--total-scale-factor")).toBe("2.5");
    expect(update).not.toHaveBeenCalled();
  });
});

describe("createTextLayer cancel", () => {
  it("swallows the render rejection after cancel but not before", async () => {
    let reject!: (e: unknown) => void;
    const render = vi.fn(
      () =>
        new Promise<void>((_, rej) => {
          reject = rej;
        }),
    );
    pdf.TextLayer.mockImplementation(function (this: object) {
      Object.assign(this, { render, update: vi.fn(), cancel: vi.fn() });
    });
    const { page } = fakePage();
    const layer = createTextLayer(page, document.createElement("div"), { scale: 1 } as never);
    layer.cancel();
    reject(new Error("cancelled"));
    await expect(layer.done).resolves.toBeUndefined();

    const other = createTextLayer(page, document.createElement("div"), { scale: 1 } as never);
    reject(new Error("real failure"));
    await expect(other.done).rejects.toThrow("real failure");
  });
});

describe("renderThumbnail scratch canvas", () => {
  it("releases the canvas backing store", async () => {
    const { page, render } = fakePage();
    render.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });
    let seen: HTMLCanvasElement | null = null;
    const spy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      seen = this;
      return "data:image/jpeg;base64,AAA";
    });
    await renderThumbnail(page);
    expect(seen).not.toBeNull();
    expect((seen as unknown as HTMLCanvasElement).width).toBe(0);
    expect((seen as unknown as HTMLCanvasElement).height).toBe(0);
    spy.mockRestore();
  });
});

describe("image pages", () => {
  it("fits the image inside the page box, centered, keeping its proportions", () => {
    expect(containRect(600, 800, 1200, 600)).toEqual({ x: 0, y: 250, w: 600, h: 300 });
    expect(containRect(600, 800, 300, 1200)).toEqual({ x: 200, y: 0, w: 200, h: 800 });
    expect(containRect(600, 800, 600, 800)).toEqual({ x: 0, y: 0, w: 600, h: 800 });
  });

  it("swaps the canvas box for quarter turns and scales the draw rect", () => {
    const l = imagePageLayout({
      pageWidth: 600,
      pageHeight: 800,
      rotate: 90,
      scale: 0.5,
      imageWidth: 1200,
      imageHeight: 600,
      devicePixelRatio: 1,
      maxPixels: MAX_CANVAS_PIXELS,
    });
    expect([l.cssWidth, l.cssHeight]).toEqual([400, 300]);
    expect(l.draw).toEqual({ x: 0, y: 125, w: 300, h: 150 });
    expect(l.ratio).toBe(1);
  });

  it("applies the pixel cap", () => {
    const l = imagePageLayout({
      pageWidth: 8000,
      pageHeight: 8000,
      rotate: 0,
      scale: 1,
      imageWidth: 10,
      imageHeight: 10,
      devicePixelRatio: 2,
      maxPixels: 1_000_000,
    });
    expect(l.ratio).toBeCloseTo(0.125);
  });

  it("draws a white page then the image through a rotation transform", async () => {
    const calls: unknown[][] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, name) =>
          name === "fillStyle" ? "" : (...a: unknown[]) => calls.push([name, ...a]),
        set: () => true,
      },
    );
    const canvas = document.createElement("canvas");
    vi.spyOn(canvas, "getContext").mockReturnValue(ctx as never);
    const bitmap = { width: 1200, height: 600, close: vi.fn() };
    const out = await renderImagePage(bitmap as never, {
      pageWidth: 600,
      pageHeight: 800,
      rotate: 90,
      scale: 1,
      canvas,
      devicePixelRatio: 1,
    });
    expect([out.cssWidth, out.cssHeight]).toEqual([800, 600]);
    expect(canvas.width).toBe(800);
    const names = calls.map((c) => c[0]);
    expect(names).toContain("fillRect");
    const draw = calls.find((c) => c[0] === "drawImage");
    expect(draw?.slice(1)).toEqual([bitmap, 0, 250, 600, 300]);
    expect(calls.find((c) => c[0] === "rotate")?.[1]).toBeCloseTo(Math.PI / 2);
    expect(bitmap.close).not.toHaveBeenCalled();
  });
});
