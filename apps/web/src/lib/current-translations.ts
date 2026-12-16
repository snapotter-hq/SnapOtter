// apps/web/src/lib/current-translations.ts
import { en, type TranslationKeys } from "@snapotter/shared";

// Stores run outside React and cannot call useTranslation(). I18nProvider
// keeps these in step with the active locale so a store can translate and
// pluralize copy at the moment an action or error happens.
let active: TranslationKeys = en;
let activeLocale = "en";

export function setCurrentTranslations(t: TranslationKeys, locale = "en"): void {
  active = t;
  activeLocale = locale;
}

export function currentTranslations(): TranslationKeys {
  return active;
}

export function currentLocale(): string {
  return activeLocale;
}
