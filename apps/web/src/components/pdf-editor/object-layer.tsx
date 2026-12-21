import type { Matrix } from "@snapotter/shared";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { overlayMatrices } from "@/lib/pdf-editor/page-geometry";

/** Geometry of one displayed page, for overlay objects to place themselves. */
export interface PageGeometry {
  pageId: string;
  /** Position in doc.pages. */
  pageIndex: number;
  /** CSS pixel size of the displayed page. */
  width: number;
  height: number;
  /** CSS pixels per PDF point. */
  scale: number;
  /** Displayed rotation (page /Rotate plus view rotation). */
  rotation: 0 | 90 | 180 | 270;
  /** U-space (PDF points, y down, unrotated crop box) -> overlay CSS pixels. */
  uToViewport: Matrix;
  viewportToU: Matrix;
}

const PageGeometryContext = createContext<PageGeometry | null>(null);

/** The geometry of the page an overlay object sits on. Throws outside an ObjectLayer. */
export function usePageGeometry(): PageGeometry {
  const geometry = useContext(PageGeometryContext);
  if (!geometry) throw new Error("usePageGeometry must be used inside an ObjectLayer");
  return geometry;
}

interface ObjectLayerProps {
  pageId: string;
  pageIndex: number;
  width: number;
  height: number;
  scale: number;
  rotation: 0 | 90 | 180 | 270;
  /** PDF user space -> U-space (inspect `transform`, or the fallback before inspect). */
  pageTransform: Matrix;
  /** PDF user space -> viewport CSS pixels (pdf.js viewport transform). */
  viewportTransform: Matrix;
  children?: ReactNode;
}

/**
 * The editable layer above the canvas and text layer. It lets pointer events
 * through so text stays selectable; objects opt back in with
 * `pointer-events: auto`.
 */
export function ObjectLayer({
  pageId,
  pageIndex,
  width,
  height,
  scale,
  rotation,
  pageTransform,
  viewportTransform,
  children,
}: ObjectLayerProps) {
  const geometry = useMemo<PageGeometry>(() => {
    const { uToViewport, viewportToU } = overlayMatrices(pageTransform, viewportTransform);
    return { pageId, pageIndex, width, height, scale, rotation, uToViewport, viewportToU };
  }, [pageId, pageIndex, width, height, scale, rotation, pageTransform, viewportTransform]);

  return (
    <PageGeometryContext.Provider value={geometry}>
      <div
        data-testid="pe-page-overlay"
        data-page-id={pageId}
        className="pointer-events-none absolute inset-0 z-[2]"
        style={{ width, height }}
      >
        {children}
      </div>
    </PageGeometryContext.Provider>
  );
}
