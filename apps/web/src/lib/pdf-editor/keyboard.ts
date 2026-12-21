/** Keys typed into a field belong to the field, not to editor shortcuts. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (
    target.isContentEditable ||
    target.closest('[contenteditable]:not([contenteditable="false"])')
  ) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Whether a window-level editor shortcut must leave this key alone: already
 * handled, typed into a field, pressed inside a modal, or pressed while any
 * modal is open (focus may sit on the page behind it).
 */
export function shouldIgnoreShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || isEditableTarget(event.target)) return true;
  if (event.target instanceof Element && event.target.closest('[aria-modal="true"]')) return true;
  return document.querySelector('[aria-modal="true"]:not([hidden])') !== null;
}
