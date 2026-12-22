import {
  Copy,
  Highlighter,
  MessageSquarePlus,
  Spline,
  SquareX,
  Strikethrough,
  Underline,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useMediaQuery } from "@/hooks/use-mobile";
import { isMarkupSubtype, type MarkupSubtype } from "@/lib/pdf-editor/markup";
import type { ClientBox } from "@/lib/pdf-editor/text-selection";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  canRedactSelection,
  commentSelection,
  copySelectionText,
  markupSelection,
  redactSelection,
  watchRedactSelection,
} from "./markup-actions";
import { readTextSelection } from "./text-selection-dom";

const EDGE_PX = 8;
const GAP_PX = 8;

/**
 * The markup tools act on text the user selects: on release of the pointer
 * (mouse up or the end of a touch selection), and also when a markup tool is
 * picked while text is already selected.
 */
export function useMarkupToolSelection(): void {
  useEffect(() => {
    let timer = 0;
    const apply = () => {
      const { tool } = usePdfEditorStore.getState();
      if (isMarkupSubtype(tool)) markupSelection(tool, { select: false });
    };
    // The selection settles after the release event, so read it a tick later.
    const release = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 0);
    };
    document.addEventListener("pointerup", release);
    document.addEventListener("touchend", release);
    const unsubscribe = usePdfEditorStore.subscribe((state, previous) => {
      if (state.tool !== previous.tool && isMarkupSubtype(state.tool)) apply();
    });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerup", release);
      document.removeEventListener("touchend", release);
      unsubscribe();
    };
  }, []);
}

function PopoverButton({
  label,
  testId,
  onRun,
  children,
}: {
  label: string;
  testId: string;
  onRun: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      // Pressing a button must not clear the text selection it acts on.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onRun}
      className="flex h-9 min-w-9 items-center justify-center rounded-md px-2 text-foreground hover:bg-muted [&_svg]:h-4 [&_svg]:w-4"
    >
      {children}
    </button>
  );
}

/**
 * Actions for text selected with the select tool (or by a long press on a
 * phone): copy, the four markups, redact (when the redaction tool listens)
 * and comment. Floats above the selection, or below it on touch screens,
 * where the browser's own selection menu sits above.
 */
export function SelectionPopover() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.markup;
  const tools = t.pdfEditor.tools;
  const coarse = useMediaQuery("(pointer: coarse)");
  const tool = usePdfEditorStore((s) => s.tool);
  const canRedact = useSyncExternalStore(watchRedactSelection, canRedactSelection);
  const [anchor, setAnchor] = useState<ClientBox | null>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    let pressed = false;
    const update = () => {
      if (pressed || usePdfEditorStore.getState().tool !== "select") {
        setAnchor(null);
        return;
      }
      setAnchor(readTextSelection(window.getSelection())?.bounds ?? null);
    };
    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    };
    const down = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      pressed = true;
      setAnchor(null);
    };
    const up = () => {
      pressed = false;
      schedule();
    };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("touchend", up, true);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", schedule);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("touchend", up, true);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
    };
  }, []);

  useEffect(() => {
    if (tool !== "select") setAnchor(null);
  }, [tool]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!anchor || !el) {
      setPosition(null);
      return;
    }
    const { width, height } = el.getBoundingClientRect();
    const centre = (anchor.left + anchor.right) / 2;
    const above = anchor.top - GAP_PX - height;
    const below = anchor.bottom + GAP_PX;
    const fitsAbove = above >= EDGE_PX;
    const fitsBelow = below + height <= window.innerHeight - EDGE_PX;
    const top = (coarse ? fitsBelow || !fitsAbove : !fitsAbove && fitsBelow) ? below : above;
    setPosition({
      left: Math.max(EDGE_PX, Math.min(centre - width / 2, window.innerWidth - width - EDGE_PX)),
      top: Math.max(EDGE_PX, Math.min(top, window.innerHeight - height - EDGE_PX)),
    });
  }, [anchor, coarse]);

  if (!anchor) return null;
  const run = (action: () => void) => () => {
    action();
    setAnchor(null);
  };
  const markup = (subtype: MarkupSubtype) => run(() => markupSelection(subtype));

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={labels.selectionActions}
      data-testid="pe-selection-popover"
      className="fixed z-50 flex items-center gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      style={
        position
          ? { left: position.left, top: position.top }
          : { left: 0, top: 0, visibility: "hidden" }
      }
    >
      <PopoverButton
        label={labels.copy}
        testId="pe-selection-copy"
        onRun={run(() => {
          // A refused clipboard permission is the user's choice; there is nothing to report.
          copySelectionText().catch(() => {});
        })}
      >
        <Copy />
      </PopoverButton>
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <PopoverButton
        label={tools.highlight}
        testId="pe-selection-highlight"
        onRun={markup("highlight")}
      >
        <Highlighter />
      </PopoverButton>
      <PopoverButton
        label={tools.underline}
        testId="pe-selection-underline"
        onRun={markup("underline")}
      >
        <Underline />
      </PopoverButton>
      <PopoverButton
        label={tools.strikeout}
        testId="pe-selection-strikeout"
        onRun={markup("strikeout")}
      >
        <Strikethrough />
      </PopoverButton>
      <PopoverButton
        label={tools.squiggly}
        testId="pe-selection-squiggly"
        onRun={markup("squiggly")}
      >
        <Spline />
      </PopoverButton>
      {canRedact && (
        <PopoverButton
          label={tools.redact}
          testId="pe-selection-redact"
          onRun={run(redactSelection)}
        >
          <SquareX />
        </PopoverButton>
      )}
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      <PopoverButton
        label={labels.comment}
        testId="pe-selection-comment"
        onRun={run(commentSelection)}
      >
        <MessageSquarePlus />
      </PopoverButton>
    </div>
  );
}
