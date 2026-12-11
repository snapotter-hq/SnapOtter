import { describe, expect, it } from "vitest";
import { de } from "../../../packages/shared/src/i18n/de.js";

// German addresses the user with the formal "Sie" register throughout this
// locale. A handful of strings slipped into the informal "du" register over
// time, so the same screen rendered two voices. Every entry below is a du-only
// token: a pronoun, a second-person singular verb form, or an imperative that
// has no noun or formal-form collision in this file.
const INFORMAL_TOKENS = [
  /\bdu\b/i,
  /\bdein(?:e|en|em|er|es)?\b/i,
  /\bdir\b/i,
  /\bdich\b/i,
  /\beuch\b/i,
  /\beuer(?:e|en|em|er|es)?\b/i,
  /\bdürft\b/i,
  /\b(?:kannst|musst|darfst|willst|sollst|hast|bist|wirst|brauchst|möchtest|weißt|findest|siehst|gibst|nimmst|gehst|kommst|machst)\b/i,
  // "Versuche" is also the plural noun ("attempts"), so only match the
  // imperative when a verb object or continuation follows it.
  /\b[Vv]ersuche\s+(?:es|eine|einen|einem|ein|mit|den|dann)\b/,
  // "Stelle" is also the noun for "place" ("an gleicher Stelle").
  /\b[Ss]telle\s+(?:eine|einen|einem|ein|dir|sicher)\b/,
  /\b(?:verwende|installiere|wähle|prüfe|lösche|öffne|aktualisiere|gib|trage|speichere|entsperre|verringere|setze|nutze|klicke|ziehe|füge|ändere|reduziere|ersetze|kopiere|lade|lege|schließe|nimm|sag|schreib|lass|vereinfache|exportiere|bette|erstelle|erzeuge|aktiviere|deaktiviere|markiere|drehe|bearbeite|benenne|verbinde|sortiere|filtere|tippe|drücke|starte|mache|gehe|komme|beachte|denke|merke|erinnere|vergrößere|verkleinere|wische|überprüfe|kontrolliere|wiederhole|trenne|ordne|warte)\b/i,
];

function* strings(node: unknown, path: string): Generator<[string, string]> {
  if (typeof node === "string") {
    yield [path, node];
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      yield* strings(value, path ? `${path}.${key}` : key);
    }
  }
}

describe("de locale register (#5708)", () => {
  it("addresses the user with the formal Sie form, never du", () => {
    const offenders = [...strings(de, "")]
      .filter(([, text]) => INFORMAL_TOKENS.some((token) => token.test(text)))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("keeps the formal register represented in the locale", () => {
    const formal = [...strings(de, "")].filter(([, text]) => /\bSie\b/.test(text));
    expect(formal.length).toBeGreaterThan(100);
  });
});
