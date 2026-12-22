import type { PDFDocumentProxy } from "pdfjs-dist";

type OptionalContentConfig = Awaited<ReturnType<PDFDocumentProxy["getOptionalContentConfig"]>>;

/**
 * Layer visibility is a view setting: the saved file keeps each layer's own
 * default state. pdf.js hands out a fresh config on every call, so the one
 * the pages render with is kept here per document and edited in place.
 */
const configs = new WeakMap<PDFDocumentProxy, Promise<OptionalContentConfig>>();

export function layerConfig(proxy: PDFDocumentProxy): Promise<OptionalContentConfig> {
  let config = configs.get(proxy);
  if (!config) {
    config = proxy.getOptionalContentConfig();
    configs.set(proxy, config);
  }
  return config;
}

/** pdf.js names an OCG by its object reference: "12R", or "12R1" for generation 1. */
export function layerId(xref: number): string {
  return `${xref}R`;
}

export async function setLayerVisible(
  proxy: PDFDocumentProxy,
  xref: number,
  visible: boolean,
): Promise<void> {
  const config = await layerConfig(proxy);
  config.setVisibility(layerId(xref), visible);
}

/** Visibility of each requested layer as pdf.js now has it (radio-button groups switch each other). */
export async function layerStates(
  proxy: PDFDocumentProxy,
  xrefs: number[],
): Promise<Map<number, boolean>> {
  const config = await layerConfig(proxy);
  const out = new Map<number, boolean>();
  for (const xref of xrefs) out.set(xref, config.isVisible({ type: "OCG", id: layerId(xref) }));
  return out;
}
