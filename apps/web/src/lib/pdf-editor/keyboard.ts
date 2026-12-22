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
export function shouldIgnoreShortcut(event: Pick<Event, "defaultPrevented" | "target">): boolean {
  if (event.defaultPrevented || isEditableTarget(event.target)) return true;
  if (event.target instanceof Element && event.target.closest('[aria-modal="true"]')) return true;
  return document.querySelector('[aria-modal="true"]:not([hidden])') !== null;
}

// Widgets that use arrows, Home/End or Delete themselves (WAI-ARIA patterns).
const OWN_KEYS_ROLES = [
  "tab",
  "tablist",
  "listbox",
  "option",
  "slider",
  "spinbutton",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "radio",
  "radiogroup",
  "grid",
  "gridcell",
  "tree",
  "treeitem",
  "combobox",
  "toolbar",
]
  .map((role) => `[role="${role}"]`)
  .join(",");

/**
 * Whether focus sits in a widget that owns the arrow, Home/End, Delete and
 * Backspace keys, so object editing shortcuts must leave them alone. Mark any
 * other such control with `data-owns-keys`.
 */
export function ownsNavigationKeys(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest(`${OWN_KEYS_ROLES},[data-owns-keys]`) !== null;
}

/** macOS, where Ctrl+click is the secondary (context menu) click. */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform ?? "");
}
