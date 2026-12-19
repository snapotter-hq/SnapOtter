import { useCallback, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";

export type CopyFeedbackStatus = "idle" | "copied" | "failed" | { ok: boolean } | null;

/**
 * A per-click counter for {@link CopyFeedback}. Bump it every time a copy
 * settles and pass it back as `nonce`: the status region is keyed by it, so a
 * second click that ends with the same outcome remounts the region and gets
 * announced again instead of leaving identical text in place (#4037).
 */
export function useCopyNonce(): [nonce: number, bump: () => void] {
  const [nonce, setNonce] = useState(0);
  const bump = useCallback(() => setNonce((value) => value + 1), []);
  return [nonce, bump];
}

/**
 * Visually hidden status region that announces "Copied!" or "Copy failed" to
 * screen readers when a copy button settles (#1938). Renders nothing while idle
 * so panels with multiple copy controls only mount a single status region when
 * one of them fires.
 */
export function CopyFeedback({
  status,
  nonce = 0,
}: {
  status: CopyFeedbackStatus;
  nonce?: number;
}) {
  const { t } = useTranslation();
  const outcome =
    status === null || status === "idle"
      ? null
      : typeof status === "object"
        ? status.ok
          ? "copied"
          : "failed"
        : status;
  if (outcome === null) return null;
  return (
    <span key={nonce} className="sr-only" role="status" aria-live="polite">
      {outcome === "copied" ? t.common.copied : t.common.copyFailed}
    </span>
  );
}
