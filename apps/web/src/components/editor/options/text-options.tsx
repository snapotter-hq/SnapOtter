// apps/web/src/components/editor/options/text-options.tsx

import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Italic,
  Strikethrough,
  Type,
  Underline,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { cn } from "@/lib/utils";
import { useEditorStore } from "@/stores/editor-store";
import type { TextAttrs, TextCurve, TextCurveDirection } from "@/types/editor";
import { ensureFontLoaded, getAllFonts } from "../common/font-loader";
import { DEFAULT_TEXT_CURVE } from "../common/text-curve";

// ---------------------------------------------------------------------------
// Default attrs used when no text object is selected (next-text settings)
// ---------------------------------------------------------------------------

const DEFAULT_TEXT_ATTRS: TextAttrs = {
  x: 0,
  y: 0,
  text: "",
  fontFamily: "Arial",
  fontSize: 24,
  fontStyle: "normal",
  fontVariant: "normal",
  textDecoration: "",
  align: "left",
  fill: "#000000",
  lineHeight: 1.2,
  letterSpacing: 0,
  rotation: 0,
  opacity: 1,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function getSelectedTextAttrs(): TextAttrs | null {
  const { selectedObjectIds, objects } = useEditorStore.getState();
  if (selectedObjectIds.length !== 1) return null;
  const obj = objects.find((o) => o.id === selectedObjectIds[0] && o.type === "text");
  return obj ? (obj.attrs as TextAttrs) : null;
}

function updateSelected(partial: Partial<TextAttrs>) {
  const { selectedObjectIds } = useEditorStore.getState();
  for (const id of selectedObjectIds) {
    useEditorStore.getState().updateObject(id, partial);
  }
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function ToggleButton({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex items-center justify-center w-7 h-7 rounded transition-colors",
        active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

function NumberInput({
  value,
  min,
  max,
  step,
  label,
  onChange,
  width = "w-16",
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  label: string;
  onChange: (v: number) => void;
  width?: string;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      title={label}
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const n = Number.parseFloat(e.target.value);
        if (!Number.isNaN(n)) onChange(Math.max(min, Math.min(max, n)));
      }}
      className={cn(
        "h-7 rounded border border-border bg-background px-1.5 text-xs text-center",
        "focus:outline-none focus:ring-1 focus:ring-ring",
        width,
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Font Dropdown
// ---------------------------------------------------------------------------

function FontDropdown({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fonts = useMemo(() => getAllFonts(), []);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const handleSelect = useCallback(
    async (name: string) => {
      await ensureFontLoaded(name);
      onChange(name);
      setOpen(false);
    },
    [onChange],
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={t.a11y.fontFamily}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex items-center gap-1.5 h-7 px-2 rounded border border-border bg-background",
          "text-xs hover:bg-muted truncate max-w-[160px]",
        )}
        style={{ fontFamily: value }}
      >
        <Type size={12} className="shrink-0 text-muted-foreground" />
        <span className="truncate">{value}</span>
      </button>

      {open && (
        <div
          className={cn(
            "absolute top-full start-0 mt-1 z-50 w-56 max-h-72 overflow-y-auto",
            "rounded-md border border-border bg-popover shadow-md",
          )}
        >
          {/* System fonts */}
          <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
            {t.editor.options.text.systemFonts}
          </div>
          {fonts.system.map((name) => (
            <button
              type="button"
              key={name}
              onClick={() => handleSelect(name)}
              className={cn(
                "w-full text-start px-3 py-1.5 text-sm hover:bg-muted transition-colors",
                value === name && "bg-muted font-medium",
              )}
              style={{ fontFamily: name }}
            >
              {name}
            </button>
          ))}

          {/* Fonts bundled with the app (self-hosted, no network fetch) */}
          {fonts.selfHosted.length > 0 && (
            <>
              <div className="h-px bg-border my-1" />
              <div className="px-2 py-1 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                {t.editor.options.text.appFonts}
              </div>
              {fonts.selfHosted.map((name) => (
                <button
                  type="button"
                  key={name}
                  onClick={() => handleSelect(name)}
                  className={cn(
                    "w-full text-start px-3 py-1.5 text-sm hover:bg-muted transition-colors",
                    value === name && "bg-muted font-medium",
                  )}
                  style={{ fontFamily: name }}
                >
                  {name}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function TextOptions() {
  const { t } = useTranslation();
  const selectedObjectIds = useEditorStore((s) => s.selectedObjectIds);
  const objects = useEditorStore((s) => s.objects);

  // Derive current attrs from the selected text object, fall back to defaults
  const selectedAttrs = useMemo(() => {
    if (selectedObjectIds.length !== 1) return null;
    const obj = objects.find((o) => o.id === selectedObjectIds[0] && o.type === "text");
    return obj ? (obj.attrs as TextAttrs) : null;
  }, [selectedObjectIds, objects]);

  const selectedId = selectedObjectIds.length === 1 && selectedAttrs ? selectedObjectIds[0] : null;
  const committedTextBatchRef = useRef<string | null>(null);
  const prevSelectedIdRef = useRef<string | null>(selectedId);

  if (prevSelectedIdRef.current !== selectedId) {
    prevSelectedIdRef.current = selectedId;
    committedTextBatchRef.current = null;
  }

  const attrs = selectedAttrs ?? DEFAULT_TEXT_ATTRS;

  const isBold = attrs.fontStyle.includes("bold");
  const isItalic = attrs.fontStyle.includes("italic");
  const hasUnderline = attrs.textDecoration.includes("underline");
  const hasStrikethrough = attrs.textDecoration.includes("line-through");
  const isAreaText = attrs.wrap !== undefined;
  const curve = attrs.curve;

  const toggleBold = () => {
    const current = getSelectedTextAttrs();
    if (!current) return;
    const wasBold = current.fontStyle.includes("bold");
    const parts = current.fontStyle.split(" ").filter((p) => p !== "bold" && p !== "");
    if (!wasBold) parts.push("bold");
    updateSelected({ fontStyle: parts.join(" ") || "normal" });
  };

  const toggleItalic = () => {
    const current = getSelectedTextAttrs();
    if (!current) return;
    const wasItalic = current.fontStyle.includes("italic");
    const parts = current.fontStyle.split(" ").filter((p) => p !== "italic" && p !== "");
    if (!wasItalic) parts.push("italic");
    updateSelected({ fontStyle: parts.join(" ") || "normal" });
  };

  const toggleUnderline = () => {
    const current = getSelectedTextAttrs();
    if (!current) return;
    const had = current.textDecoration.includes("underline");
    const parts = current.textDecoration.split(" ").filter((p) => p !== "underline" && p !== "");
    if (!had) parts.push("underline");
    updateSelected({ textDecoration: parts.join(" ") || "none" });
  };

  const toggleStrikethrough = () => {
    const current = getSelectedTextAttrs();
    if (!current) return;
    const had = current.textDecoration.includes("line-through");
    const parts = current.textDecoration.split(" ").filter((p) => p !== "line-through" && p !== "");
    if (!had) parts.push("line-through");
    updateSelected({ textDecoration: parts.join(" ") || "none" });
  };

  const toggleTextMode = () => {
    const current = getSelectedTextAttrs();
    if (!current) return;
    if (current.wrap !== undefined) {
      // Switch to point text: remove width/height/wrap
      updateSelected({
        width: undefined,
        height: undefined,
        wrap: undefined,
      });
    } else {
      // Switch to area text
      updateSelected({
        width: 200,
        height: 100,
        wrap: "word",
      });
    }
  };

  const handleTextChange = (nextText: string) => {
    const current = getSelectedTextAttrs();
    if (!current || !selectedId) return;
    if (committedTextBatchRef.current !== selectedId) {
      if (nextText === current.text) return;
      useEditorStore.getState().commitHistory({ id: "editText" });
      committedTextBatchRef.current = selectedId;
    }
    updateSelected({ text: nextText });
  };

  const finishTextBatch = () => {
    committedTextBatchRef.current = null;
  };

  // Curve changes are discrete edits, so each one is an undo step. The numeric
  // inputs only update (like the other text properties) to keep a drag from
  // filling the history.
  //
  // The commit comes first: zundo snapshots the state as it stood when
  // `_historyVersion` bumps, so committing after the update would snapshot the
  // new curve and undo would restore the same thing.
  const commitCurveChange = (next: TextCurve | undefined) => {
    if (!getSelectedTextAttrs()) return;
    useEditorStore.getState().commitHistory({ id: "editText" });
    updateSelected({ curve: next });
  };

  const toggleCurve = () => {
    const current = getSelectedTextAttrs();
    if (!current) return;
    commitCurveChange(current.curve ? undefined : { ...DEFAULT_TEXT_CURVE });
  };

  const setCurveDirection = (direction: TextCurveDirection) => {
    const current = getSelectedTextAttrs();
    if (!current?.curve || current.curve.direction === direction) return;
    commitCurveChange({ ...current.curve, direction });
  };

  const updateCurve = (partial: Partial<TextCurve>) => {
    const current = getSelectedTextAttrs();
    if (!current?.curve) return;
    updateSelected({ curve: { ...current.curve, ...partial } });
  };

  return (
    <div className="flex items-center gap-2 flex-wrap" data-testid="text-options">
      {selectedAttrs && (
        <>
          <input
            type="text"
            data-testid="text-content-input"
            aria-label={t.editor.options.text.textContent}
            title={t.editor.options.text.textContent}
            value={selectedAttrs.text}
            onChange={(e) => handleTextChange(e.target.value)}
            onBlur={finishTextBatch}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                finishTextBatch();
                e.currentTarget.blur();
              }
            }}
            className={cn(
              "h-7 w-36 rounded border border-border bg-background px-2 text-xs",
              "focus:outline-none focus:ring-1 focus:ring-ring",
            )}
          />
          <div className="h-4 w-px bg-border" />
        </>
      )}

      {/* Font family */}
      <FontDropdown
        value={attrs.fontFamily}
        onChange={(name) => updateSelected({ fontFamily: name })}
      />

      {/* Font size */}
      <NumberInput
        value={attrs.fontSize}
        min={1}
        max={999}
        step={1}
        label={t.editor.options.text.fontSize}
        onChange={(v) => updateSelected({ fontSize: v })}
        width="w-14"
      />

      <div className="h-4 w-px bg-border" />

      {/* Bold / Italic / Underline / Strikethrough */}
      <div className="flex items-center gap-0.5">
        <ToggleButton active={isBold} onClick={toggleBold} label={t.editor.options.text.bold}>
          <Bold size={14} />
        </ToggleButton>
        <ToggleButton active={isItalic} onClick={toggleItalic} label={t.editor.options.text.italic}>
          <Italic size={14} />
        </ToggleButton>
        <ToggleButton
          active={hasUnderline}
          onClick={toggleUnderline}
          label={t.editor.options.text.underline}
        >
          <Underline size={14} />
        </ToggleButton>
        <ToggleButton
          active={hasStrikethrough}
          onClick={toggleStrikethrough}
          label={t.editor.options.text.strikethrough}
        >
          <Strikethrough size={14} />
        </ToggleButton>
      </div>

      <div className="h-4 w-px bg-border" />

      {/* Alignment */}
      <div className="flex items-center gap-0.5">
        <ToggleButton
          active={attrs.align === "left"}
          onClick={() => updateSelected({ align: "left" })}
          label={t.editor.options.text.alignLeft}
        >
          <AlignLeft size={14} />
        </ToggleButton>
        <ToggleButton
          active={attrs.align === "center"}
          onClick={() => updateSelected({ align: "center" })}
          label={t.editor.options.text.alignCenter}
        >
          <AlignCenter size={14} />
        </ToggleButton>
        <ToggleButton
          active={attrs.align === "right"}
          onClick={() => updateSelected({ align: "right" })}
          label={t.editor.options.text.alignRight}
        >
          <AlignRight size={14} />
        </ToggleButton>
      </div>

      <div className="h-4 w-px bg-border" />

      {/* Line height */}
      <div className="flex items-center gap-1">
        <span className="text-[10px] text-muted-foreground">LH</span>
        <NumberInput
          value={attrs.lineHeight}
          min={0.5}
          max={3.0}
          step={0.1}
          label={t.editor.options.text.lineHeight}
          onChange={(v) => updateSelected({ lineHeight: v })}
          width="w-14"
        />
      </div>

      {/* Letter spacing */}
      <div className="flex items-center gap-1">
        <span className="text-[10px] text-muted-foreground">LS</span>
        <NumberInput
          value={attrs.letterSpacing}
          min={-5}
          max={20}
          step={0.5}
          label={t.editor.options.text.letterSpacing}
          onChange={(v) => updateSelected({ letterSpacing: v })}
          width="w-14"
        />
      </div>

      <div className="h-4 w-px bg-border" />

      {/* Color swatch */}
      <label className="relative flex items-center" title={t.a11y.textColor}>
        <div
          className="w-6 h-6 rounded border border-border cursor-pointer"
          style={{ backgroundColor: attrs.fill }}
        />
        <input
          type="color"
          aria-label={t.a11y.textColor}
          value={attrs.fill}
          onChange={(e) => updateSelected({ fill: e.target.value })}
          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
        />
      </label>

      <div className="h-4 w-px bg-border" />

      {/* Point / Area text toggle */}
      <button
        type="button"
        title={
          isAreaText
            ? t.editor.options.text.switchToPointText
            : t.editor.options.text.switchToAreaText
        }
        aria-label={
          isAreaText
            ? t.editor.options.text.switchToPointText
            : t.editor.options.text.switchToAreaText
        }
        onClick={toggleTextMode}
        className={cn(
          "h-7 px-2 rounded border border-border text-xs transition-colors",
          "hover:bg-muted",
        )}
      >
        {isAreaText ? t.editor.options.text.area : t.editor.options.text.point}
      </button>

      <div className="h-4 w-px bg-border" />

      {/* Curved text: Konva TextPath along an arc */}
      <button
        type="button"
        data-testid="text-curve-toggle"
        title={t.editor.options.text.curveHint}
        aria-label={t.editor.options.text.curve}
        aria-pressed={curve !== undefined}
        onClick={toggleCurve}
        className={cn(
          "h-7 px-2 rounded border text-xs transition-colors",
          curve !== undefined
            ? "bg-primary text-primary-foreground border-primary"
            : "border-border hover:bg-muted",
        )}
      >
        {t.editor.options.text.curve}
      </button>

      {curve && (
        <>
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">R</span>
            <NumberInput
              value={curve.radius}
              min={10}
              max={10000}
              step={10}
              label={t.editor.options.text.curveRadius}
              onChange={(v) => updateCurve({ radius: v })}
              width="w-16"
            />
          </div>

          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">°</span>
            <NumberInput
              value={curve.angle}
              min={1}
              max={360}
              step={5}
              label={t.editor.options.text.curveAngle}
              onChange={(v) => updateCurve({ angle: v })}
              width="w-14"
            />
          </div>

          <div className="flex items-center gap-0.5">
            <ToggleButton
              active={curve.direction === "up"}
              onClick={() => setCurveDirection("up")}
              label={t.editor.options.text.curveTop}
            >
              <ArrowUp size={14} />
            </ToggleButton>
            <ToggleButton
              active={curve.direction === "down"}
              onClick={() => setCurveDirection("down")}
              label={t.editor.options.text.curveBottom}
            >
              <ArrowDown size={14} />
            </ToggleButton>
          </div>

          <div className="flex items-center gap-1">
            <span className="text-[10px] text-muted-foreground">S</span>
            <NumberInput
              value={curve.startOffset}
              min={0}
              max={10000}
              step={5}
              label={t.editor.options.text.curveStartOffset}
              onChange={(v) => updateCurve({ startOffset: v })}
              width="w-14"
            />
          </div>
        </>
      )}
    </div>
  );
}
