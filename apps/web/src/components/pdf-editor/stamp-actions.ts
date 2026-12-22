import type { EditObject, Point } from "@snapotter/shared";
import { currentLocale } from "@/lib/current-translations";
import { stampObject } from "@/lib/pdf-editor/draw-objects";
import { newId } from "@/lib/pdf-editor/ids";
import { uprightBoxAt } from "@/lib/pdf-editor/placement";
import { dateStampText, type StampChoice, stampBox, textLineSize } from "@/lib/pdf-editor/stamps";
import { latestInitials } from "@/lib/signature-store";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { pageBox, placeImageObject } from "./image-insert";
import { useStampUi } from "./stamp-store";
import { currentTextBoxStyle } from "./tools/text-box-tool";

type TextBox = Extract<EditObject, { type: "textBox" }>;

export interface StampGesture {
  pageId: string;
  start: Point;
  end: Point;
  sized: boolean;
}

/** A text box with today's date, centred on the click. */
export function placeDateStamp(pageId: string, point: Point, now = new Date()): void {
  const store = usePdfEditorStore.getState();
  const pageRef = store.doc.pages.find((page) => page.id === pageId);
  const page = pageBox(pageId);
  if (!pageRef || !page) return;
  const style = currentTextBoxStyle();
  const text = dateStampText(now, currentLocale());
  const box = uprightBoxAt(point, textLineSize(text, style.size), pageRef.rotate, page, "center");
  const object: TextBox = {
    id: newId(),
    pageId,
    type: "textBox",
    rect: box.rect,
    rotation: box.rotation,
    text,
    ...style,
  };
  store.setTool("select");
  store.addObject(object, { select: true });
}

async function blobOf(dataUrl: string): Promise<Blob> {
  return (await fetch(dataUrl)).blob();
}

/** Place a PNG of initials as an image with the initials role. */
export async function placeInitialsImage(
  pageId: string,
  point: Point,
  dataUrl: string,
): Promise<void> {
  await placeImageObject(pageId, point, await blobOf(dataUrl), "initials");
}

/** The saved initials where clicked, or a small draw dialog when none were saved yet. */
export async function placeInitialsStamp(pageId: string, point: Point): Promise<void> {
  const saved = latestInitials();
  if (!saved) {
    useStampUi.getState().askForInitials({ pageId, point });
    return;
  }
  await placeInitialsImage(pageId, point, saved.dataUrl);
}

/** Place the stamp chosen in the picker where the pointer clicked or dragged. */
export function placeStamp(choice: StampChoice, gesture: StampGesture): void {
  if (choice.kind === "date") {
    placeDateStamp(gesture.pageId, gesture.start);
    return;
  }
  if (choice.kind === "initials") {
    void placeInitialsStamp(gesture.pageId, gesture.start);
    return;
  }
  const store = usePdfEditorStore.getState();
  const pageRef = store.doc.pages.find((page) => page.id === gesture.pageId);
  const page = pageBox(gesture.pageId);
  if (!pageRef || !page) return;
  const box = stampBox(choice, gesture, pageRef.rotate, page);
  const stamp =
    choice.kind === "preset"
      ? ({ kind: "preset", name: choice.name } as const)
      : choice.kind === "text"
        ? ({ kind: "text", text: choice.text, color: choice.color } as const)
        : ({ kind: "image", assetId: choice.assetId } as const);
  if (choice.kind === "text" && choice.text.trim() === "") return;
  store.setTool("select");
  store.addObject(stampObject(newId(), gesture.pageId, box, stamp), { select: true });
}
