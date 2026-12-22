import type { EditObject } from "@snapotter/shared";
import { selectExistingDisplayMap, usePdfEditorStore } from "@/stores/pdf-editor-store";
import { GenericObject } from "./generic-object";
import type { ObjectRendererProps } from "./registry";

type AnnotPatch = Extract<EditObject, { type: "annotPatch" }>;

/**
 * An annotation already in the PDF that the editor cannot redraw (FreeText,
 * Stamp, file attachments...), shown as the appearance image inspect made of
 * it, stretched over its current rect. One without an image shows as an
 * outline, so it can still be found, moved and deleted.
 */
export function AppearanceObject({ object, geometry, selected }: ObjectRendererProps) {
  const patch = object as AnnotPatch;
  const appearance = usePdfEditorStore(
    (s) => selectExistingDisplayMap(s).get(object.id)?.annot.appearance ?? null,
  );
  const rect = patch.rect;
  if (!rect) return null;
  if (!appearance) return <GenericObject object={object} geometry={geometry} selected={selected} />;
  return (
    <img
      alt=""
      aria-hidden="true"
      draggable={false}
      data-testid="pe-annot-appearance"
      src={appearance}
      className="pointer-events-none absolute select-none"
      style={{
        left: rect.x0,
        top: rect.y0,
        width: rect.x1 - rect.x0,
        height: rect.y1 - rect.y0,
        maxWidth: "none",
      }}
    />
  );
}
