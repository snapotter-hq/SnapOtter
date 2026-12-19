import type { PluralForms } from "@snapotter/shared";

export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? `{${key}}`));
}

/** Format a byte count as GiB without trailing `.0` for whole numbers. */
export function formatGib(bytes: number): string {
  const gib = bytes / 1024 ** 3;
  const rounded = Math.round(gib * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

const pluralRulesCache = new Map<string, Intl.PluralRules>();

function getPluralRules(locale: string): Intl.PluralRules {
  const cached = pluralRulesCache.get(locale);
  if (cached) return cached;
  let rules: Intl.PluralRules;
  try {
    rules = new Intl.PluralRules(locale);
  } catch {
    // An unknown or malformed tag falls back to English categories rather
    // than throwing mid-render; the catalog still resolves to its own strings.
    rules = new Intl.PluralRules("en");
  }
  pluralRulesCache.set(locale, rules);
  return rules;
}

const EXTENDED_PLURAL_CATEGORIES = ["zero", "two", "few", "many"] as const;

/**
 * Picks the plural form for `count` in `locale`. When the catalog carries only
 * `one` and `other` the historical two-form rule is kept, so those locales
 * behave exactly as before. A locale with more forms (ru/uk/pl add few/many,
 * ar adds zero/two/few/many) asks `Intl.PluralRules` for the category and
 * falls back to `other` for any category the catalog omits (#1146).
 */
export function plural(count: number, forms: PluralForms, locale: string): string {
  const hasExtendedForm = EXTENDED_PLURAL_CATEGORIES.some(
    (category) => forms[category] !== undefined,
  );
  if (!hasExtendedForm) return count === 1 ? forms.one : forms.other;
  // A negative count is not a real quantity; keep the `other` form rather than
  // letting Intl select the singular.
  if (count < 0) return forms.other;
  const category = getPluralRules(locale).select(count);
  return forms[category] ?? forms.other;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const DATE_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
};

const TIME_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  hour: "2-digit",
  minute: "2-digit",
};

export function formatDate(date: Date | string | number, locale: string): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "---";
  try {
    return d.toLocaleDateString(locale, DATE_FORMAT_OPTIONS);
  } catch {
    return d.toLocaleDateString("en", DATE_FORMAT_OPTIONS);
  }
}

export function formatDateTime(date: Date | string | number, locale: string): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "---";
  try {
    return `${d.toLocaleDateString(locale, DATE_FORMAT_OPTIONS)} ${d.toLocaleTimeString(locale, TIME_FORMAT_OPTIONS)}`;
  } catch {
    return `${d.toLocaleDateString("en", DATE_FORMAT_OPTIONS)} ${d.toLocaleTimeString("en", TIME_FORMAT_OPTIONS)}`;
  }
}
