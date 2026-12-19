/**
 * Whisper model sizes the transcription tools may select (#4618).
 *
 * The sidecar maps each size to `<MODELS_PATH>/faster-whisper-<size>` and only
 * falls back to the matching `Systran/faster-whisper-<size>` repo when runtime
 * downloads are explicitly enabled. The transcription bundle ships `small`
 * alone, and it stays the default so an existing install keeps its current
 * speed and accuracy.
 */
export const WHISPER_MODEL_SIZES = ["tiny", "base", "small", "medium"] as const;

export type WhisperModelSize = (typeof WHISPER_MODEL_SIZES)[number];

export const DEFAULT_WHISPER_MODEL: WhisperModelSize = "small";
