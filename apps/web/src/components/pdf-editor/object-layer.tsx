import type { ReactNode } from "react";
import { usePageGeometry } from "./page-geometry-context";

/**
 * The editable objects of one page, above the text layer and below the tool
 * capture layer. It lets pointer events through so text stays selectable;
 * each object opts back in with `pointer-events: auto` to be hit and selected
 * while a pass-through tool (select, text markup) is active.
 */
export function ObjectLayer({ children }: { children?: ReactNode }) {
  const { pageId, width, height } = usePageGeometry();
  return (
    <div
      data-testid="pe-page-overlay"
      data-page-id={pageId}
      className="pointer-events-none absolute inset-0 z-[2]"
      style={{ width, height }}
    >
      {children}
    </div>
  );
}
