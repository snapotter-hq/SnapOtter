import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

export function RouteAnnouncer() {
  const location = useLocation();
  const isFirstRender = useRef(true);
  const announcerRef = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the intentional trigger for re-announcing on route change
  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }

    const timer = setTimeout(() => {
      const h1 = document.querySelector("h1");
      if (h1) {
        if (!h1.hasAttribute("tabindex")) {
          h1.setAttribute("tabindex", "-1");
        }
        // A page that focuses an editable control on mount (the home search
        // box) has already put the typing position where the user needs it.
        // Stealing focus back to the heading would hide the caret 300ms after
        // they arrived. The live region still announces the new heading below.
        const active = document.activeElement;
        const hasEditableFocus =
          active instanceof HTMLElement &&
          active !== document.body &&
          (active.isContentEditable || active.matches("input, textarea, select"));
        if (!hasEditableFocus) h1.focus({ preventScroll: true });
        if (announcerRef.current) {
          announcerRef.current.textContent = h1.textContent || "";
        }
      } else {
        const main = document.getElementById("main-content");
        if (main) {
          if (!main.hasAttribute("tabindex")) {
            main.setAttribute("tabindex", "-1");
          }
          main.focus({ preventScroll: true });
        }
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [location.pathname]);

  return (
    <div
      ref={announcerRef}
      className="sr-only"
      aria-live="polite"
      aria-atomic="true"
      role="status"
    />
  );
}
