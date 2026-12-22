import type { LucideIcon } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";

const ITEM_SELECTOR = "[role^=menuitem]:not([disabled])";

/**
 * Menu keys shared by the editor's menus: arrows wrap, Home and End jump,
 * Escape and Tab close. Returns false for keys the menu does not own.
 */
export function handleMenuKeyDown(
  event: ReactKeyboardEvent<HTMLElement>,
  menu: HTMLElement | null,
  close: (reason: "escape" | "tab") => void,
): boolean {
  const items = [...(menu?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? [])];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const focusAt = (index: number) =>
    items[(index + items.length) % items.length]?.focus({ preventScroll: true });
  switch (event.key) {
    case "ArrowDown":
      focusAt(at + 1);
      break;
    case "ArrowUp":
      focusAt(at < 0 ? -1 : at - 1);
      break;
    case "Home":
      focusAt(0);
      break;
    case "End":
      focusAt(items.length - 1);
      break;
    case "Escape":
      close("escape");
      break;
    case "Tab":
      close("tab");
      return true;
    default:
      return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export interface DropdownMenuItem {
  id: string;
  testId: string;
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
  /** Draws a divider above the item. */
  separatorBefore?: boolean;
}

interface DropdownMenuProps {
  label: string;
  toggleTestId: string;
  menuTestId: string;
  toggleClassName: string;
  toggleIcon: ReactNode;
  items: readonly DropdownMenuItem[];
}

/**
 * A toggle button with a role=menu popover. Opening moves focus into the menu
 * (the first item, or the last for ArrowUp on the toggle); Escape, choosing
 * an item or clicking outside closes it, and focus goes back to the toggle so
 * a dialog opened from an item returns there too.
 */
export function DropdownMenu({
  label,
  toggleTestId,
  menuTestId,
  toggleClassName,
  toggleIcon,
  items,
}: DropdownMenuProps) {
  const [open, setOpen] = useState<false | "first" | "last">(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const found = menuRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR);
    const target = open === "last" ? found?.[found.length - 1] : found?.[0];
    target?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  const closeToToggle = () => {
    setOpen(false);
    toggleRef.current?.focus({ preventScroll: true });
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={toggleRef}
        type="button"
        data-testid={toggleTestId}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open !== false}
        onClick={() => setOpen((v) => (v ? false : "first"))}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setOpen(event.key === "ArrowUp" ? "last" : "first");
        }}
        className={toggleClassName}
      >
        {toggleIcon}
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          data-testid={menuTestId}
          tabIndex={-1}
          onKeyDown={(event) =>
            handleMenuKeyDown(event, menuRef.current, (reason) =>
              reason === "escape" ? closeToToggle() : setOpen(false),
            )
          }
          className="absolute end-0 top-full z-50 mt-1 min-w-[13rem] rounded-md border border-border bg-card py-1 shadow-lg"
        >
          {items.map(({ id, testId, icon: Icon, label: itemLabel, onSelect, separatorBefore }) => (
            <div key={id}>
              {separatorBefore && <hr className="my-1 border-border" />}
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                data-testid={testId}
                onClick={() => {
                  closeToToggle();
                  onSelect();
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-sm text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
              >
                <Icon size={15} className="text-muted-foreground" aria-hidden="true" />
                {itemLabel}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
