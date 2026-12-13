import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router";
import { cropToInk } from "@/components/tools/signature-pad";
import { useTranslation } from "@/contexts/i18n-context";
import { appUrl } from "@/lib/app-url";
import { format } from "@/lib/format";

const INK = "#1a1814";
const PEN_WIDTH = 3.5;

interface LinkStatus {
  status: "pending" | "used";
  expiresAt: string;
}

type Phase = "checking" | "ready" | "sending" | "sent" | "expired" | "invalid" | "used" | "failed";

function remainingLabel(expiresAt: string, now: number): string {
  const left = Math.max(0, Date.parse(expiresAt) - now);
  const minutes = Math.floor(left / 60_000);
  const seconds = Math.floor((left % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The phone's half of the sign-pdf QR handoff (#1102). It carries no session
 * cookie: the token in the URL is the only credential, checked by the API on
 * every request. Draw with a finger or stylus, send a transparent PNG, done.
 */
export function SignOnPhonePage() {
  const { t } = useTranslation();
  const copy = t.toolSettings["sign-pdf"].phone;
  const { token = "" } = useParams<{ token: string }>();
  const [phase, setPhase] = useState<Phase>("checking");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [hasInk, setHasInk] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(appUrl(`/api/v1/sign-pdf-handoff/${encodeURIComponent(token)}`));
        if (cancelled) return;
        if (res.status === 410) return setPhase("expired");
        if (res.status === 404) return setPhase("invalid");
        if (!res.ok) return setPhase("failed");
        const body = (await res.json()) as LinkStatus;
        setExpiresAt(body.expiresAt);
        setPhase(body.status === "used" ? "used" : "ready");
      } catch {
        if (!cancelled) setPhase("failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (phase !== "ready" || !expiresAt) return;
    const id = setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= Date.parse(expiresAt)) setPhase("expired");
    }, 1000);
    return () => clearInterval(id);
  }, [phase, expiresAt]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || (phase !== "ready" && phase !== "sending")) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const point = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - r.left) * (canvas.width / r.width),
        y: (e.clientY - r.top) * (canvas.height / r.height),
      };
    };
    const down = (e: PointerEvent) => {
      drawing.current = true;
      const p = point(e);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!drawing.current) return;
      const p = point(e);
      ctx.strokeStyle = INK;
      ctx.lineWidth = PEN_WIDTH;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
      setHasInk(true);
    };
    const up = () => {
      drawing.current = false;
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
    };
  }, [phase]);

  const clear = () => {
    const canvas = canvasRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const send = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = cropToInk(canvas);
    if (!dataUrl) return;
    setSendError(null);
    setPhase("sending");
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const form = new FormData();
      // The server checks both the declared type and the PNG magic bytes.
      form.append("signature", new File([blob], "signature.png", { type: "image/png" }));
      const res = await fetch(
        appUrl(`/api/v1/sign-pdf-handoff/${encodeURIComponent(token)}/signature`),
        { method: "POST", body: form },
      );
      if (res.ok) return setPhase("sent");
      if (res.status === 409) return setPhase("used");
      if (res.status === 410) return setPhase("expired");
      if (res.status === 404) return setPhase("invalid");
      setPhase("ready");
      setSendError(res.status === 413 ? copy.tooLarge : copy.failed);
    } catch {
      setPhase("ready");
      setSendError(copy.failed);
    }
  };

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="min-h-dvh bg-background text-foreground"
      data-testid="sign-on-phone"
    >
      <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-5 py-8">
        <h1 className="text-2xl font-bold">{copy.title}</h1>

        {phase === "checking" && (
          <p className="mt-4 text-sm text-muted-foreground">{copy.checking}</p>
        )}

        {(phase === "ready" || phase === "sending") && (
          <>
            <p className="mt-2 text-sm text-muted-foreground">{copy.hint}</p>
            <canvas
              ref={canvasRef}
              width={600}
              height={220}
              aria-label={copy.canvas}
              className="mt-4 h-[200px] w-full rounded-xl border border-dashed border-border bg-white"
              style={{ touchAction: "none" }}
            />
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                onClick={clear}
                className="rounded-lg border border-border px-4 py-2 text-sm"
              >
                {t.common.clear}
              </button>
              <button
                type="button"
                onClick={() => void send()}
                disabled={!hasInk || phase === "sending"}
                className="ms-auto rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {phase === "sending" ? copy.sending : copy.send}
              </button>
            </div>
            {expiresAt && (
              <p className="mt-3 text-xs text-muted-foreground">
                {format(copy.expires, { time: remainingLabel(expiresAt, now) })}
              </p>
            )}
            {sendError && <p className="mt-3 text-sm text-destructive">{sendError}</p>}
          </>
        )}

        {phase === "sent" && (
          <>
            <p className="mt-3 text-lg font-semibold">{copy.sentTitle}</p>
            <p className="mt-2 text-sm text-muted-foreground">{copy.sentBody}</p>
          </>
        )}

        {phase === "expired" && (
          <>
            <p className="mt-3 text-lg font-semibold">{copy.expiredTitle}</p>
            <p className="mt-2 text-sm text-muted-foreground">{copy.expiredBody}</p>
          </>
        )}

        {phase === "used" && (
          <>
            <p className="mt-3 text-lg font-semibold">{copy.usedTitle}</p>
            <p className="mt-2 text-sm text-muted-foreground">{copy.usedBody}</p>
          </>
        )}

        {phase === "invalid" && (
          <>
            <p className="mt-3 text-lg font-semibold">{copy.invalidTitle}</p>
            <p className="mt-2 text-sm text-muted-foreground">{copy.invalidBody}</p>
          </>
        )}

        {phase === "failed" && !expiresAt && (
          <p className="mt-4 text-sm text-destructive">{copy.failed}</p>
        )}
      </div>
    </main>
  );
}
