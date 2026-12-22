import type { EditObject, EditObjectType } from "@snapotter/shared";
import type { ComponentType } from "react";
import { openCommentFor } from "../comment-open";
import { startTextEditing, useEditingStore } from "../editing-store";
import type { PageGeometry } from "../page-geometry-context";
import { startEditingTextEdit } from "../text-edit-actions";
import { AppearanceObject } from "./appearance-object";
import { GenericObject } from "./generic-object";
import { ImageObject } from "./image-object";
import { InkObject } from "./ink-object";
import { LinkObject } from "./link-object";
import { MarkupObjectView } from "./markup-object";
import { MeasureObject } from "./measure-object";
import { NoteObject } from "./note-object";
import { RedactionObjectView } from "./redaction-object";
import { ShapeObject } from "./shape-object";
import { StampObject } from "./stamp-object";
import { TextBoxObject } from "./text-box-object";
import { TextEditObject } from "./text-edit-object";
import { WhiteoutObject } from "./whiteout-object";

export interface ObjectRendererProps<T extends EditObject = EditObject> {
  object: T;
  geometry: PageGeometry;
  selected: boolean;
}

/*
 * Object rendering contract.
 *
 * The ObjectLayer draws each object of a page, in z-order (array order, later
 * on top), with OBJECT_RENDERERS[object.type], or GenericObject (the shape's
 * outline) when a type has no renderer yet.
 *
 * - A renderer draws in U-space: it sits inside a frame whose CSS transform is
 *   the page's uToViewport, so 1 unit is 1 PDF point, y runs down, and page and
 *   view rotation are already applied. Draw with absolutely positioned DOM
 *   (left/top/width/height in points; text sizes in points) or with an
 *   <svg style="position:absolute; overflow:visible"> using U-space
 *   coordinates. Use 1 / geometry.scale for hairlines that should stay one
 *   screen pixel wide.
 * - A renderer draws only. It stays pointer-events: none. Selecting, moving,
 *   resizing and rotating come from the layer's hit proxies (built from
 *   objectShape in lib/pdf-editor/hit-test.ts) and the transform handles, so
 *   every type behaves the same. A renderer that needs input of its own (a
 *   text box being typed into) turns pointer-events back on for that element
 *   only while it is in that mode.
 * - `object` is the live object, including an in-progress drag preview, so a
 *   renderer must not cache geometry across renders.
 * - A task adding an object type registers its renderer here, the same way it
 *   registers a properties section in properties/registry.ts.
 */
export const OBJECT_RENDERERS: Partial<Record<EditObjectType, ComponentType<ObjectRendererProps>>> =
  {
    textBox: TextBoxObject,
    textEdit: TextEditObject,
    image: ImageObject,
    whiteout: WhiteoutObject,
    link: LinkObject,
    markup: MarkupObjectView,
    note: NoteObject,
    ink: InkObject,
    shape: ShapeObject,
    stamp: StampObject,
    measure: MeasureObject,
    redaction: RedactionObjectView,
    annotPatch: AppearanceObject,
    // The form layer draws fields, the file's and new ones alike (form-layer.tsx).
    formField: () => null,
  };

export function objectRenderer(type: EditObjectType): ComponentType<ObjectRendererProps> {
  return OBJECT_RENDERERS[type] ?? GenericObject;
}

/**
 * What Enter does to a single selected object of a type (a text box starts
 * editing). Registered by the task that builds the type, next to its renderer.
 */
export const OBJECT_ACTIVATORS: Partial<Record<EditObjectType, (object: EditObject) => void>> = {
  textBox: (object) => startTextEditing(object.id),
  textEdit: (object) => {
    if (object.type === "textEdit") startEditingTextEdit(object);
  },
  annotPatch: openCommentFor,
  link: (object) =>
    useEditingStore.getState().openLinkDialog({ mode: "edit", objectId: object.id }),
  note: openCommentFor,
  markup: openCommentFor,
  ink: openCommentFor,
  shape: openCommentFor,
  stamp: openCommentFor,
  measure: openCommentFor,
};
