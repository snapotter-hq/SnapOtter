/** One entry of the build-time tool catalog. */
export interface CatalogTool {
  id: string;
  name: string;
  /** API path section: image, video, audio, pdf, or files. */
  section: string;
  modality: string;
  executionHint: "fast" | "long";
}
