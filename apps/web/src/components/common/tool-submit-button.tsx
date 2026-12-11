import { useId } from "react";
import { cn } from "@/lib/utils";

/** Base styling for a tool's primary submit control. */
export const TOOL_SUBMIT_BUTTON_CLASS =
  "w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2";

export interface ToolSubmitButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> {
  disabled: boolean;
  /**
   * Why the button cannot run. Shown as visible helper text and linked with
   * aria-describedby while the button is disabled. Leave it out when the only
   * cause is that no file is loaded yet: the dropzone already says that.
   */
  disabledReason?: string;
  processing?: boolean;
  testId?: string;
}

export function ToolSubmitButton({
  disabled,
  disabledReason,
  processing = false,
  testId,
  children,
  className,
  type = "submit",
  ...rest
}: ToolSubmitButtonProps) {
  const reasonId = useId();
  const isDisabled = disabled || processing;
  // A running job is not a reason the person can act on.
  const reason = isDisabled && !processing ? disabledReason?.trim() : undefined;

  return (
    <div>
      <button
        {...rest}
        type={type}
        data-testid={testId}
        disabled={isDisabled}
        aria-busy={processing || undefined}
        aria-describedby={reason ? reasonId : undefined}
        className={cn(TOOL_SUBMIT_BUTTON_CLASS, className)}
      >
        {children}
      </button>
      {reason ? (
        <p
          id={reasonId}
          data-testid={testId ? `${testId}-reason` : undefined}
          className="mt-1 text-xs text-start text-muted-foreground"
        >
          {reason}
        </p>
      ) : null}
    </div>
  );
}
