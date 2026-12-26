import { isSafeMessageError, SafeError } from "@snapotter/shared";
import { Play, RefreshCw, Video, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { captureHandledError } from "@/lib/analytics";
import { formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { formatFileSize } from "@/lib/format";
import {
  type PreviewFailureReason,
  previewFailureMessage,
  previewFailureReason,
} from "@/lib/preview-error";
import { isIgnoredError } from "@/lib/sentry-scrub";
import { cn } from "@/lib/utils";

type PreviewState = "idle" | "generating" | "ready" | "error";

export interface NonNativePreviewProps {
  file?: File;
  src?: string;
  filename: string;
  /** null = unknown; the size is omitted rather than shown as zero */
  fileSize: number | null;
  modality: "video" | "audio";
}

export function NonNativePreview({
  file,
  src,
  filename,
  fileSize,
  modality,
}: NonNativePreviewProps) {
  const { t, locale } = useTranslation();
  const [state, setState] = useState<PreviewState>("idle");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  // Set when the server names why the preview failed: its ffmpeg lacks the
  // encoder this preview needs (#1290), it has no ffmpeg at all (#4149), or its
  // storage is full (#4546).
  const [failureReason, setFailureReason] = useState<PreviewFailureReason | null>(null);
  // Set when the upload is over the server's size limit (#1280).
  const [tooLarge, setTooLarge] = useState(false);
  // Set when the result to preview is gone from the server (#1350).
  const [sourceExpired, setSourceExpired] = useState(false);
  const [messageIndex, setMessageIndex] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Clean up blob URL on unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      if (intervalRef.current) clearInterval(intervalRef.current);
      abortRef.current?.abort();
    };
  }, [previewUrl]);

  // A new file starts from scratch. Without this, the last file's preview, or
  // an error naming the encoder it needed, stayed on screen for the next one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets on a file change, which these props are
  useEffect(() => {
    abortRef.current?.abort();
    setState("idle");
    setFailureReason(null);
    setTooLarge(false);
    setSourceExpired(false);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [file, src, filename, modality]);

  const startMessageRotation = useCallback(() => {
    setMessageIndex(0);
    intervalRef.current = setInterval(() => {
      // Wrapped at render against the live locale's array, so a locale switch
      // mid-rotation can't leave the index past its end.
      setMessageIndex((prev) => prev + 1);
    }, 2500);
  }, []);

  const stopMessageRotation = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const generatePreview = useCallback(async () => {
    setState("generating");
    startMessageRotation();

    const controller = new AbortController();
    abortRef.current = controller;
    let reason: PreviewFailureReason | null = null;
    let expired = false;
    let sourceStatus: string | undefined;

    try {
      let fileToUpload = file;
      if (!fileToUpload && src) {
        const res = await fetch(src);
        // An expired or missing result answers with an error page; don't send
        // that body off to be transcoded as the user's media (#1286). No
        // statusCode on purpose: a status here is about fetching the source,
        // not about the preview request, and must not be read as one. The
        // report carries it as a tag instead (#1351).
        if (!res.ok) {
          // Only a processed result is fetched here (an input comes in as
          // `file`), so a 404 or 410 means the result expired (#1350).
          expired = res.status === 404 || res.status === 410;
          sourceStatus = String(res.status);
          throw new SafeError("Media preview could not fetch its source", {
            code: `preview-source-http-${res.status}`,
          });
        }
        const blob = await res.blob();
        fileToUpload = new File([blob], filename, { type: blob.type });
      }
      if (!fileToUpload) {
        throw new Error("No file to generate preview from");
      }
      const formData = new FormData();
      formData.append("file", fileToUpload, filename);

      const response = await fetch(appUrl("/api/v1/preview/generate"), {
        method: "POST",
        headers: formatHeaders(),
        body: formData,
        signal: controller.signal,
      });

      if (!response.ok) {
        reason = await previewFailureReason(response);
        // The message stays constant; captureHandledError tags the
        // statusCode as status_code (#1351).
        throw new SafeError("Media preview generation failed", {
          code: `preview-http-${response.status}`,
          statusCode: response.status,
        });
      }

      const blob = await response.blob();
      // A 200 is not proof of media: a proxy or captive portal can answer with
      // HTML. The route answers with video/mp4 or audio/mpeg depending on the
      // source, so anything else (or nothing) is a failed preview, not a
      // broken player (#4107).
      const isMedia = blob.type.startsWith("video/") || blob.type.startsWith("audio/");
      if (blob.size === 0 || !isMedia) {
        throw new SafeError("Media preview returned a non-media body", {
          code: "preview-not-media",
        });
      }
      const url = URL.createObjectURL(blob);

      // Revoke previous URL if any
      if (previewUrl) URL.revokeObjectURL(previewUrl);

      setPreviewUrl(url);
      setState("ready");
    } catch (err) {
      // Checked on the signal, not the error: an abort while the error body
      // was being read surfaces as an ordinary failure.
      if (!controller.signal.aborted) {
        const status = isSafeMessageError(err) ? err.statusCode : undefined;
        setFailureReason(reason);
        setTooLarge(status === 413);
        setSourceExpired(expired);
        setState("error");
        // A 413 (over the upload limit) or 422 (ffmpeg couldn't decode it, or
        // lacks the encoder) is about the file, and the panel says so.
        // Anything else, whether a 5xx, an expired session, or a rate limit, is
        // a fault nobody would otherwise hear about (#1280). A dropped
        // connection is already in Sentry's IGNORE_ERRORS, so wrapping one in
        // a SafeError would defeat that filter (#4106).
        const reportable = isSafeMessageError(err)
          ? status !== 413 && status !== 422
          : !isIgnoredError(err);
        if (reportable) {
          void captureHandledError(
            isSafeMessageError(err)
              ? err
              : new SafeError("Media preview request failed", {
                  code: "preview-request",
                  cause: err,
                }),
            {
              error_class: "operational",
              ...(sourceStatus ? { status_code: sourceStatus } : {}),
            },
          );
        }
      }
    } finally {
      stopMessageRotation();
    }
  }, [file, src, filename, previewUrl, startMessageRotation, stopMessageRotation]);

  const ext = filename.split(".").pop()?.toUpperCase() ?? "";
  const IconComponent = modality === "audio" ? Volume2 : Video;

  // Idle state: file info + generate button
  if (state === "idle") {
    return (
      <div className="flex min-h-0 max-h-full flex-1 overflow-auto">
        <div className="m-auto text-center p-8 max-w-xs">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mb-4">
            <IconComponent className="h-8 w-8 text-muted-foreground" />
          </div>
          <p className="font-medium text-foreground mb-1">{filename}</p>
          <p className="text-sm text-muted-foreground mb-3">
            {ext}
            {fileSize != null && <> &middot; {formatFileSize(fileSize, locale)}</>}
          </p>
          <button
            type="button"
            onClick={generatePreview}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
          >
            <Play className="h-4 w-4" />
            {t.toolPage.generatePreview}
          </button>
        </div>
      </div>
    );
  }

  // Generating state: progress bar + rotating messages
  if (state === "generating") {
    const previewMessages = t.toolPage.previewProgressMessages;
    return (
      <div className="flex min-h-0 max-h-full flex-1 overflow-auto">
        <div className="m-auto text-center p-8 max-w-xs w-full">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mb-4">
            <IconComponent className="h-8 w-8 text-muted-foreground" />
          </div>
          <p className="font-medium text-foreground mb-1">{filename}</p>
          <p className="text-sm text-muted-foreground mb-4">
            {ext}
            {fileSize != null && <> &middot; {formatFileSize(fileSize, locale)}</>}
          </p>
          <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden mb-3">
            <div
              className={cn(
                "h-full w-1/4 bg-primary rounded-full",
                "animate-[shimmer_1.5s_ease-in-out_infinite]",
              )}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            {previewMessages[messageIndex % previewMessages.length]}
          </p>
        </div>
      </div>
    );
  }

  // Error state: retry button
  if (state === "error") {
    // The same file hits the same limit, and a gone result or a full server
    // disk stays that way until someone else acts, so a retry can't help.
    const retryHelps = !tooLarge && !sourceExpired && failureReason?.kind !== "storage-full";
    return (
      <div className="flex min-h-0 max-h-full flex-1 overflow-auto">
        <div className="m-auto text-center p-8 max-w-xs">
          <div className="mx-auto w-16 h-16 rounded-2xl bg-muted flex items-center justify-center mb-4">
            <IconComponent className="h-8 w-8 text-muted-foreground" />
          </div>
          <p className="font-medium text-foreground mb-1">
            {sourceExpired
              ? t.toolPage.resultExpired
              : tooLarge
                ? t.errors.fileTooLarge
                : previewFailureMessage(failureReason, t, t.toolPage.previewFailed)}
          </p>
          <p className="text-sm text-muted-foreground mb-3">
            {filename}
            {fileSize != null && <> &middot; {formatFileSize(fileSize, locale)}</>}
          </p>
          {/* The same file hits the same limit, and a gone result stays gone,
              so a retry can't help either. */}
          {retryHelps && (
            <button
              type="button"
              onClick={generatePreview}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
            >
              <RefreshCw className="h-4 w-4" />
              {t.common.retry}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Ready state: show the player
  if (state === "ready" && previewUrl) {
    if (modality === "audio") {
      return (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md">
            {/* biome-ignore lint/a11y/useMediaCaption: preview audio player */}
            <audio controls className="w-full" src={previewUrl} />
          </div>
        </div>
      );
    }
    return (
      // h-full, not flex-1: the video's max-h-full needs a definite height to cap
      // against, or a portrait video overflows the preview area (#2192).
      <div className="flex h-full w-full min-h-0 min-w-0 items-center justify-center p-2">
        {/* biome-ignore lint/a11y/useMediaCaption: preview video player */}
        <video controls className="max-h-full max-w-full rounded-md" src={previewUrl} />
      </div>
    );
  }

  return null;
}
