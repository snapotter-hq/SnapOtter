import { useEffect, useState } from "react";
import { appUrl } from "@/lib/app-url";
import { parseMaxUploadSizeMb } from "@/lib/upload-limit";

// One request per page load, shared by every dropzone. A failure leaves the
// limit unknown (0), which only hides the hint and the client check: the server
// still enforces the cap.
let limitsPromise: Promise<number> | null = null;

function fetchMaxUploadSizeMb(): Promise<number> {
  if (!limitsPromise) {
    limitsPromise = fetch(appUrl("/api/v1/config/limits"))
      .then((res) => (res.ok ? res.json() : null))
      .then((body) =>
        parseMaxUploadSizeMb((body as { maxUploadSizeMb?: unknown } | null)?.maxUploadSizeMb),
      )
      .catch(() => {
        limitsPromise = null;
        return 0;
      });
  }
  return limitsPromise;
}

/** The instance's per-file upload cap in MB, or 0 when unlimited or unknown. */
export function useUploadLimitMb(): number {
  const [limitMb, setLimitMb] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchMaxUploadSizeMb().then((value) => {
      if (!cancelled) setLimitMb(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return limitMb;
}
