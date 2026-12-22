import { useEffect, useRef } from "react";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

// Every active trap registers while it is mounted. A confirm opened inside
// Settings renders inside the mobile layout trap, and both used to answer the
// same Tab. Only the innermost trap may now, so a nested dialog owns the keys
// and the layout behind it stays inert (#5686).
const activeTraps = new Set<HTMLElement>();

function isTopmost(container: HTMLElement): boolean {
  for (const other of activeTraps) {
    if (other !== container && container.contains(other)) return false;
  }
  return true;
}

function getTabbableElements(container: HTMLElement): HTMLElement[] {
  const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest("[aria-hidden='true']"),
  );

  // Native Tab stops once per radio group, on the checked radio (or the first
  // when nothing is checked). Owning Tab means mirroring that, or the trap
  // would walk every radio in the group.
  const radioToKeep = new Map<string, HTMLElement>();
  for (const el of focusable) {
    if (!(el instanceof HTMLInputElement) || el.type !== "radio" || !el.name) continue;
    if (!radioToKeep.has(el.name) || el.checked) radioToKeep.set(el.name, el);
  }
  return focusable.filter((el) => {
    if (el instanceof HTMLInputElement && el.type === "radio" && el.name) {
      return radioToKeep.get(el.name) === el;
    }
    return true;
  });
}

export function useFocusTrap(containerRef: React.RefObject<HTMLElement | null>, active: boolean) {
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!active || !containerRef.current) return;

    returnFocusRef.current = document.activeElement as HTMLElement;
    const container = containerRef.current;
    activeTraps.add(container);

    const focusFirst = () => {
      // A dialog that focused its own field on mount (or a user already typing
      // in it) keeps that focus; stealing it a frame later misroutes keys.
      if (!isTopmost(container) || container.contains(document.activeElement)) return;
      const elements = getTabbableElements(container);
      if (elements.length > 0) {
        elements[0].focus();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !isTopmost(container)) return;

      const elements = getTabbableElements(container);
      if (elements.length === 0) return;

      // Move focus ourselves instead of trusting the browser's default. With a
      // dialog laid over another one, the native destination can fall through
      // to the controls behind it (#5686).
      e.preventDefault();
      const index = elements.indexOf(document.activeElement as HTMLElement);
      if (index === -1) {
        (e.shiftKey ? elements[elements.length - 1] : elements[0]).focus();
        return;
      }
      const step = e.shiftKey ? -1 : 1;
      elements[(index + step + elements.length) % elements.length].focus();
    };

    const observer = new MutationObserver(() => {
      if (!isTopmost(container)) return;
      const elements = getTabbableElements(container);
      if (elements.length > 0 && !container.contains(document.activeElement)) {
        elements[0].focus();
      }
    });

    observer.observe(container, { childList: true, subtree: true });
    container.addEventListener("keydown", handleKeyDown);

    requestAnimationFrame(focusFirst);

    return () => {
      activeTraps.delete(container);
      container.removeEventListener("keydown", handleKeyDown);
      observer.disconnect();
      if (returnFocusRef.current?.isConnected) {
        returnFocusRef.current.focus();
      }
    };
  }, [active, containerRef]);
}
