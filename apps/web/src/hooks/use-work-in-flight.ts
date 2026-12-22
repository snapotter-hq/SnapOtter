import { SECTIONS } from "@snapotter/shared";
import { useLocation } from "react-router";
import { useBase64Store } from "@/stores/base64-store";
import { useCollageStore } from "@/stores/collage-store";
import { useDuplicateStore } from "@/stores/duplicate-store";
import { useEditorStore } from "@/stores/editor-store";
import { useFileStore } from "@/stores/file-store";
import { useHtmlToImageStore } from "@/stores/html-to-image-store";
import { useMemeStore } from "@/stores/meme-store";
import { usePassportPhotoStore } from "@/stores/passport-photo-store";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { usePdfToImageStore } from "@/stores/pdf-to-image-store";
import { useSplitStore } from "@/stores/split-store";
import {
  base64FileKey,
  base64ResultKey,
  collageResultKey,
  duplicateResultKey,
  htmlToImageResultKey,
  isUnclaimed,
  memeResultKey,
  passportPhotoResultKey,
  pdfToImagePageKey,
  pdfToImageResultKey,
  type ResultKey,
  splitResultKey,
  splitTileKeys,
  useToolResultClaims,
} from "@/stores/tool-result-claims";

/**
 * One unclaimed result the guard can offer to download before leaving.
 *
 * A closed union, so a consumer that switches on `kind` cannot silently skip a
 * value that carries neither a url nor a blob. `kind` also tells a caller which
 * case it is holding without inferring it from the array's shape: only a zip
 * claims the whole batch.
 */
export type GuardDownload =
  | {
      kind: "result";
      /** The file-store entry this came from. Carried so a caller claims the
       *  entries it actually downloaded, rather than re-reading the store a
       *  tick later and claiming a result that landed in between. */
      index: number;
      /** Usually an API download URL from the server, and a blob URL after a
       *  batch run settles from the zip. Hand it to triggerDownload; it is not
       *  always revocable and the store owns it. */
      url: string;
      filename: string;
    }
  | { kind: "zip"; blob: Blob; filename: string };

export type WorkReason =
  | { kind: "processing" }
  | { kind: "unsaved"; downloads: GuardDownload[] }
  | { kind: "editor-dirty" };

const SECTION_IDS = new Set<string>(SECTIONS.map((s) => s.id));

/**
 * The tools whose results never reach the file store: each keeps them in a
 * store of its own, so the file-store checks below can never see them.
 *
 * Exported for the drift test, which walks the tool catalog and fails when a
 * tool that bypasses useToolProcessor is neither listed here nor explicitly
 * exempted. Without that, the next tool to invent its own store goes unguarded
 * and nothing says so.
 *
 * qr-generate and barcode-generate are deliberately absent: their stores hold
 * the typed config, not a result, and the image is redrawn client-side the
 * moment the page comes back, so leaving costs nothing.
 */
export const OWN_STORE_TOOL_IDS = [
  "collage",
  "find-duplicates",
  "html-to-image",
  "image-to-base64",
  "meme-generator",
  "passport-photo",
  "pdf-to-image",
  "split",
] as const;

/**
 * Tools whose file-store processedUrl is not a result.
 *
 * compare puts a blob url of the SECOND input image there so the before/after
 * slider can show the two originals (compare-settings.tsx). The checks below
 * key on processedUrl and cannot tell that apart from a result, so offering it
 * would hand the user image B under image A's name (setProcessedUrl leaves
 * processedFilename null) and then claim the entry, which silences the guard on
 * the real diff: that url lives in the panel's own state, where nothing here
 * can reach it.
 *
 * So these warn with nothing to download, like the own-store tools above. The
 * empty list is the point, not an oversight to be filled in later.
 *
 * Exported for the drift test, which counts these as covered.
 */
export const WARN_ONLY_TOOL_IDS = new Set<string>(["compare"]);

type OwnStoreToolId = (typeof OWN_STORE_TOOL_IDS)[number];

/** What one of those stores says about the page: mid-run, or holding a result. */
interface OwnStoreWork {
  busy: boolean;
  /**
   * Which result is sitting there, or null for none. Not a boolean: the guard
   * compares it against the one the user took, and a run that produces a new
   * result produces a new key, so the claim lapses on its own
   * (stores/tool-result-claims.ts).
   */
  key: ResultKey;
  /**
   * The keys of the result's parts, where the user can take them one at a time
   * (a tile, a page, one file's text). Taking all of them takes the result.
   * Absent where there is no such control, or where the parts on screen are
   * not the whole result (#1127).
   */
  items?: readonly ResultKey[];
}

/**
 * Lowercase, and drop one trailing slash, so "/EDITOR/" matches "/editor". "/"
 * stays itself. React Router matches routes case-insensitively unless a route
 * opts in to caseSensitive, which none here do, so "/EDITOR" renders the editor
 * and the guard has to recognise it.
 *
 * Exported because the navigation blocker compares pathnames too. Both halves
 * of the guard have to spell a path the same way or they disagree about which
 * page you are on.
 */
export function normalizePath(pathname: string): string {
  const lower = pathname.toLowerCase();
  return lower.length > 1 && lower.endsWith("/") ? lower.slice(0, -1) : lower;
}

/**
 * The tool id from a "/:section/:toolId" route, or null anywhere else. The
 * filter drops the empty segment a trailing slash leaves behind.
 */
export function toolIdFromPath(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  return parts.length === 2 && SECTION_IDS.has(parts[0]) ? parts[1] : null;
}

/**
 * The routes that own file-store state. The store is global and only
 * tool-page clears it, so an unscoped guard would fire on unrelated pages
 * visited after a run.
 */
function ownsFileStore(pathname: string): boolean {
  return pathname === "/automate" || toolIdFromPath(pathname) !== null;
}

/**
 * Whether leaving this page right now throws work away, and what could be
 * downloaded first. Returns null when there is nothing to lose.
 *
 * The return value is rebuilt every render and is never referentially stable,
 * so it is not a change signal: key on `reason !== null`, not on the object
 * identity. Memoizing would not help, because `entries` is itself a fresh array
 * on exactly the updates that matter here.
 */
export function useWorkInFlight(): WorkReason | null {
  const { pathname } = useLocation();
  const processing = useFileStore((s) => s.processing);
  const entries = useFileStore((s) => s.entries);
  const batchZipBlob = useFileStore((s) => s.batchZipBlob);
  const batchZipFilename = useFileStore((s) => s.batchZipFilename);
  const batchZipClaimed = useFileStore((s) => s.batchZipClaimed);
  const editorDirty = useEditorStore((s) => s.isDirty);
  const pdfEditorDirty = usePdfEditorStore((s) => s.dirty);
  const claimed = useToolResultClaims((s) => s.claimed);

  // The stores behind OWN_STORE_TOOL_IDS. Subscribed unconditionally, as the
  // rules of hooks require; the route decides which one is worth reading.
  const collagePhase = useCollageStore((s) => s.phase);
  const collageResultUrl = useCollageStore((s) => s.resultUrl);
  const duplicateScanning = useDuplicateStore((s) => s.scanning);
  const duplicateResults = useDuplicateStore((s) => s.results);
  const captureRunning = useHtmlToImageStore((s) => s.capturing);
  const captureResultUrl = useHtmlToImageStore((s) => s.resultUrl);
  const base64Processing = useBase64Store((s) => s.processing);
  const base64Results = useBase64Store((s) => s.results);
  const memeGenerating = useMemeStore((s) => s.generating);
  const memeResultUrl = useMemeStore((s) => s.resultUrl);
  const passportAnalyzing = usePassportPhotoStore((s) => s.analyzing);
  const passportGenerating = usePassportPhotoStore((s) => s.generating);
  const passportResult = usePassportPhotoStore((s) => s.generateResult);
  const pdfToImageProcessing = usePdfToImageStore((s) => s.processing);
  const pdfToImageResults = usePdfToImageStore((s) => s.results);
  const pdfToImageZipUrl = usePdfToImageStore((s) => s.zipUrl);
  const splitProcessing = useSplitStore((s) => s.processing);
  const splitTiles = useSplitStore((s) => s.tiles);
  const splitZipBlobUrl = useSplitStore((s) => s.zipBlobUrl);
  const splitRunFileCount = useSplitStore((s) => s.runFileCount);

  const path = normalizePath(pathname);

  if (ownsFileStore(path)) {
    // Ahead of the file store, which for these tools holds the input and never
    // the answer. A tool that lands nothing here still falls through, so this
    // only ever adds coverage.
    const ownStoreWork: Record<OwnStoreToolId, OwnStoreWork> = {
      collage: { busy: collagePhase === "processing", key: collageResultKey(collageResultUrl) },
      "find-duplicates": { busy: duplicateScanning, key: duplicateResultKey(duplicateResults) },
      "html-to-image": { busy: captureRunning, key: htmlToImageResultKey(captureResultUrl) },
      "image-to-base64": {
        busy: base64Processing,
        key: base64ResultKey(base64Results),
        items: base64Results.map(base64FileKey),
      },
      "meme-generator": { busy: memeGenerating, key: memeResultKey(memeResultUrl) },
      // Both requests count as a run: the analysis is a face-detection job the
      // user waits on. Only the generated photo counts as a result, though. The
      // analysis lands on its own the moment a file is dropped, so warning about
      // it would fire on a page nobody has run anything on.
      "passport-photo": {
        busy: passportAnalyzing || passportGenerating,
        key: passportPhotoResultKey(passportResult),
      },
      "pdf-to-image": {
        busy: pdfToImageProcessing,
        key: pdfToImageResultKey(pdfToImageResults, pdfToImageZipUrl),
        items: pdfToImageResults?.map(pdfToImagePageKey),
      },
      split: {
        busy: splitProcessing,
        key: splitResultKey(splitTiles, splitZipBlobUrl),
        items: splitTileKeys(splitTiles, splitRunFileCount),
      },
    };

    // Widened on the way out, not on the way in: the Record above is keyed by
    // OwnStoreToolId so a new id there has to bring its store reading with it.
    const byToolId: Record<string, OwnStoreWork | undefined> = ownStoreWork;
    const toolId = toolIdFromPath(path);
    if (toolId) {
      const own = byToolId[toolId];
      if (own?.busy) return { kind: "processing" };
      // Warn only. These results come in too many shapes (two kinds of zip,
      // three plain urls, text, a report) to offer as downloads from here.
      // Quiet once the user has taken this result, and loud again the moment a
      // run produces another one (#1123).
      if (own && isUnclaimed(own.key, claimed[toolId], own.items)) {
        return { kind: "unsaved", downloads: [] };
      }
    }

    if (processing) return { kind: "processing" };

    // Warn, but offer nothing: what sits in processedUrl here is an input, not
    // a result. See WARN_ONLY_TOOL_IDS. The claim still counts, because the
    // panel's own download link claims the entry when the user takes the real
    // result.
    if (toolId && WARN_ONLY_TOOL_IDS.has(toolId)) {
      const unsaved = entries.some((e) => e.processedUrl && !e.claimed);
      return unsaved ? { kind: "unsaved", downloads: [] } : null;
    }

    // Nothing gates the zip on the entries having results. A batch settles by
    // storing the zip first and filling in per-entry results after, so a run
    // that fails that second half leaves a real, downloadable zip behind with
    // no entry carrying a processedUrl. Changing the file set or starting a
    // new batch run already clears an earlier zip (#1806), so there is no
    // stale zip left to screen out.
    if (batchZipBlob && !batchZipClaimed) {
      return {
        kind: "unsaved",
        downloads: [
          { kind: "zip", blob: batchZipBlob, filename: batchZipFilename ?? "processed-files.zip" },
        ],
      };
    }

    // Key on processedUrl, NOT on status === "completed". A result is a thing
    // the user can lose; a status is not.
    const downloads: GuardDownload[] = entries.flatMap((e, index) =>
      e.processedUrl && !e.claimed
        ? [
            {
              kind: "result" as const,
              index,
              url: e.processedUrl,
              filename: e.processedFilename ?? e.file.name,
            },
          ]
        : [],
    );
    if (downloads.length > 0) return { kind: "unsaved", downloads };
  }

  if (path === "/editor" && editorDirty) return { kind: "editor-dirty" };
  if (path === "/pdf-editor" && pdfEditorDirty) return { kind: "editor-dirty" };

  return null;
}
