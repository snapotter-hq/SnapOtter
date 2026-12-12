import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

interface NumberSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Slider granularity. The number input always steps by 1 so exact values stay reachable. */
  step?: number;
  /** Input granularity when the setting is not integral. Defaults to 1. */
  inputStep?: number;
  unit?: string;
  hint?: string;
  color?: string;
  className?: string;
  /**
   * Clamp typed values to min/max before handing them to onChange. Turn off for
   * settings the route normalises itself, such as the periodic hue rotation.
   */
  clampInput?: boolean;
}

/**
 * A range input for coarse changes plus an exact number entry, sharing one set
 * of limits (#5808). The slider is unclamped by the browser when a value typed
 * into the input sits between steps, so both controls stay in sync.
 */
export function NumberSlider({
  id,
  label,
  value,
  min,
  max,
  onChange,
  step = 1,
  inputStep = 1,
  unit,
  hint,
  color,
  className,
  clampInput = true,
}: NumberSliderProps) {
  const [draft, setDraft] = useState(String(value));
  const inputId = `${id}-input`;

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  const commit = () => {
    const next = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(next)) {
      setDraft(String(value));
      return;
    }
    const committed = clampInput ? clamp(next) : next;
    setDraft(String(committed));
    if (committed !== value) onChange(committed);
  };

  const handleInput = (raw: string) => {
    setDraft(raw);
    const next = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(next)) return;
    // Commit as you type only inside the range. Out-of-range drafts wait for
    // blur or Enter so typing "12" into a field with min 8 is not clamped to
    // "8" after the first keystroke.
    if (!clampInput || (next >= min && next <= max)) {
      if (next !== value) onChange(next);
    }
  };

  return (
    <div className={className}>
      <div className="flex justify-between items-center gap-2">
        <label htmlFor={id} className={cn("text-xs", color || "text-muted-foreground")}>
          {label}
          {hint && <span className="text-[10px] text-muted-foreground ms-1">({hint})</span>}
        </label>
        <span className="flex items-center gap-1 text-xs font-mono text-foreground tabular-nums">
          <input
            id={inputId}
            type="number"
            inputMode="decimal"
            min={clampInput ? min : undefined}
            max={clampInput ? max : undefined}
            step={inputStep}
            value={draft}
            aria-label={unit ? `${label} (${unit})` : label}
            onChange={(e) => handleInput(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              }
            }}
            className="w-24 px-1.5 py-0.5 text-end bg-muted border border-border rounded text-foreground tabular-nums"
          />
          {unit && <span aria-hidden="true">{unit}</span>}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full mt-0.5"
      />
    </div>
  );
}
