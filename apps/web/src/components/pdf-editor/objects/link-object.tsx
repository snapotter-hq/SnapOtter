import type { EditObject, Rect } from "@snapotter/shared";
import { useMemo } from "react";
import { existingLinks } from "@/lib/pdf-editor/links";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import type { PageGeometry } from "../page-geometry-context";
import type { ObjectRendererProps } from "./registry";

type LinkObjectType = Extract<EditObject, { type: "link" }>;

function DashedBox({
  rect,
  geometry,
  tone,
  testId,
  xref,
}: {
  rect: Rect;
  geometry: PageGeometry;
  tone: "new" | "existing";
  testId: string;
  xref?: number;
}) {
  const hairline = 1 / geometry.scale;
  return (
    <div
      aria-hidden="true"
      data-testid={testId}
      data-xref={xref}
      className="pointer-events-none absolute"
      style={{
        left: rect.x0,
        top: rect.y0,
        width: rect.x1 - rect.x0,
        height: rect.y1 - rect.y0,
        border: `${hairline}px dashed ${tone === "new" ? "rgb(37 99 235)" : "rgb(100 116 139)"}`,
        background: tone === "new" ? "rgb(37 99 235 / 0.08)" : "rgb(100 116 139 / 0.06)",
      }}
    />
  );
}

/**
 * Links have no look in the saved file, so the box only shows while the link
 * tool is active or the link is selected.
 */
export function LinkObject({ object, geometry, selected }: ObjectRendererProps) {
  const visible = usePdfEditorStore((s) => s.tool === "link") || selected;
  if (!visible) return null;
  return (
    <DashedBox
      rect={(object as LinkObjectType).rect}
      geometry={geometry}
      tone="new"
      testId="pe-link"
    />
  );
}

/** The original PDF's links on this page, outlined in the link tool so they can be edited. */
export function ExistingLinks({ geometry }: { geometry: PageGeometry }) {
  const pageRef = usePdfEditorStore((s) => s.doc.pages[geometry.pageIndex]);
  const inspectPage = usePdfEditorStore((s) =>
    pageRef?.kind === "source" && pageRef.source === "base"
      ? s.inspect.pages.get(pageRef.index)
      : undefined,
  );
  const objects = usePdfEditorStore((s) => s.doc.objects);
  const links = useMemo(
    () => (pageRef ? existingLinks(pageRef, inspectPage, objects) : []),
    [pageRef, inspectPage, objects],
  );
  return (
    <>
      {links.map((link) => (
        <DashedBox
          key={link.xref}
          rect={link.rect}
          geometry={geometry}
          tone="existing"
          testId="pe-existing-link"
          xref={link.xref}
        />
      ))}
    </>
  );
}
