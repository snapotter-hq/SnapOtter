import type { ApplyWarning, TranslationKeys } from "@snapotter/shared";
import { format } from "@/lib/format";

type WarningCode = ApplyWarning["code"];

/**
 * Editor copy for a save warning. The server's `message` is English detail
 * for logs; the user reads the translated sentence for its code, and an
 * unknown code (a newer server) gets the generic one.
 */
export function warningMessage(t: TranslationKeys, warning: Pick<ApplyWarning, "code">): string {
  const codes = t.pdfEditor.warnings.codes as Record<WarningCode, string>;
  return Object.hasOwn(codes, warning.code) ? codes[warning.code] : t.pdfEditor.warnings.unknown;
}

/** Copy naming the read-only form fields the save filled anyway. */
export function readOnlyFilledMessage(t: TranslationKeys, names: readonly string[]): string {
  return format(t.pdfEditor.warnings.readOnlyFilled, { names: names.join(", ") });
}

/** Copy for replace-all matches the save skipped because each crossed two differently styled spans. */
export function replaceSkippedMessage(t: TranslationKeys, count: number): string {
  return format(t.pdfEditor.warnings.replaceSkipped, { count });
}
