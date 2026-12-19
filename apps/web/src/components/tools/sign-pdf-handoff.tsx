import QRCodeStyling from "qr-code-styling";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { ApiError, apiGet, apiPost } from "@/lib/api";
import { format } from "@/lib/format";
import type { SavedSignature } from "@/lib/signature-store";
import { safeRandomUUID } from "@/lib/uuid";

const POLL_INTERVAL_MS = 2000;

interface CreatedHandoff {
  sessionId: string;
  token: string;
  mobilePath: string;
  expiresAt: string;
}

interface PollAnswer {
  status: "pending" | "ready";
  signature?: string;
  jobId?: string;
  expiresAt: string;
}

type Phase = "starting" | "waiting" | "done" | "expired" | "error";

export interface SignPdfHandoffProps {
  /** The desktop signing session this code is bound to. */
  jobId: string;
  onSignature: (signature: SavedSignature) => void;
  onClose: () => void;
}

function remainingLabel(expiresAt: string, now: number): string {
  const left = Math.max(0, Date.parse(expiresAt) - now);
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The desktop half of the QR handoff (#1102): create a short-lived session,
 * show the code, and poll for the signature the phone uploads. A session that
 * expires while the panel is open swaps to the expired state instead of
 * polling a dead link. The parent applies the signature to the canvas.
 */
export function SignPdfHandoff({ jobId, onSignature, onClose }: SignPdfHandoffProps) {
  const { t } = useTranslation();
  const copy = t.toolSettings["sign-pdf"].handoff;
  const [phase, setPhase] = useState<Phase>("starting");
  const [handoff, setHandoff] = useState<CreatedHandoff | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const qrContainer = useRef<HTMLDivElement>(null);
  const onSignatureRef = useRef(onSignature);
  onSignatureRef.current = onSignature;
  /** Bumped per request: a stale answer must not replace a newer panel. */
  const requestRef = useRef(0);

  const start = useCallback(async () => {
    const request = ++requestRef.current;
    // Switching documents abandons the old code: its session belongs to the
    // previous job and a poll for the new one would only ever answer 404.
    setHandoff(null);
    setPhase("starting");
    try {
      const created = await apiPost<CreatedHandoff>("/v1/tools/pdf/sign-pdf/handoff", { jobId });
      if (requestRef.current !== request) return;
      setHandoff(created);
      setPhase("waiting");
    } catch {
      if (requestRef.current === request) setPhase("error");
    }
  }, [jobId]);

  useEffect(() => {
    void start();
    return () => {
      requestRef.current += 1;
    };
  }, [start]);

  useEffect(() => {
    if (!handoff || !qrContainer.current) return;
    const url = new URL(handoff.mobilePath, window.location.origin).toString();
    const code = new QRCodeStyling({
      width: 200,
      height: 200,
      data: url,
      margin: 6,
      qrOptions: { errorCorrectionLevel: "M" },
      dotsOptions: { type: "rounded", color: "#1a1814" },
      backgroundOptions: { color: "#ffffff" },
    });
    qrContainer.current.replaceChildren();
    code.append(qrContainer.current);
  }, [handoff]);

  // The countdown doubles as the expiry check: once the server-side deadline
  // passes, stop polling and offer a new code.
  useEffect(() => {
    if (phase !== "waiting" || !handoff) return;
    const id = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= Date.parse(handoff.expiresAt)) setPhase("expired");
    }, 1000);
    return () => clearInterval(id);
  }, [phase, handoff]);

  useEffect(() => {
    if (phase !== "waiting" || !handoff) return;
    let stopped = false;
    // The server hands the signature out once. Overlapping polls under a slow
    // API could let a later 410 "claimed" land before the answer that claimed
    // it, which then got dropped as stale and lost the signature (#6475).
    let inFlight = false;
    const poll = async () => {
      if (stopped || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        const answer = await apiGet<PollAnswer>(
          `/v1/tools/pdf/sign-pdf/handoff/${handoff.sessionId}?jobId=${encodeURIComponent(jobId)}`,
        );
        if (stopped) return;
        if (answer.status === "ready" && answer.signature) {
          stopped = true;
          setPhase("done");
          onSignatureRef.current({
            id: safeRandomUUID(),
            dataUrl: answer.signature,
            createdAt: Date.now(),
          });
        }
      } catch (err) {
        if (stopped) return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
          stopped = true;
          setPhase("expired");
        }
      } finally {
        inFlight = false;
      }
    };
    const id = setInterval(() => void poll(), POLL_INTERVAL_MS);
    void poll();
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [phase, handoff, jobId]);

  const restart = useCallback(() => {
    void start();
  }, [start]);

  return (
    <div
      data-testid="sign-pdf-handoff"
      className="rounded-lg border border-border bg-muted/20 p-3"
      aria-live="polite"
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">{copy.title}</p>
        <button
          type="button"
          onClick={onClose}
          aria-label={copy.close}
          className="text-muted-foreground"
        >
          ✕
        </button>
      </div>

      {phase === "starting" && (
        <p className="mt-2 text-xs text-muted-foreground">{copy.starting}</p>
      )}

      {phase === "error" && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-destructive">{copy.startFailed}</p>
          <button
            type="button"
            onClick={restart}
            className="rounded border border-border px-2 py-1 text-xs"
          >
            {copy.retry}
          </button>
        </div>
      )}

      {(phase === "waiting" || phase === "done") && handoff && (
        <div className="mt-2 flex items-start gap-3">
          <div
            data-testid="sign-pdf-handoff-qr"
            ref={qrContainer}
            className="h-[200px] w-[200px] shrink-0 rounded bg-white p-1"
          />
          <div className="min-w-0 space-y-1 text-xs text-muted-foreground">
            <p>{copy.scan}</p>
            <p>{copy.network}</p>
            <p className="font-medium text-foreground">
              {phase === "done"
                ? copy.received
                : format(copy.expires, { time: remainingLabel(handoff.expiresAt, now) })}
            </p>
            {phase === "waiting" && <p>{copy.waiting}</p>}
          </div>
        </div>
      )}

      {phase === "expired" && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-muted-foreground">{copy.expired}</p>
          <button
            type="button"
            onClick={restart}
            className="rounded border border-border px-2 py-1 text-xs"
          >
            {copy.retry}
          </button>
        </div>
      )}
    </div>
  );
}
