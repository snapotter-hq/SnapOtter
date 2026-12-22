// @vitest-environment jsdom
import { emptyEditDocument } from "@snapotter/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { placeDateStamp } from "@/components/pdf-editor/stamp-actions";
import { TEXT_BOX_STYLE_OPTION } from "@/components/pdf-editor/tools/text-box-tool";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";

describe("Date quick stamp", () => {
  beforeEach(() => {
    usePdfEditorStore.getState().openSession({
      session: { id: "s", filename: "a.pdf", fileId: null },
      inspectDocument: null,
      pages: emptyEditDocument([
        { id: "pg", kind: "blank", width: 612, height: 792, rotate: 0, cropBox: null },
      ]).pages,
    });
  });

  it("takes the font, size and color last chosen for text boxes", () => {
    usePdfEditorStore.getState().setToolOptions({
      [TEXT_BOX_STYLE_OPTION]: {
        font: { family: "noto-serif", bold: true, italic: false },
        size: 20,
        color: "#2563eb",
      },
    });
    placeDateStamp("pg", { x: 300, y: 300 }, new Date("2026-12-22T12:00:00Z"));
    const [box] = usePdfEditorStore.getState().doc.objects;
    expect(box.type).toBe("textBox");
    if (box.type !== "textBox") return;
    expect(box.text).toBe("Dec 22, 2026");
    expect(box.font).toEqual({ family: "noto-serif", bold: true, italic: false });
    expect(box.color).toBe("#2563eb");
    expect(box.size).toBe(20);
    // Sized for 20 pt bold type, not the 14 pt default.
    expect(box.rect.x1 - box.rect.x0).toBeGreaterThan(110);
  });
});
