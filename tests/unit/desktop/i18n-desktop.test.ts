import { describe, expect, it } from "vitest";
import { en, SUPPORTED_LOCALES } from "../../../packages/shared/src/i18n/index.js";

type Tree = { readonly [k: string]: string | Tree };

const modules = import.meta.glob("../../../packages/shared/src/i18n/*.ts", {
  eager: true,
}) as Record<string, Record<string, { desktop?: Tree }>>;

function leaves(tree: Tree, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([k, v]) =>
    typeof v === "string"
      ? [[`${prefix}${k}`, v] as [string, string]]
      : leaves(v, `${prefix}${k}.`),
  );
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/gu)].map((m) => m[1]).sort();
// Built from char codes so this file holds no dash characters itself.
const DASHES = [String.fromCharCode(0x2013), String.fromCharCode(0x2014)];

function desktopOf(code: string): Tree {
  const mod = modules[`../../../packages/shared/src/i18n/${code}.ts`];
  const name = code.replace(/-([a-zA-Z])/gu, (_, c: string) => c.toUpperCase());
  const t = mod?.[name] ?? mod?.[code];
  if (!t?.desktop) throw new Error(`${code} has no desktop strings`);
  return t.desktop;
}

describe("desktop strings", () => {
  const want = leaves(en.desktop as unknown as Tree);

  it("exist in English", () => {
    expect(want.length).toBeGreaterThan(60);
  });

  it.each(SUPPORTED_LOCALES.map((l) => l.code))(
    "%s has every key, filled, with English's placeholders",
    (code) => {
      const got = new Map(leaves(desktopOf(code)));
      expect([...got.keys()].sort()).toEqual(want.map(([k]) => k).sort());
      for (const [key, english] of want) {
        const value = got.get(key) ?? "";
        expect(value.trim(), `${code} ${key}`).not.toBe("");
        expect(placeholders(value), `${code} ${key}`).toEqual(placeholders(english));
        for (const d of DASHES) expect(value.includes(d), `${code} ${key} has a dash`).toBe(false);
        if (code === "th") expect(value, `${code} ${key}`).not.toMatch(/\.$/u);
        if (code === "hi") expect(value, `${code} ${key}`).not.toMatch(/\.$/u);
      }
    },
  );
});
