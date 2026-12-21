import {
  ArrowDownToLine,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Trash2,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { pasteInto } from "./paste";
import {
  canPaste,
  copySelection,
  deleteSelection,
  duplicateSelection,
  reorderSelection,
} from "./selection-actions";
import { useSelectionOverlay } from "./selection-overlay-store";

const EDGE_PX = 8;

interface Item {
  id: string;
  label: string;
  icon: ReactNode;
  run: () => void;
  separatorBefore?: boolean;
}

/**
 * The object menu opened by a right click or a long press on an object.
 * Fixed to the viewport at the pointer, nudged back inside the window.
 */
export function ObjectContextMenu() {
  const { t } = useTranslation();
  const menu = useSelectionOverlay((s) => s.menu);
  const closeMenu = useSelectionOverlay((s) => s.closeMenu);
  const hasSelection = usePdfEditorStore((s) => s.selection.length > 0);
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  /** Where focus was before the menu took it, to give it back on close. */
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const open = menu !== null && hasSelection;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!menu || !el) {
      setPosition(null);
      return;
    }
    if (!el.contains(document.activeElement)) {
      returnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    const { width, height } = el.getBoundingClientRect();
    setPosition({
      left: Math.max(EDGE_PX, Math.min(menu.clientX, window.innerWidth - width - EDGE_PX)),
      top: Math.max(EDGE_PX, Math.min(menu.clientY, window.innerHeight - height - EDGE_PX)),
    });
  }, [menu]);

  // Focus moves in once the menu is placed: a hidden element cannot take focus.
  useEffect(() => {
    const el = ref.current;
    if (!position || !el || el.contains(document.activeElement)) return;
    el.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus({ preventScroll: true });
  }, [position]);

  /** Close from the keyboard or an action: focus returns to where it was. */
  const closeAndReturn = () => {
    closeMenu();
    const back = returnFocusRef.current;
    returnFocusRef.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) closeMenu();
    };
    const onScroll = () => closeMenu();
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    const unsubscribe = usePdfEditorStore.subscribe((state, prev) => {
      if (state.tool !== prev.tool) closeMenu();
    });
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      unsubscribe();
    };
  }, [open, closeMenu]);

  if (!open) return null;

  const m = t.pdfEditor.selection;
  const items: Item[] = [
    { id: "copy", label: m.copy, icon: <Copy />, run: copySelection },
    { id: "duplicate", label: m.duplicate, icon: <CopyPlus />, run: duplicateSelection },
    ...(canPaste()
      ? [{ id: "paste", label: m.paste, icon: <ClipboardPaste />, run: () => pasteInto(null) }]
      : []),
    { id: "delete", label: m.delete, icon: <Trash2 />, run: deleteSelection },
    {
      id: "front",
      label: m.bringToFront,
      icon: <ArrowUpToLine />,
      run: () => reorderSelection("front"),
      separatorBefore: true,
    },
    {
      id: "forward",
      label: m.bringForward,
      icon: <ChevronUp />,
      run: () => reorderSelection("forward"),
    },
    {
      id: "backward",
      label: m.sendBackward,
      icon: <ChevronDown />,
      run: () => reorderSelection("backward"),
    },
    {
      id: "back",
      label: m.sendToBack,
      icon: <ArrowDownToLine />,
      run: () => reorderSelection("back"),
    },
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [
      ...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (index: number) => buttons[(index + buttons.length) % buttons.length]?.focus();
    switch (event.key) {
      case "ArrowDown":
        focusAt(at + 1);
        break;
      case "ArrowUp":
        focusAt(at - 1);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(buttons.length - 1);
        break;
      case "Escape":
      case "Tab":
        closeAndReturn();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={m.menu}
      data-testid="pe-object-menu"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (!ref.current?.contains(event.relatedTarget as Node | null)) closeMenu();
      }}
      className="fixed z-50 min-w-48 rounded-lg border border-border bg-card p-1 text-sm text-card-foreground shadow-lg"
      style={{
        left: position?.left ?? menu.clientX,
        top: position?.top ?? menu.clientY,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore && <hr className="my-1 border-border" />}
          <button
            type="button"
            role="menuitem"
            data-testid={`pe-object-menu-${item.id}`}
            onClick={() => {
              item.run();
              closeAndReturn();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-none [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
