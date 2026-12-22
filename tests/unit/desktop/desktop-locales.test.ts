import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

// The text around the app that no TypeScript file holds: the Windows
// installer, the Linux app menu entry and the languages macOS is told about.
// i18n-desktop.test.ts covers the app's own strings.

const D = resolve(import.meta.dirname, "../../../apps/desktop/src-tauri");
const read = (p: string) => readFileSync(resolve(D, p), "utf8");
const codes = SUPPORTED_LOCALES.map((l) => l.code);
const translated = codes.filter((c) => c !== "en");

const NSIS_LANGUAGE: Record<string, string> = {
  ar: "Arabic",
  de: "German",
  en: "English",
  es: "Spanish",
  fr: "French",
  hi: "Hindi",
  id: "Indonesian",
  it: "Italian",
  ja: "Japanese",
  ko: "Korean",
  nl: "Dutch",
  pl: "Polish",
  "pt-BR": "PortugueseBR",
  ru: "Russian",
  sv: "Swedish",
  th: "Thai",
  tr: "Turkish",
  uk: "Ukrainian",
  vi: "Vietnamese",
  "zh-CN": "SimpChinese",
  "zh-TW": "TradChinese",
};

// Every string Tauri's installer template asks for, with the variables its
// English text holds. A key left out makes NSIS show an empty string.
const INSTALLER_STRINGS: Record<string, string[]> = {
  addOrReinstall: [],
  alreadyInstalled: [],
  alreadyInstalledLong: ["product", "VERSION"],
  appRunning: ["product"],
  appRunningOkKill: ["product", "$\\n"],
  chooseMaintenanceOption: [],
  chooseHowToInstall: ["product"],
  createDesktop: [],
  dontUninstall: [],
  dontUninstallDowngrade: [],
  failedToKillApp: ["product"],
  installingWebview2: [],
  newerVersionInstalled: ["product"],
  older: [],
  olderOrUnknownVersionInstalled: ["product", "$R4"],
  silentDowngrades: ["$\\n"],
  unableToUninstall: [],
  uninstallApp: ["product"],
  uninstallBeforeInstalling: [],
  unknown: [],
  webview2AbortError: [],
  webview2DownloadError: ["$0"],
  webview2DownloadSuccess: [],
  webview2Downloading: [],
  webview2InstallError: ["$1"],
  webview2InstallSuccess: [],
  deleteAppData: [],
};

const nsis = JSON.parse(read("tauri.windows.conf.json")).bundle.windows.nsis;

function installerStrings(language: string): Map<string, string> {
  const source = read(nsis.customLanguageFiles[language]);
  const lines = source.split("\n").filter((line) => line && !line.startsWith(";"));
  return new Map(
    lines.map((line) => {
      const match = line.match(/^LangString (\w+) \$\{LANG_(\w+)\} "([^"]+)"$/u);
      if (!match) throw new Error(`${language}: can't read ${line}`);
      expect(match[2], line).toBe(language.toUpperCase());
      return [match[1], match[3]];
    }),
  );
}

describe("Windows installer languages", () => {
  it("offers every language the app speaks", () => {
    const wanted = codes.map((code) => NSIS_LANGUAGE[code] ?? `no NSIS name for ${code}`);
    expect([...nsis.languages].sort()).toEqual(wanted.sort());
  });

  // tauri-bundler 2.10.4 has no text for these four, and skips them quietly
  // to English when the file isn't given.
  it("brings its own text for the languages Tauri lacks", () => {
    expect(Object.keys(nsis.customLanguageFiles)).toEqual(
      expect.arrayContaining(["Hindi", "Indonesian", "Polish", "Thai"]),
    );
  });

  it.each(Object.keys(nsis.customLanguageFiles))("has every string in %s", (language) => {
    const strings = installerStrings(language);
    expect([...strings.keys()].sort()).toEqual(Object.keys(INSTALLER_STRINGS).sort());
    for (const [key, text] of strings) {
      const variables = (text.match(/\$\{\w+\}|\{\{\w+\}\}|\$R\d|\$\d|\$\\n/gu) ?? [])
        .map((v) => v.replace(/^\$?\{+(\w+)\}+$/u, "$1"))
        .map((v) => (v === "PRODUCTNAME" || v === "product_name" ? "product" : v));
      expect(variables.sort(), key).toEqual([...INSTALLER_STRINGS[key]].sort());
      expect(text, key).not.toMatch(/\b(the|failed|unable|install(ed|ing)?|please)\b/iu);
      expect(text, key).not.toMatch(/[–—]/u);
    }
  });
});

describe("macOS languages", () => {
  // macOS names the two Chinese scripts, not the regions.
  const APPLE: Record<string, string> = { "zh-CN": "zh-Hans", "zh-TW": "zh-Hant" };

  it("tells macOS about every language the app speaks", () => {
    const list = read("Info.plist").match(
      /<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/u,
    );
    const declared = [...(list?.[1] ?? "").matchAll(/<string>(.+?)<\/string>/gu)].map((m) => m[1]);
    expect(declared.sort()).toEqual(codes.map((code) => APPLE[code] ?? code).sort());
  });
});

describe("Linux app menu entry", () => {
  const entry = read("linux/snapotter.desktop");
  const lines = entry.split("\n");

  it.each(["GenericName", "Comment", "Keywords"])("has %s in every language", (key) => {
    const english = lines.find((line) => line.startsWith(`${key}=`));
    expect(english).toBeDefined();
    const localized = new Map(
      lines.flatMap((line) => {
        const match = line.match(new RegExp(`^${key}\\[(.+?)\\]=(.+)$`, "u"));
        return match ? [[match[1], match[2]] as const] : [];
      }),
    );
    expect([...localized.keys()].sort()).toEqual(
      translated.map((code) => code.replace("-", "_")).sort(),
    );
    for (const [code, text] of localized) {
      expect(`${key}=${text}`, code).not.toBe(english);
      // A keyword list without the last semicolon is invalid.
      if (key === "Keywords") expect(text, code).toMatch(/;$/u);
    }
  });
});
