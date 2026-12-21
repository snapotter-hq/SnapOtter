// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import type { EditObject, PageRef } from "@snapotter/shared";
import { emptyEditDocument } from "@snapotter/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ObjectContextMenu } from "../../../apps/web/src/components/pdf-editor/object-context-menu.js";
import { ObjectLayer } from "../../../apps/web/src/components/pdf-editor/object-layer.js";
import { OBJECT_ACTIVATORS } from "../../../apps/web/src/components/pdf-editor/objects/registry.js";
import {
  type PageGeometry,
  PageGeometryProvider,
} from "../../../apps/web/src/components/pdf-editor/page-geometry-context.js";
import { pasteInto } from "../../../apps/web/src/components/pdf-editor/paste.js";
import { MultiProperties } from "../../../apps/web/src/components/pdf-editor/properties/multi-properties.js";
import { SelectionAnnouncer } from "../../../apps/web/src/components/pdf-editor/selection-announcer.js";
import { useSelectionOverlay } from "../../../apps/web/src/components/pdf-editor/selection-overlay-store.js";
import { selectPagePointerDown } from "../../../apps/web/src/components/pdf-editor/tools/select-tool.js";
import { runSelectionShortcut } from "../../../apps/web/src/components/pdf-editor/use-selection-shortcuts.js";
import { clearClipboard } from "../../../apps/web/src/lib/pdf-editor/object-clipboard.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const store = usePdfEditorStore;

const GEOMETRY: PageGeometry = {
  pageId: "p1",
  pageIndex: 0,
  width: 1224,
  height: 1584,
  scale: 2,
  rotation: 0,
  uToViewport: [2, 0, 0, 2, 0, 0],
  viewportToU: [0.5, 0, 0, 0.5, 0, 0],
};

const whiteout = (id: string, pageId = "p1", x = 100): EditObject =>
  ({
    id,
    pageId,
    type: "whiteout",
    rect: { x0: x, y0: 100, x1: x + 50, y1: 150 },
    color: "#ffffff",
  }) as EditObject;

const textBox = (id: string): EditObject =>
  ({
    id,
    pageId: "p1",
    type: "textBox",
    rect: { x0: 300, y0: 300, x1: 400, y1: 340 },
    rotation: 0,
    text: "Hi",
    font: { family: "noto-sans", bold: false, italic: false },
    underline: false,
    size: 12,
    color: "#000000",
    align: "left",
    lineHeight: 1.2,
    background: null,
    border: null,
    opacity: 1,
    mode: "content",
  }) as EditObject;

const note = (id: string): EditObject =>
  ({
    id,
    pageId: "p1",
    type: "note",
    point: { x: 20, y: 20 },
    color: "#ffd400",
    icon: "Comment",
  }) as EditObject;

function open(objects: EditObject[], rotate: PageRef["rotate"] = 0) {
  const pages: PageRef[] = ["p1", "p2"].map((id) => ({
    id,
    kind: "blank",
    width: 612,
    height: 792,
    rotate,
    cropBox: null,
  }));
  store.getState().openSession({
    session: { id: "s1", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages,
  });
  store.getState().loadDocument({ ...emptyEditDocument(pages), objects });
}

function key(k: string, init: KeyboardEventInit = {}) {
  return new KeyboardEvent("keydown", { key: k, ...init });
}

const rectOf = (id: string) => {
  const object = store.getState().doc.objects.find((o) => o.id === id);
  return object && "rect" in object ? object.rect : null;
};

beforeEach(() => {
  store.getState().closeSession();
  useSelectionOverlay.getState().reset();
  useSelectionOverlay.getState().closeMenu();
  clearClipboard();
});
afterEach(cleanup);

describe("ObjectLayer", () => {
  function renderLayer() {
    return render(
      <PageGeometryProvider value={GEOMETRY}>
        <ObjectLayer />
      </PageGeometryProvider>,
    );
  }

  it("draws every object of its page, with hit proxies only for the select tool", () => {
    open([whiteout("a"), whiteout("b", "p2"), textBox("t")]);
    renderLayer();
    expect(screen.getAllByTestId("pe-object").map((el) => el.dataset.objectId)).toEqual(["a", "t"]);
    expect(screen.getAllByTestId("pe-object-hit")).toHaveLength(2);
    act(() => store.getState().setTool("ink"));
    expect(screen.queryAllByTestId("pe-object-hit")).toHaveLength(0);
  });

  it("frames a selected box with eight handles, and a turnable one with a rotate handle", () => {
    open([whiteout("a"), textBox("t"), note("n")]);
    renderLayer();
    act(() => store.getState().select(["a"]));
    expect(screen.getByTestId("pe-selection")).toHaveAttribute("data-count", "1");
    expect(document.querySelectorAll("[data-pe-handle]")).toHaveLength(8);
    expect(screen.queryByTestId("pe-handle-rotate")).toBeNull();
    act(() => store.getState().select(["t"]));
    expect(screen.getByTestId("pe-handle-rotate")).toBeInTheDocument();
    // A note moves but has no size to change.
    act(() => store.getState().select(["n"]));
    expect(document.querySelectorAll("[data-pe-handle]")).toHaveLength(0);
    // Handles sit in screen pixels: the se corner of (100,100)-(150,150) at 2 px/pt.
    act(() => store.getState().select(["a"]));
    const se = screen.getByTestId("pe-handle-se");
    expect(se.style.left).toBe("300px");
    expect(se.style.top).toBe("300px");
  });

  it("widens hit proxies for fingers on coarse pointers", () => {
    const ink = {
      id: "i",
      pageId: "p1",
      type: "ink",
      strokes: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
        ],
      ],
      color: "#000000",
      width: 2,
      opacity: 1,
    } as EditObject;
    open([ink]);
    const original = window.matchMedia;
    const fake = (coarse: boolean) => (query: string) =>
      ({
        matches: coarse && query === "(pointer: coarse)",
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList;
    try {
      window.matchMedia = fake(false);
      const fine = renderLayer();
      // 2 pt stroke + 2 x 4 px at 2 px/pt.
      expect(screen.getByTestId("pe-object-hit")).toHaveAttribute("stroke-width", "6");
      fine.unmount();
      window.matchMedia = fake(true);
      renderLayer();
      // 2 pt stroke + 2 x 12 px at 2 px/pt.
      expect(screen.getByTestId("pe-object-hit")).toHaveAttribute("stroke-width", "14");
    } finally {
      window.matchMedia = original;
    }
  });

  it("draws a drag preview in place of the stored object", () => {
    open([whiteout("a")]);
    renderLayer();
    act(() => store.getState().select(["a"]));
    act(() =>
      useSelectionOverlay
        .getState()
        .setPreview([
          { ...whiteout("a"), rect: { x0: 200, y0: 100, x1: 250, y1: 150 } } as EditObject,
        ]),
    );
    expect(screen.getByTestId("pe-handle-se").style.left).toBe("500px");
    expect(rectOf("a")?.x0).toBe(100);
  });
});

describe("selection shortcuts", () => {
  it("nudges in the displayed direction on a rotated page, as one undo step", () => {
    open([whiteout("a")], 90);
    store.getState().select(["a"]);
    expect(runSelectionShortcut(key("ArrowRight"))).toBe(true);
    expect(runSelectionShortcut(key("ArrowRight", { shiftKey: true }))).toBe(true);
    // Shown turned 90 degrees clockwise, the screen's right is U-space's -y.
    expect(rectOf("a")).toEqual({ x0: 100, y0: 89, x1: 150, y1: 139 });
    store.getState().undo();
    expect(rectOf("a")?.y0).toBe(100);
  });

  it("copies and pastes onto the current page, cascading, then deletes", () => {
    open([whiteout("a")]);
    store.getState().select(["a"]);
    expect(runSelectionShortcut(key("c", { ctrlKey: true }))).toBe(true);
    store.getState().setCurrentPage(1);
    // Ctrl/Cmd+V is the browser's paste event, not a keydown shortcut.
    expect(runSelectionShortcut(key("v", { metaKey: true }))).toBe(false);
    expect(pasteInto(null)).toBe(true);
    expect(pasteInto(null)).toBe(true);
    const pasted = store.getState().doc.objects.filter((o) => o.pageId === "p2");
    expect(pasted.map((o) => ("rect" in o ? o.rect?.x0 : null))).toEqual([110, 120]);
    expect(store.getState().selection).toEqual([pasted[1].id]);
    expect(runSelectionShortcut(key("Delete"))).toBe(true);
    expect(store.getState().doc.objects).toHaveLength(2);
  });

  it("duplicates in place with an offset and selects the copies", () => {
    open([whiteout("a")]);
    store.getState().select(["a"]);
    expect(runSelectionShortcut(key("d", { ctrlKey: true }))).toBe(true);
    const [, copy] = store.getState().doc.objects;
    expect(copy.pageId).toBe("p1");
    expect("rect" in copy && copy.rect?.x0).toBe(110);
    expect(store.getState().selection).toEqual([copy.id]);
  });

  it("selects all on the current page and deselects with Escape", () => {
    open([whiteout("a"), whiteout("b", "p2"), whiteout("c")]);
    expect(runSelectionShortcut(key("a", { ctrlKey: true }))).toBe(true);
    expect(store.getState().selection).toEqual(["a", "c"]);
    expect(runSelectionShortcut(key("Escape"))).toBe(true);
    expect(store.getState().selection).toEqual([]);
    expect(runSelectionShortcut(key("Escape"))).toBe(false);
  });

  it("leaves arrows and Delete to tabs, lists, sliders and menus", () => {
    open([whiteout("a")]);
    store.getState().select(["a"]);
    for (const role of ["tab", "listbox", "slider", "menuitem", "option"]) {
      const owner = document.createElement("div");
      owner.setAttribute("role", role);
      document.body.appendChild(owner);
      for (const k of ["ArrowRight", "Delete", "Backspace"]) {
        const event = key(k);
        Object.defineProperty(event, "target", { value: owner });
        expect(runSelectionShortcut(event), `${role} ${k}`).toBe(false);
      }
      owner.remove();
    }
    expect(rectOf("a")?.x0).toBe(100);
    expect(store.getState().doc.objects).toHaveLength(1);
  });

  it("leaves keys alone with nothing selected", () => {
    open([whiteout("a")]);
    expect(runSelectionShortcut(key("ArrowLeft"))).toBe(false);
    expect(runSelectionShortcut(key("Delete"))).toBe(false);
    expect(runSelectionShortcut(key("v", { ctrlKey: true }))).toBe(false);
  });
});

describe("keyboard focus through objects", () => {
  function inViewport(k: string, init: KeyboardEventInit = {}) {
    const viewport = document.createElement("section");
    viewport.className = "pdf-editor-viewport";
    const event = key(k, init);
    Object.defineProperty(event, "target", { value: viewport });
    return event;
  }

  it("walks the current page's objects in reading order with Tab and Shift+Tab", () => {
    // c is highest on the page, then a, then b to its right on the same line.
    const a = { ...whiteout("a", "p1", 100), rect: { x0: 100, y0: 300, x1: 150, y1: 350 } };
    const b = { ...whiteout("b", "p1", 300), rect: { x0: 300, y0: 302, x1: 350, y1: 352 } };
    const c = { ...whiteout("c", "p1", 200), rect: { x0: 200, y0: 50, x1: 250, y1: 100 } };
    open([a, b, c, whiteout("other", "p2")] as EditObject[]);
    const order: string[] = [];
    while (runSelectionShortcut(inViewport("Tab"))) order.push(store.getState().selection[0]);
    expect(order).toEqual(["c", "a", "b"]);
    // Past the last object, focus leaves the page and the selection clears.
    expect(store.getState().selection).toEqual([]);
    expect(runSelectionShortcut(inViewport("Tab", { shiftKey: true }))).toBe(true);
    expect(store.getState().selection).toEqual(["b"]);
    expect(runSelectionShortcut(inViewport("Tab", { shiftKey: true }))).toBe(true);
    expect(store.getState().selection).toEqual(["a"]);
  });

  it("leaves Tab alone outside the page viewport or with another tool", () => {
    open([whiteout("a")]);
    expect(runSelectionShortcut(key("Tab"))).toBe(false);
    store.getState().setTool("ink");
    expect(runSelectionShortcut(inViewport("Tab"))).toBe(false);
  });

  it("hands Enter to the activator registered for the selected type", () => {
    const activate = vi.fn();
    OBJECT_ACTIVATORS.textBox = activate;
    try {
      open([textBox("t"), whiteout("w")]);
      store.getState().select(["w"]);
      expect(runSelectionShortcut(inViewport("Enter"))).toBe(false);
      store.getState().select(["t"]);
      expect(runSelectionShortcut(inViewport("Enter"))).toBe(true);
      expect(activate).toHaveBeenCalledWith(expect.objectContaining({ id: "t" }));
    } finally {
      delete OBJECT_ACTIVATORS.textBox;
    }
  });

  it("announces what got selected, politely", () => {
    open([textBox("t"), whiteout("w")]);
    render(<SelectionAnnouncer />);
    const status = screen.getByTestId("pe-selection-status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent("");
    act(() => store.getState().select(["t"]));
    expect(status).toHaveTextContent("Text box selected");
    act(() => store.getState().select(["t", "w"]));
    expect(status).toHaveTextContent("2 objects selected");
    act(() => store.getState().select([]));
    expect(status).toHaveTextContent("Selection cleared");
  });
});

describe("page clamping", () => {
  const PAGE = { x0: 0, y0: 0, x1: 612, y1: 792 };

  it("stops a nudge at the page edge", () => {
    open([whiteout("a", "p1", 560)]);
    store.getState().setPageBounds("p1", PAGE);
    store.getState().select(["a"]);
    expect(runSelectionShortcut(key("ArrowRight", { shiftKey: true }))).toBe(true);
    expect(rectOf("a")?.x1).toBe(612);
  });

  it("cascades a paste or duplicate backward at the page edge", () => {
    open([whiteout("a", "p1", 560)]);
    store.getState().setPageBounds("p1", PAGE);
    store.getState().select(["a"]);
    expect(runSelectionShortcut(key("d", { ctrlKey: true }))).toBe(true);
    const copy = store.getState().doc.objects[1];
    expect("rect" in copy && copy.rect?.x0).toBe(550);
    expect("rect" in copy && copy.rect?.y0).toBe(110);
    store.getState().select(["a"]);
    runSelectionShortcut(key("c", { ctrlKey: true }));
    pasteInto(null);
    const pasted = store.getState().doc.objects[2];
    expect("rect" in pasted && pasted.rect?.x0).toBe(550);
  });

  it("ignores page bounds it has not been told", () => {
    open([whiteout("a", "p1", 560)]);
    store.getState().select(["a"]);
    runSelectionShortcut(key("ArrowRight", { shiftKey: true }));
    expect(rectOf("a")?.x0).toBe(570);
  });
});

describe("context menu and multi properties", () => {
  it("restacks the selection from the menu", () => {
    open([whiteout("a"), whiteout("b"), whiteout("c")]);
    store.getState().select(["a"]);
    render(<ObjectContextMenu />);
    act(() => useSelectionOverlay.getState().openMenu({ clientX: 10, clientY: 10 }));
    fireEvent.click(screen.getByTestId("pe-object-menu-front"));
    expect(store.getState().doc.objects.map((o) => o.id)).toEqual(["b", "c", "a"]);
    expect(screen.queryByTestId("pe-object-menu")).toBeNull();
  });

  function openMenuFrom(trigger: HTMLElement) {
    trigger.focus();
    render(<ObjectContextMenu />);
    act(() => useSelectionOverlay.getState().openMenu({ clientX: 10, clientY: 10 }));
    return screen.getByTestId("pe-object-menu");
  }

  it("moves with Home and End, and gives focus back on Escape and after an action", () => {
    open([whiteout("a"), whiteout("b")]);
    store.getState().select(["a"]);
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    try {
      const menu = openMenuFrom(trigger);
      expect(document.activeElement).toBe(screen.getByTestId("pe-object-menu-copy"));
      fireEvent.keyDown(menu, { key: "End" });
      expect(document.activeElement).toBe(screen.getByTestId("pe-object-menu-back"));
      fireEvent.keyDown(menu, { key: "Home" });
      expect(document.activeElement).toBe(screen.getByTestId("pe-object-menu-copy"));
      fireEvent.keyDown(menu, { key: "Escape" });
      expect(screen.queryByTestId("pe-object-menu")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(store.getState().selection).toEqual(["a"]);

      act(() => useSelectionOverlay.getState().openMenu({ clientX: 10, clientY: 10 }));
      fireEvent.click(screen.getByTestId("pe-object-menu-duplicate"));
      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it("closes on Tab and when focus leaves it", () => {
    open([whiteout("a")]);
    store.getState().select(["a"]);
    const trigger = document.createElement("button");
    const elsewhere = document.createElement("button");
    document.body.append(trigger, elsewhere);
    try {
      const menu = openMenuFrom(trigger);
      fireEvent.keyDown(menu, { key: "Tab" });
      expect(screen.queryByTestId("pe-object-menu")).toBeNull();
      expect(document.activeElement).toBe(trigger);

      act(() => useSelectionOverlay.getState().openMenu({ clientX: 10, clientY: 10 }));
      fireEvent.blur(screen.getByTestId("pe-object-menu-copy"), { relatedTarget: elsewhere });
      expect(screen.queryByTestId("pe-object-menu")).toBeNull();
    } finally {
      trigger.remove();
      elsewhere.remove();
    }
  });

  it("treats Ctrl+click on macOS as the context click, not a toggle", () => {
    open([whiteout("a"), whiteout("b", "p1", 300)]);
    store.getState().select(["a", "b"]);
    const page = document.createElement("div");
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
    hit.dataset.peHit = "b";
    page.appendChild(hit);
    const platform = Object.getOwnPropertyDescriptor(navigator, "platform");
    Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });
    try {
      selectPagePointerDown(
        {
          button: 0,
          ctrlKey: true,
          metaKey: false,
          shiftKey: false,
          altKey: false,
          target: hit,
          currentTarget: page,
          pointerId: 1,
          pointerType: "mouse",
          clientX: 0,
          clientY: 0,
          preventDefault: () => {},
        } as never,
        {
          pageId: "p1",
          pageIndex: 0,
          width: 612,
          height: 792,
          scale: 1,
          rotation: 0,
          uToViewport: [1, 0, 0, 1, 0, 0],
          viewportToU: [1, 0, 0, 1, 0, 0],
        },
      );
      expect(store.getState().selection).toEqual(["a", "b"]);
    } finally {
      if (platform) Object.defineProperty(navigator, "platform", platform);
      else delete (navigator as unknown as Record<string, unknown>).platform;
    }
  });

  it("aligns and distributes the selection as one undo step each", () => {
    const objects = [whiteout("a", "p1", 0), whiteout("b", "p1", 100), whiteout("c", "p1", 400)];
    open(objects);
    store.getState().select(["a", "b", "c"]);
    render(<MultiProperties objects={objects} />);
    fireEvent.click(screen.getByTestId("pe-distribute-horizontal"));
    expect(rectOf("b")?.x0).toBe(200);
    fireEvent.click(screen.getByTestId("pe-align-right"));
    expect(["a", "b", "c"].map((id) => rectOf(id)?.x1)).toEqual([450, 450, 450]);
    store.getState().undo();
    expect(rectOf("a")?.x0).toBe(0);
  });

  it("disables distribute for two objects", () => {
    const objects = [whiteout("a"), whiteout("b", "p1", 300)];
    open(objects);
    render(<MultiProperties objects={objects} />);
    expect(screen.getByTestId("pe-align-left")).toBeEnabled();
    expect(screen.getByTestId("pe-distribute-vertical")).toBeDisabled();
  });
});
