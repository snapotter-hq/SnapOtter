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

type FileSizeUnit = "byte" | "kilobyte" | "megabyte" | "gigabyte";

const fileSizeFormatters = new Map<string, Intl.NumberFormat>();

function getFileSizeFormatter(locale: string, unit: FileSizeUnit): Intl.NumberFormat {
  const key = `${locale}:${unit}`;
  const cached = fileSizeFormatters.get(key);
  if (cached) return cached;
  const options: Intl.NumberFormatOptions = {
    style: "unit",
    unit,
    unitDisplay: unit === "byte" ? "narrow" : "short",
    useGrouping: locale.toLowerCase().split("-")[0] !== "en",
    ...(unit === "byte"
      ? { maximumFractionDigits: 0 }
      : { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
  };
  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat(locale, options);
  } catch {
    formatter = new Intl.NumberFormat("en", { ...options, useGrouping: false });
  }
  fileSizeFormatters.set(key, formatter);
  return formatter;
}

function formatWithUnit(locale: string, value: number, unit: FileSizeUnit): string {
  let number = "";
  let symbol = "";
  for (const part of getFileSizeFormatter(locale, unit).formatToParts(value)) {
    if (part.type === "literal") continue;
    if (part.type === "unit") symbol = part.value === "kB" ? "KB" : part.value;
    else number += part.value;
  }
  return `${number} ${symbol}`;
}

export function formatFileSize(bytes: number, locale: string): string {
  if (bytes < 1024) return formatWithUnit(locale, bytes, "byte");
  const [divisor, unit]: [number, FileSizeUnit] =
    bytes >= 1024 ** 3
      ? [1024 ** 3, "gigabyte"]
      : bytes >= 1024 ** 2
        ? [1024 ** 2, "megabyte"]
        : [1024, "kilobyte"];
  return formatWithUnit(locale, bytes / divisor, unit);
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
