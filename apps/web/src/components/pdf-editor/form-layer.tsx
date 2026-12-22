import type { PageRef } from "@snapotter/shared";
import { useMemo } from "react";
import {
  inspectFor,
  pageFieldViews,
  radioGroups,
  selectedRadio,
  tabOrder,
} from "@/lib/pdf-editor/forms";
import {
  EMPTY_PAGE_OBJECTS,
  selectObjectsByPage,
  usePdfEditorStore,
} from "@/stores/pdf-editor-store";
import { useFormStore } from "./form-store";
import { type FormLayerMode, FormWidget } from "./objects/form-widget";
import { usePageGeometry } from "./page-geometry-context";

function layerMode(tool: string): FormLayerMode {
  if (tool === "select") return "fill";
  if (tool === "form") return "design";
  return "view";
}

/**
 * The page's form fields, drawn by the editor because pdf.js paints pages
 * without annotations (widgets included). Sits under the object layer, so
 * annotations and new objects stay on top, and above the text layer. With the
 * select tool the controls take input directly; with the form-fields tool
 * they are outlines the tool picks and moves (tools/form-tool.ts); with any
 * other tool they only show their values. Controls are in tab order (page,
 * then top to bottom, then left to right as displayed), so Tab walks the form.
 */
export function FormLayer({ pageRef }: { pageRef: PageRef }) {
  const geometry = usePageGeometry();
  const inspectPage = usePdfEditorStore((s) => inspectFor(pageRef, s.inspect.pages));
  const objects = usePdfEditorStore(
    (s) => selectObjectsByPage(s).get(pageRef.id) ?? EMPTY_PAGE_OBJECTS,
  );
  const deleteFields = usePdfEditorStore((s) => s.doc.document.deleteFields);
  const formValues = usePdfEditorStore((s) => s.doc.document.formValues);
  const mode = usePdfEditorStore((s) => layerMode(s.tool));
  const highlight = useFormStore((s) => s.highlight);
  const selectedKey = useFormStore((s) =>
    s.selected?.pageId === pageRef.id ? s.selected.key : null,
  );

  const views = useMemo(
    () => pageFieldViews(pageRef, inspectPage, objects, deleteFields),
    [pageRef, inspectPage, objects, deleteFields],
  );
  const ordered = useMemo(() => tabOrder(views, geometry.rotation), [views, geometry.rotation]);
  const groups = useMemo(() => radioGroups(views), [views]);

  if (ordered.length === 0) return null;
  return (
    <div
      data-testid="pe-form-layer"
      data-mode={mode}
      className="pointer-events-none absolute inset-0 z-[2]"
      style={{ width: geometry.width, height: geometry.height }}
    >
      <div
        className="absolute h-0 w-0"
        // Page geometry is physical: left, not start, even in right-to-left layouts.
        style={{
          left: 0,
          top: 0,
          transform: `matrix(${geometry.uToViewport.join(",")})`,
          transformOrigin: "0 0",
        }}
      >
        {ordered.map((view) => (
          <FormWidget
            key={view.key}
            view={view}
            mode={mode}
            formValues={formValues}
            radioSelected={
              view.fieldType === "radio"
                ? selectedRadio(view.name, groups.get(view.name) ?? [], formValues)
                : null
            }
            highlight={highlight}
            selected={selectedKey === view.key}
            scale={geometry.scale}
          />
        ))}
      </div>
    </div>
  );
}
