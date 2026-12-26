import { ar } from "@snapotter/shared/i18n/ar.js";
import { en } from "@snapotter/shared/i18n/en.js";
import { fr } from "@snapotter/shared/i18n/fr.js";
import { ja } from "@snapotter/shared/i18n/ja.js";
import { pl } from "@snapotter/shared/i18n/pl.js";
import { ru } from "@snapotter/shared/i18n/ru.js";
import { uk } from "@snapotter/shared/i18n/uk.js";
import { describe, expect, it } from "vitest";
import { format, formatFileSize, plural } from "@/lib/format";

describe("format", () => {
  it("replaces single placeholder", () => {
    expect(format("Hello {name}", { name: "World" })).toBe("Hello World");
  });

  it("replaces multiple placeholders", () => {
    expect(format("{a} and {b}", { a: "X", b: "Y" })).toBe("X and Y");
  });

  it("replaces numeric values", () => {
    expect(format("{count} files", { count: 5 })).toBe("5 files");
  });

  it("preserves unmatched placeholders", () => {
    expect(format("Hello {name}", {})).toBe("Hello {name}");
  });

  it("handles empty template", () => {
    expect(format("", { name: "test" })).toBe("");
  });

  it("handles template with no placeholders", () => {
    expect(format("No placeholders here", { name: "test" })).toBe("No placeholders here");
  });
});

describe("plural", () => {
  const enForms = { one: "1 file", other: "{count} files" };

  it("returns the one form for count 1", () => {
    expect(plural(1, enForms, "en")).toBe("1 file");
  });

  it("returns the other form for count 0", () => {
    expect(plural(0, enForms, "en")).toBe("{count} files");
  });

  it("returns the other form for count > 1", () => {
    expect(plural(5, enForms, "en")).toBe("{count} files");
  });

  it("returns the other form for a negative count", () => {
    expect(plural(-1, enForms, "en")).toBe("{count} files");
  });

  it("falls back to other when a locale omits a category", () => {
    expect(plural(2, enForms, "ru")).toBe("{count} files");
  });

  it("falls back to English categories for an unknown locale", () => {
    expect(plural(1, enForms, "not-a-locale")).toBe("1 file");
    expect(plural(2, enForms, "not-a-locale")).toBe("{count} files");
  });

  // ru, uk and pl carry one/few/many (21 selects one in ru/uk, many in pl);
  // ar carries zero/one/two/few/many. A distinct label per category proves
  // Intl.PluralRules is choosing the form, not a count === 1 check (#1146).
  const categories = {
    zero: "ZERO",
    one: "ONE",
    two: "TWO",
    few: "FEW",
    many: "MANY",
    other: "OTHER",
  };

  it.each([
    ["ru", 1, "ONE"],
    ["ru", 2, "FEW"],
    ["ru", 5, "MANY"],
    ["ru", 21, "ONE"],
    ["ru", 0, "MANY"],
    ["uk", 1, "ONE"],
    ["uk", 2, "FEW"],
    ["uk", 5, "MANY"],
    ["uk", 21, "ONE"],
    ["uk", 0, "MANY"],
    ["pl", 1, "ONE"],
    ["pl", 2, "FEW"],
    ["pl", 5, "MANY"],
    ["pl", 21, "MANY"],
    ["pl", 0, "MANY"],
    ["ar", 1, "ONE"],
    ["ar", 2, "TWO"],
    ["ar", 5, "FEW"],
    ["ar", 21, "MANY"],
    ["ar", 0, "ZERO"],
  ] as const)("%s count %i selects %s", (locale, count, expected) => {
    expect(plural(count, categories, locale)).toBe(expected);
  });
});

describe("plural with the real catalogs", () => {
  // Proves the shipped catalog carries the category each locale's rules select,
  // so the fix is not just a synthetic forms object (#1146).
  it.each([
    ["ru", 1, "one", ru.automate.fileCount],
    ["ru", 2, "few", ru.automate.fileCount],
    ["ru", 5, "many", ru.automate.fileCount],
    ["ru", 21, "one", ru.automate.fileCount],
    ["ru", 0, "many", ru.automate.fileCount],
    ["uk", 1, "one", uk.automate.fileCount],
    ["uk", 2, "few", uk.automate.fileCount],
    ["uk", 5, "many", uk.automate.fileCount],
    ["uk", 21, "one", uk.automate.fileCount],
    ["uk", 0, "many", uk.automate.fileCount],
    ["pl", 1, "one", pl.automate.fileCount],
    ["pl", 2, "few", pl.automate.fileCount],
    ["pl", 5, "many", pl.automate.fileCount],
    ["pl", 21, "many", pl.automate.fileCount],
    ["pl", 0, "many", pl.automate.fileCount],
    ["ar", 1, "one", ar.automate.fileCount],
    ["ar", 2, "two", ar.automate.fileCount],
    ["ar", 5, "few", ar.automate.fileCount],
    ["ar", 21, "many", ar.automate.fileCount],
    ["ar", 0, "zero", ar.automate.fileCount],
  ] as const)("%s count %i uses its %s form", (locale, count, category, forms) => {
    expect(plural(count, forms, locale)).toBe(forms[category]);
  });

  it("keeps two-form English on one/other", () => {
    expect(plural(1, en.automate.fileCount, "en")).toBe(en.automate.fileCount.one);
    expect(plural(0, en.automate.fileCount, "en")).toBe(en.automate.fileCount.other);
    expect(plural(2, en.automate.fileCount, "en")).toBe(en.automate.fileCount.other);
  });

  it("keeps two-form locales on the historical rule where Intl differs", () => {
    // Intl calls 0 singular in French and 1 "other" in Japanese. Those locales
    // carry only one/other, so they must render exactly as they did before.
    expect(plural(0, fr.automate.fileCount, "fr")).toBe(fr.automate.fileCount.other);
    expect(plural(1, ja.automate.fileCount, "ja")).toBe(ja.automate.fileCount.one);
  });

  it.each([
    ["ru", 1, "Удалён 1 файл", ru.files.deletedCount],
    ["ru", 2, "Удалено 2 файла", ru.files.deletedCount],
    ["ru", 5, "Удалено 5 файлов", ru.files.deletedCount],
    ["ru", 21, "Удалён 21 файл", ru.files.deletedCount],
    ["uk", 1, "Видалено 1 файл", uk.files.deletedCount],
    ["uk", 2, "Видалено 2 файли", uk.files.deletedCount],
    ["uk", 5, "Видалено 5 файлів", uk.files.deletedCount],
    ["uk", 21, "Видалено 21 файл", uk.files.deletedCount],
    ["pl", 1, "Usunięto 1 plik", pl.files.deletedCount],
    ["pl", 2, "Usunięto 2 pliki", pl.files.deletedCount],
    ["pl", 5, "Usunięto 5 plików", pl.files.deletedCount],
    ["pl", 21, "Usunięto 21 plików", pl.files.deletedCount],
    ["ar", 0, "لم يتم حذف أي ملفات", ar.files.deletedCount],
    ["ar", 1, "تم حذف 1 ملف", ar.files.deletedCount],
    ["ar", 2, "تم حذف ملفين", ar.files.deletedCount],
    ["ar", 3, "تم حذف 3 ملفات", ar.files.deletedCount],
    ["ar", 11, "تم حذف 11 ملفًا", ar.files.deletedCount],
    ["ar", 100, "تم حذف 100 ملف", ar.files.deletedCount],
  ] as const)(
    "formats files.deletedCount for %s count %i (#6152)",
    (locale, count, expected, forms) => {
      expect(format(plural(count, forms, locale), { count })).toBe(expected);
    },
  );
});

describe("formatFileSize", () => {
  it("formats bytes", () => {
    expect(formatFileSize(500, "en")).toBe("500 B");
    expect(formatFileSize(1000, "en")).toBe("1000 B");
  });

  it("formats kilobytes", () => {
    expect(formatFileSize(2048, "en")).toBe("2.0 KB");
  });

  it("formats megabytes", () => {
    expect(formatFileSize(1536 * 1024, "en")).toBe("1.5 MB");
  });

  it("formats gigabytes", () => {
    expect(formatFileSize(2.5 * 1024 * 1024 * 1024, "en")).toBe("2.5 GB");
  });

  it("handles zero", () => {
    expect(formatFileSize(0, "en")).toBe("0 B");
  });

  it("uses the locale's decimal separator, grouping and unit symbol", () => {
    expect(formatFileSize(1536 * 1024, "de")).toBe("1,5 MB");
    expect(formatFileSize(2048, "de")).toBe("2,0 KB");
    expect(formatFileSize(1000, "de")).toBe("1.000 B");
    expect(formatFileSize(1536 * 1024, "fr")).toBe("1,5 Mo");
    expect(formatFileSize(2048, "fr")).toBe("2,0 ko");
    expect(formatFileSize(500, "fr")).toBe("500 o");
  });

  it("falls back to English for an unknown locale", () => {
    expect(formatFileSize(1536 * 1024, "bad_locale")).toBe("1.5 MB");
    expect(formatFileSize(1000, "bad_locale")).toBe("1000 B");
  });
});
