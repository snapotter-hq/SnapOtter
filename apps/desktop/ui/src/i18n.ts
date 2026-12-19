import type { TranslationKeys } from "@snapotter/shared";
import { en, SUPPORTED_LOCALES, TRANSLATION_LOADERS } from "@snapotter/shared";
import { useEffect, useState } from "react";
import { pickLocale } from "./text.js";

export type DesktopStrings = TranslationKeys["desktop"];

async function load(code: string): Promise<DesktopStrings> {
  const loader = TRANSLATION_LOADERS[code];
  if (code === "en" || !loader) return en.desktop;
  return (await loader()).desktop;
}

export function useStrings(): { t: DesktopStrings; locale: string; dir: "ltr" | "rtl" } {
  const [locale] = useState(() =>
    pickLocale(
      navigator.languages?.length ? navigator.languages : [navigator.language],
      SUPPORTED_LOCALES.map((l) => l.code),
    ),
  );
  const [t, setT] = useState<DesktopStrings>(en.desktop);
  useEffect(() => {
    let live = true;
    load(locale)
      .then((strings) => {
        if (live) setT(strings);
      })
      // A locale chunk that fails to load leaves the page in English, which
      // is what it already shows.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [locale]);
  const dir = SUPPORTED_LOCALES.find((l) => l.code === locale)?.dir ?? "ltr";
  return { t, locale, dir };
}
