// scripts/i18n/translate.mjs
import { mkdirSync } from "node:fs";
import { ADAPTERS, resolveSurfaces } from "./adapters/registry.mjs";
import { collectPending, reportPending, runTranslation } from "./core.mjs";
import { batchResultTranslator, readDone, writePending } from "./lib/batch.mjs";
import { localeCodes } from "./lib/shared-i18n.mjs";

function parseArgs(argv) {
  const args = {
    surface: "all",
    locale: "all",
    engine: "claude-code",
    mode: "export",
    batchDir: ".i18n-batches",
    help: false,
    refreshStale: false,
  };
  for (const a of argv) {
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--export") args.mode = "export";
    else if (a === "--import") args.mode = "import";
    else if (a === "--dry-run") args.mode = "dry-run";
    else if (a === "--refresh-stale") args.refreshStale = true;
    else if (a.startsWith("--engine=")) args.engine = a.slice("--engine=".length);
    else if (a.startsWith("--surface=")) args.surface = a.slice("--surface=".length);
    else if (a.startsWith("--locale=")) args.locale = a.slice("--locale=".length);
    else if (a.startsWith("--batch-dir=")) args.batchDir = a.slice("--batch-dir=".length);
  }
  return args;
}

function resolveLocales(spec) {
  const all = localeCodes().filter((c) => c !== "en");
  if (spec === "all") return all;
  return spec
    .split(",")
    .map((s) => s.trim())
    .filter((c) => all.includes(c));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      [
        "Usage: tsx scripts/i18n/translate.mjs --export|--import|--dry-run [options]",
        "  --surface=all|<name,..>   default all",
        "  --locale=all|<code,..>    default all (minus en)",
        "  --engine=claude-code|api  default claude-code (no key). api needs ANTHROPIC_API_KEY.",
        "  --batch-dir=<path>        default .i18n-batches",
        "  --refresh-stale           re-export stale human-provenance units (import stamps them machine)",
        "",
        "Claude Code flow: --export writes pending masked strings; a Claude Code session",
        "translates each <surface>.<locale>.pending.json into <surface>.<locale>.done.json",
        "(keeping every mask token); --import restores, validates, and writes via adapters.",
        `Surfaces: ${Object.keys(ADAPTERS).join(", ") || "(none registered yet)"}`,
      ].join("\n"),
    );
    return;
  }

  const surfaces = resolveSurfaces(args.surface);
  const locales = resolveLocales(args.locale);
  if (surfaces.length === 0) {
    console.log("No adapters registered yet. Nothing to do.");
    return;
  }
  if (args.mode !== "dry-run") mkdirSync(args.batchDir, { recursive: true });

  for (const surface of surfaces) {
    const mod = await ADAPTERS[surface]();
    const adapter = mod.adapter;

    // dry-run reports and never writes: no anchors, no batch files, no locale
    // files (snapotter-hq/SnapOtter#916). extract() anchors in memory, so the
    // counts already match what a real run would see.
    if (args.mode === "dry-run") {
      const summary = await reportPending({ adapter, locales, refreshStale: args.refreshStale });
      console.log(`dry-run ${surface}:`, JSON.stringify(summary, null, 2));
      continue;
    }

    // Normalize the English source anchors here, on the write path where
    // mutating the tree is expected. The read-only parity check (i18n:check)
    // never does this, which is the whole point of moving it off extract()
    // (snapotter-hq/SnapOtter#870). Optional: only the docs adapter defines it.
    if (typeof adapter.persistSourceAnchors === "function") {
      await adapter.persistSourceAnchors();
    }

    if (args.mode === "export") {
      const units = await adapter.extract();
      for (const locale of locales) {
        const stored = await adapter.load(locale);
        const { pending } = collectPending(units, stored, { refreshStale: args.refreshStale });
        if (pending.length === 0) continue;
        const path = writePending(args.batchDir, surface, locale, pending);
        console.log(`export ${surface} ${locale}: ${pending.length} -> ${path}`);
      }
      continue;
    }

    if (args.mode === "import") {
      for (const locale of locales) {
        let doneMap;
        try {
          doneMap = readDone(args.batchDir, surface, locale);
        } catch {
          continue; // no done file for this locale yet
        }
        const summary = await runTranslation({
          adapter,
          locales: [locale],
          translate: batchResultTranslator(doneMap),
          refreshStale: args.refreshStale,
          log: (m) => process.stdout.write(`${m}\n`),
        });
        console.log(`import ${surface} ${locale}:`, JSON.stringify(summary[locale]));
      }
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
