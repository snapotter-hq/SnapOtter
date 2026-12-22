import type { EditObject } from "@snapotter/shared";
import type { ComponentType } from "react";
import { AnnotationProperties } from "./comment-section";
import { DocumentProperties } from "./document-properties";
import {
  InkProperties,
  MeasureProperties,
  ShapeProperties,
  StampProperties,
} from "./draw-properties";
import { ImageProperties } from "./image-properties";
import { LinkProperties } from "./link-properties";
import { MarkupProperties } from "./markup-properties";
import { MultiProperties } from "./multi-properties";
import { NoteProperties } from "./note-properties";
import { RedactionProperties } from "./redaction-properties";
import { TextBoxProperties } from "./text-box-properties";
import { TextEditProperties } from "./text-edit-properties";
import { WhiteoutProperties } from "./whiteout-properties";

export type EditObjectType = EditObject["type"];
export type PropertySectionKey = EditObjectType | "document" | "multi";

export interface PropertySectionProps {
  /** The selected objects, in selection order. Empty for "document". */
  objects: EditObject[];
}

/*
 * Properties contract.
 *
 * The properties column (desktop) and the properties sheet (phone) render one
 * section, picked by propertySectionKey(selection):
 *   - nothing selected -> "document"
 *   - one object       -> its `type` ("textBox", "image", "shape", ...)
 *   - several objects  -> "multi" (shared controls such as colour, opacity,
 *                         align, delete)
 * A key with no registered section falls back to SelectionSummary. A task
 * adding an object type registers its section here; the section reads its
 * objects from props and writes through usePdfEditorStore's updateObject,
 * passing a coalesceKey for slider and typing changes so one drag is one undo
 * step.
 */
export const PROPERTY_SECTIONS: Partial<
  Record<PropertySectionKey, ComponentType<PropertySectionProps>>
> = {
  document: DocumentProperties,
  multi: MultiProperties,
  textBox: TextBoxProperties,
  textEdit: TextEditProperties,
  image: ImageProperties,
  whiteout: WhiteoutProperties,
  link: LinkProperties,
  markup: MarkupProperties,
  note: NoteProperties,
  ink: InkProperties,
  shape: ShapeProperties,
  stamp: StampProperties,
  measure: MeasureProperties,
  redaction: RedactionProperties,
  // An annotation shown from its appearance: its comment is all there is to edit.
  annotPatch: AnnotationProperties,
};

export function propertySectionKey(objects: readonly EditObject[]): PropertySectionKey {
  if (objects.length === 0) return "document";
  if (objects.length === 1) return objects[0].type;
  return "multi";
}
