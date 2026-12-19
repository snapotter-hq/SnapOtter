export {
  ALT_TEXT_LENGTHS,
  ALT_TEXT_STYLES,
  type AltTextLength,
  type AltTextOptions,
  type AltTextResult,
  type AltTextStyle,
  altText,
} from "./alt-text.js";
export {
  isMemoryAllocError,
  type RemoveBackgroundOptions,
  removeBackground,
} from "./background-removal.js";
export {
  AnimatedRemovalCanceledError,
  animatedTimeoutMs,
  type GifBgFormat,
  gifBgContentType,
  gifBgExt,
  type RemoveBackgroundAnimatedOptions,
  removeBackgroundAnimated,
  resolveGifBgFormat,
} from "./background-removal-animated.js";
export type {
  DispatcherRecycleReason,
  DispatcherStatus,
  DocsScriptOutput,
  RemoteAiCapabilities,
  RemoteAiConfig,
  RemoteAiFallbackMode,
  RemoteOcrRuntimeCapability,
  RemoteOcrRuntimeUnavailable,
  RemoteOcrRuntimeUnavailableReason,
} from "./bridge.js";
export {
  BINARY_FRAME_CONTENT_TYPE,
  buildInstallerEnv,
  buildOfflineInstallerEnv,
  DEFAULT_REMOTE_CONNECT_TIMEOUT_MS,
  enableLazyAiDispatcher,
  enableLazyDocsDispatcher,
  extractSidecarWarnings,
  getDispatcherStatus,
  getDocsDispatcher,
  getRemoteAiCapabilities,
  getRemoteInstalledBundles,
  getRemoteOcrRuntime,
  gpuMayBeAvailable,
  initDispatcher,
  isGpuAvailable,
  isLoopbackHost,
  isNvidiaDevicePresent,
  isRemoteAiConfigured,
  LOCAL_ONLY_SCRIPTS,
  localGpuMayBeAvailable,
  normalizeRemoteAiUrl,
  PythonDispatcher,
  probeLocalGpu,
  refreshRemoteAiCapabilities,
  resetRemoteAiStateForTests,
  resolveRemoteAiConfig,
  runDocsScript,
  runDocsScriptWithWarnings,
  shutdownDispatcher,
  shutdownDocsDispatcher,
} from "./bridge.js";
export { colorize } from "./colorization.js";
export type { DetectFacesResult, FaceRegion } from "./face-detection.js";
export { blurFaces, detectFaces } from "./face-detection.js";
export { enhanceFaces } from "./face-enhancement.js";
export type { FaceLandmarkPoint, FaceLandmarks, FaceLandmarksResult } from "./face-landmarks.js";
export { detectFaceLandmarks } from "./face-landmarks.js";
export type { GpuFramework, GpuFrameworks, SidecarMemoryOptions } from "./feature-gate.js";
export {
  availableSidecarMemoryBytes,
  BUNDLE_CPU_FREE_MEMORY_BYTES,
  BUNDLE_GPU_FRAMEWORK,
  installedBundles,
  isFrameworkGpuAvailable,
  missingBundleForScript,
  SCRIPT_BUNDLE_MAP,
  SCRIPT_GPU_FRAMEWORK,
  SCRIPT_TOOL_LABEL,
  sidecarMemoryRefusal,
  TRANSCRIPTION_MODEL_CPU_FREE_MEMORY_BYTES,
} from "./feature-gate.js";
export {
  assertInpaintInputWithinPixelLimit,
  type InpaintOptions,
  type InpaintQuality,
  inpaint,
  MAX_INPAINT_INPUT_PIXELS,
} from "./inpainting.js";
export { type AiLogger, setAiLogger } from "./log.js";
export { noiseRemoval } from "./noise-removal.js";
export type {
  OcrExecutionMetadata,
  OcrOptions,
  OcrQuality,
  OcrResult,
  PdfOcrOptions,
  PdfOcrResult,
} from "./ocr.js";
export {
  extractPdfText,
  extractText,
  FAST_ARABIC_UNSUPPORTED_REASON,
  FAST_KOREAN_UNSUPPORTED_REASON,
  fastLanguageUnsupportedReason,
  MAX_OCR_INPUT_DIMENSION,
  MAX_OCR_INPUT_PIXELS,
  MAX_OCR_OUTPUT_BYTES,
  SEARCHABLE_PDF_NEEDS_TEXT_LAYER_PACK,
} from "./ocr.js";
export type {
  OcrRuntimeRunOptions,
  OcrRuntimeRunResult,
  OcrRuntimeScript,
} from "./ocr-runtime-dispatcher.js";
export {
  drainOcrDispatcher,
  handoffOcrDispatcher,
  probeOcrDispatcher,
  rotateOcrDispatcher,
  runOcrRuntime,
  shutdownOcrDispatcher,
} from "./ocr-runtime-dispatcher.js";
export type { OutpaintOptions } from "./outpainting.js";
export { outpaint } from "./outpainting.js";
export { removeRedEye } from "./red-eye-removal.js";
export { restorePhoto } from "./restoration.js";
export type {
  OcrRuntimeTrustKey,
  VerifiedOcrRuntimeIndex,
} from "./runtime-index.js";
export {
  canonicalRuntimeJson,
  loadOcrRuntimeTrustKeys,
  OCR_RUNTIME_INDEX_MAX_BYTES,
  verifyRuntimeIndex,
} from "./runtime-index.js";
export type { OcrRuntimeMemoryOptions } from "./runtime-resources.js";
export {
  assertOcrRuntimeMemory,
  getOcrRuntimeEffectiveMemoryBytes,
  hasOcrRuntimeMemory,
  OCR_RUNTIME_MINIMUM_MEMORY_BYTES,
} from "./runtime-resources.js";
export type {
  ActiveRuntimeDescriptor,
  OcrRuntimeActivationIdentity,
  OcrRuntimeCapability,
  OcrRuntimeQuality,
  OcrRuntimeTarget,
  OcrRuntimeUnavailableReason,
  RuntimeIntegrityFile,
  RuntimeIntegrityFileId,
  RuntimePlatformOptions,
  RuntimeSignedIndex,
  RuntimeStateOptions,
} from "./runtime-state.js";
export {
  getOcrRuntimeCapability,
  hasActiveOcrRuntimeDescriptor,
  OCR_OPTIONAL_LANGUAGE_MODELS,
  OCR_RUNTIME_PROTOCOL_VERSION,
  readActiveRuntime,
  readCommittedOcrRuntimeActivationIdentity,
  readPendingOcrRuntimeActivationIdentity,
  resolveAiDataDir,
  selectOcrRuntimeTarget,
} from "./runtime-state.js";
export { seamCarve } from "./seam-carving.js";
export {
  type SeparatedStem,
  STEM_CHANNELS,
  STEM_COUNTS,
  STEM_MODELS,
  STEM_MODES,
  STEM_SAMPLE_RATE,
  type StemMode,
  type StemModel,
  type StemSeparationOptions,
  type StemSeparationResult,
  separateStems,
  stemSeparationTimeoutMs,
} from "./stem-separation.js";
export type {
  RunTesseractOptions,
  TesseractLanguage,
  TesseractResult,
  TesseractRuntimeMetadata,
} from "./tesseract.js";
export {
  getTesseractRuntimeMetadata,
  resolveTesseractLanguage,
  runAdaptiveTesseract,
  runTesseract,
  selectTesseractLanguageFamily,
  selectTesseractLayout,
  TESSERACT_LANGUAGE_MAP,
} from "./tesseract.js";
export type {
  PreparedPdfOcrPage,
  PreparedPdfOcrPages,
  RunTesseractPdfOptions,
  TesseractPdfPdfPage,
  TesseractPdfResult,
} from "./tesseract-pdf.js";
export {
  MAX_PDF_OCR_PAGES,
  MAX_SEARCHABLE_PDF_BYTES,
  parsePdfPageSpec,
  preparePdfOcrPages,
  runTesseractPdf,
} from "./tesseract-pdf.js";
export type { DetectedTextBoxes, DetectTextBoxesOptions, TextBox } from "./text-boxes.js";
export { detectTextBoxes } from "./text-boxes.js";
export type { TranscribeOptions, TranscriptionResult, TranscriptSegment } from "./transcription.js";
export { transcribeAudio } from "./transcription.js";
export type { UpscaleOptions, UpscaleResult } from "./upscaling.js";
export {
  MAX_CPU_UPSCALE_MP,
  MAX_CPU_UPSCALE_OUTPUT_MP,
  resolveMaxCpuUpscaleMp,
  upscale,
} from "./upscaling.js";
export { acquireVenvLock } from "./venv-lock.js";
export { resolveAiVenvPath } from "./venv-path.js";
export type { UpscaleFramesOptions, UpscaleFramesResult } from "./video-upscaling.js";
export { upscaleFrames, upscaleFramesTimeoutMs } from "./video-upscaling.js";
