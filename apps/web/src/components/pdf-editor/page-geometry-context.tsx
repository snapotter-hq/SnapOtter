import type { Matrix } from "@snapotter/shared";
import { createContext, useContext } from "react";

/** Geometry of one displayed page, shared by its overlay objects and the tool capture layer. */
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
  /** U-space (PDF points, y down, unrotated crop box) -> page CSS pixels. */
  uToViewport: Matrix;
  viewportToU: Matrix;
}

const PageGeometryContext = createContext<PageGeometry | null>(null);

export const PageGeometryProvider = PageGeometryContext.Provider;

/** The geometry of the page a layer or object sits on. Throws outside a page. */
export function usePageGeometry(): PageGeometry {
  const geometry = useContext(PageGeometryContext);
  if (!geometry) throw new Error("usePageGeometry must be used inside a page view");
  return geometry;
}
