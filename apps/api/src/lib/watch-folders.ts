import { randomUUID } from "node:crypto";
import { constants as fsConstants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, extname, join, sep } from "node:path";
import { SafeError } from "@snapotter/shared";

export type WatchProcessedAction = "skip" | "move";

export const WATCH_PROCESSED_DIR = ".processed";
const MAX_WATCH_SUBPATH_LENGTH = 255;

function watchError(message: string, code: string, statusCode = 400): SafeError {
  return new SafeError(message, {
    kind: "operational",
    code,
    statusCode,
  });
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validate and normalize a relative watch-folder subpath under WATCH_FOLDERS_ROOT.
 *
 * Rejects absolute paths, Windows drive letters, backslashes, empty or `..`/`.`
 * segments, and hidden dot-segments (such as `.processed` or `.git`).
 */
export function normalizeWatchSubpath(raw: string, fieldLabel = "folder"): string {
  let trimmed = raw.trim();
  while (trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  if (!trimmed) {
    throw watchError(`${fieldLabel} is required`, "INVALID_WATCH_FOLDER");
  }
  if (trimmed.length > MAX_WATCH_SUBPATH_LENGTH) {
    throw watchError(
      `${fieldLabel} must be ${MAX_WATCH_SUBPATH_LENGTH} characters or fewer`,
      "INVALID_WATCH_FOLDER",
    );
  }
  if (hasControlChars(trimmed)) {
    throw watchError(`${fieldLabel} cannot contain control characters`, "INVALID_WATCH_FOLDER");
  }
  if (trimmed.includes("\\") || trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed)) {
    throw watchError(
      `${fieldLabel} must be a relative subfolder inside WATCH_FOLDERS_ROOT`,
      "INVALID_WATCH_FOLDER",
    );
  }

  const segments = trimmed.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw watchError(
        `${fieldLabel} must be a clean relative subfolder without '..' or '.' segments`,
        "INVALID_WATCH_FOLDER",
      );
    }
    if (seg.startsWith(".")) {
      throw watchError(`${fieldLabel} cannot target hidden dot-folders`, "INVALID_WATCH_FOLDER");
    }
  }

  return segments.join("/");
}

/**
 * Reject identical or nested input/output watch paths that would re-ingest
 * processed outputs on subsequent ticks.
 */
export function assertDisjointWatchDirs(inputSubpath: string, outputSubpath: string): void {
  const normIn = normalizeWatchSubpath(inputSubpath, "inputDir");
  const normOut = normalizeWatchSubpath(outputSubpath, "outputDir");
  if (normIn === normOut) {
    throw watchError("inputDir and outputDir cannot be the same folder", "WATCH_FOLDERS_OVERLAP");
  }
  if (normOut.startsWith(`${normIn}/`) || normIn.startsWith(`${normOut}/`)) {
    throw watchError(
      "inputDir and outputDir cannot overlap or nest inside each other",
      "WATCH_FOLDERS_OVERLAP",
    );
  }
}

/**
 * The folder under WATCH_FOLDERS_ROOT a user's schedule paths are written
 * relative to: their own username folder, or "" (the whole root) for an admin.
 * A username that is not a clean single folder name has no folder, so it can't
 * schedule rather than land somewhere shared.
 */
export function userWatchBase(user: { username: string; role: string }): string {
  if (user.role === "admin") return "";
  const base = normalizeWatchSubpath(user.username, "username");
  if (base.includes("/")) {
    throw watchError("This account's username can't be used as a folder", "INVALID_WATCH_FOLDER");
  }
  return base;
}

/** An owner-relative watch path as it sits under WATCH_FOLDERS_ROOT. */
export function joinWatchBase(base: string, subpath: string): string {
  return base ? `${base}/${subpath}` : subpath;
}

/** Whether two normalized watch subpaths are the same folder or one holds the other. */
export function watchPathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function isStrictlyInside(parentReal: string, childReal: string): boolean {
  const prefix = parentReal.endsWith(sep) ? parentReal : `${parentReal}${sep}`;
  return childReal !== parentReal && childReal.startsWith(prefix);
}

async function resolveWatchRoot(configuredRoot: string): Promise<string> {
  const trimmed = configuredRoot.trim();
  if (!trimmed) {
    throw watchError(
      "Watch folders are disabled on this server. Set WATCH_FOLDERS_ROOT to enable scheduled pipelines.",
      "WATCH_FOLDERS_DISABLED",
      409,
    );
  }

  await mkdir(trimmed, { recursive: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "EEXIST") {
      throw watchError(
        "WATCH_FOLDERS_ROOT could not be initialized on the server",
        "WATCH_FOLDERS_UNAVAILABLE",
        503,
      );
    }
  });

  const rootStat = await lstat(trimmed).catch(() => null);
  if (!rootStat) {
    throw watchError(
      "WATCH_FOLDERS_ROOT does not exist on the server",
      "WATCH_FOLDERS_UNAVAILABLE",
      503,
    );
  }

  const rootReal = await realpath(trimmed);
  const realStat = await lstat(rootReal);
  if (!realStat.isDirectory()) {
    throw watchError(
      "WATCH_FOLDERS_ROOT must point to a directory",
      "WATCH_FOLDERS_UNAVAILABLE",
      503,
    );
  }
  return rootReal;
}

async function resolveContainedSubdir(
  rootReal: string,
  normalizedSubpath: string,
  fieldLabel: string,
  create: boolean,
): Promise<string> {
  let current = rootReal;
  for (const rawSegment of normalizedSubpath.split("/")) {
    // normalizeWatchSubpath already refused separators and dots; basename keeps
    // the join below to a single path component whatever reaches it.
    const segment = basename(rawSegment);
    if (segment !== rawSegment || !segment || segment === "." || segment === "..") {
      throw watchError(`${fieldLabel} is not a clean relative folder`, "INVALID_WATCH_FOLDER");
    }
    const nextPath = join(current, segment);
    const st = await lstat(nextPath).catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return null;
      throw err;
    });

    if (!st) {
      if (!create) {
        throw watchError(
          `${fieldLabel} "${normalizedSubpath}" does not exist under WATCH_FOLDERS_ROOT`,
          "WATCH_FOLDER_NOT_FOUND",
        );
      }
      await mkdir(nextPath);
    } else if (st.isSymbolicLink()) {
      throw watchError(
        `Symlinks are not allowed inside watch folders (${fieldLabel})`,
        "WATCH_FOLDER_SYMLINK",
      );
    } else if (!st.isDirectory()) {
      throw watchError(
        `${fieldLabel} "${normalizedSubpath}" is not a directory`,
        "INVALID_WATCH_FOLDER",
      );
    }

    current = nextPath;
  }

  const targetReal = await realpath(current);
  if (!isStrictlyInside(rootReal, targetReal)) {
    throw watchError(`${fieldLabel} resolves outside WATCH_FOLDERS_ROOT`, "WATCH_FOLDER_ESCAPE");
  }
  return targetReal;
}

export interface ResolvedWatchFolders {
  rootReal: string;
  inputDir: string;
  outputDir: string;
  inputReal: string;
  outputReal: string;
}

/**
 * Validate, optionally create, and realpath-verify both inputDir and outputDir
 * strictly within WATCH_FOLDERS_ROOT.
 */
export async function resolveWatchFolders(
  configuredRoot: string,
  rawInputDir: string,
  rawOutputDir: string,
  opts: { create?: boolean; base?: string } = {},
): Promise<ResolvedWatchFolders> {
  const inputDir = normalizeWatchSubpath(rawInputDir, "inputDir");
  const outputDir = normalizeWatchSubpath(rawOutputDir, "outputDir");
  assertDisjointWatchDirs(inputDir, outputDir);

  const rootReal = await resolveWatchRoot(configuredRoot);
  const create = opts.create ?? true;
  // A user's folders live inside their own folder, which is resolved (and
  // symlink-checked) first, so nothing they write can climb out of it.
  const baseReal = opts.base
    ? await resolveContainedSubdir(rootReal, opts.base, "Your watch folder", create)
    : rootReal;
  const inputReal = await resolveContainedSubdir(baseReal, inputDir, "inputDir", create);
  const outputReal = await resolveContainedSubdir(baseReal, outputDir, "outputDir", create);

  if (
    inputReal === outputReal ||
    isStrictlyInside(inputReal, outputReal) ||
    isStrictlyInside(outputReal, inputReal)
  ) {
    throw watchError(
      "inputDir and outputDir resolve to overlapping directories",
      "WATCH_FOLDERS_OVERLAP",
    );
  }

  return { rootReal, inputDir, outputDir, inputReal, outputReal };
}

export function buildWatchFileFingerprint(size: number, mtimeMs: number): string {
  return `${size}:${Math.trunc(mtimeMs)}`;
}

export interface EligibleWatchFile {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
  dev: number;
  ino: number;
  fingerprint: string;
}

/**
 * A file modified this recently may still be mid-copy, so it waits for the
 * next tick instead of being read half-written.
 */
export const WATCH_FILE_SETTLE_MS = 5000;

/**
 * Scan top-level regular files in `inputReal`. Skips dotfiles, `.processed`,
 * subdirectories, symlinks, and special files. When `processedAction === "skip"`,
 * filters out files whose fingerprint matches `previouslyProcessed[name]`.
 */
export async function scanWatchInputFiles(
  inputReal: string,
  processedAction: WatchProcessedAction,
  previouslyProcessed: Readonly<Record<string, string>> = {},
  opts: { settleMs?: number; now?: number } = {},
): Promise<{
  eligible: EligibleWatchFile[];
  currentFingerprints: Record<string, string>;
}> {
  const entries = await readdir(inputReal, { withFileTypes: true });
  const names = entries
    .map((e) => e.name)
    .filter((name) => !name.startsWith("."))
    .sort((a, b) => a.localeCompare(b));

  const settleMs = opts.settleMs ?? WATCH_FILE_SETTLE_MS;
  const now = opts.now ?? Date.now();
  const eligible: EligibleWatchFile[] = [];
  const currentFingerprints: Record<string, string> = {};

  for (const name of names) {
    const candidatePath = join(inputReal, name);
    const st = await lstat(candidatePath).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isFile() || st.size === 0) {
      continue;
    }
    const realFile = await realpath(candidatePath).catch(() => null);
    if (!realFile || !isStrictlyInside(inputReal, realFile)) {
      continue;
    }

    // Still being written (or just touched): look again next tick.
    if (settleMs > 0 && now - st.mtimeMs < settleMs) continue;

    const fingerprint = buildWatchFileFingerprint(st.size, st.mtimeMs);
    currentFingerprints[name] = fingerprint;

    if (processedAction === "skip" && previouslyProcessed[name] === fingerprint) {
      continue;
    }

    eligible.push({
      name,
      path: realFile,
      size: st.size,
      mtimeMs: st.mtimeMs,
      dev: st.dev,
      ino: st.ino,
      fingerprint,
    });
  }

  return { eligible, currentFingerprints };
}

/**
 * Read a scanned file without following a symlink swapped in since the scan,
 * and only if it is still the same file (device, inode, size) the scan saw.
 */
export async function readWatchFile(file: EligibleWatchFile): Promise<Buffer> {
  const handle = await open(file.path, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW).catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code === "ELOOP") {
        throw watchError("The file was replaced by a symlink", "WATCH_FOLDER_SYMLINK");
      }
      throw err;
    },
  );
  try {
    const st = await handle.stat();
    if (!st.isFile() || st.dev !== file.dev || st.ino !== file.ino || st.size !== file.size) {
      throw watchError(
        "The file changed while it was waiting to be processed",
        "WATCH_FILE_CHANGED",
      );
    }
    return await handle.readFile();
  } finally {
    await handle.close().catch(() => {});
  }
}

function sanitizeOutputFilename(rawName: string): string {
  let cleaned = "";
  for (const ch of basename(rawName)) {
    const code = ch.charCodeAt(0);
    cleaned += code <= 0x1f || code === 0x7f || ch === "\\" || ch === "/" ? "_" : ch;
  }
  const base = cleaned.trim();
  const safe = base.replace(/^\.+/, "");
  return safe || "output";
}

/**
 * Write a finished output buffer atomically into `outputReal` via a hidden
 * temp file + rename, refusing to clobber any symlink at the destination.
 */
export async function writeWatchOutputAtomically(
  outputReal: string,
  rawFilename: string,
  data: Buffer,
): Promise<string> {
  const outStat = await lstat(outputReal);
  // A folder component swapped for a symlink since the run resolved it would
  // send this write elsewhere; the resolved path must still be its own realpath.
  if (
    outStat.isSymbolicLink() ||
    !outStat.isDirectory() ||
    (await realpath(outputReal)) !== outputReal
  ) {
    throw watchError("Output watch folder is invalid", "WATCH_FOLDER_SYMLINK");
  }

  const filename = sanitizeOutputFilename(rawFilename);
  const destPath = join(outputReal, filename);
  const existing = await lstat(destPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (existing?.isSymbolicLink()) {
    throw watchError("Refusing to overwrite a symlink in outputDir", "WATCH_FOLDER_SYMLINK");
  }
  if (existing && !existing.isFile()) {
    throw watchError(
      `Cannot overwrite non-file entry "${filename}" in outputDir`,
      "INVALID_WATCH_FOLDER",
    );
  }

  const tmpPath = join(outputReal, `.snapotter-tmp-${randomUUID()}`);
  try {
    await writeFile(tmpPath, data);
    await rename(tmpPath, destPath);
    return destPath;
  } catch (err) {
    await rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
}

/**
 * Move a processed original file into `<inputReal>/.processed/`. If `.processed`
 * is a symlink, throws WATCH_FOLDER_SYMLINK. If a file with the same name
 * already sits in `.processed`, suffixes the filename so earlier originals stay intact.
 */
export async function archiveProcessedWatchInput(
  inputReal: string,
  rawFilename: string,
): Promise<string> {
  // The scanned name, untouched: sanitizing it could point at a different file.
  const filename = rawFilename;
  if (filename !== basename(filename) || filename.startsWith(".")) {
    throw watchError("Refusing to archive an unexpected file name", "INVALID_WATCH_FOLDER");
  }
  const srcPath = join(inputReal, filename);
  const srcStat = await lstat(srcPath);
  if (srcStat.isSymbolicLink() || !srcStat.isFile()) {
    throw watchError("Refusing to archive a non-regular file", "WATCH_FOLDER_SYMLINK");
  }

  const archiveDir = join(inputReal, WATCH_PROCESSED_DIR);
  const archiveStat = await lstat(archiveDir).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (!archiveStat) {
    await mkdir(archiveDir);
  } else if (archiveStat.isSymbolicLink() || !archiveStat.isDirectory()) {
    throw watchError(
      "Refusing to follow a symlink or non-directory .processed folder",
      "WATCH_FOLDER_SYMLINK",
    );
  }

  const archiveReal = await realpath(archiveDir);
  if (!isStrictlyInside(inputReal, archiveReal)) {
    throw watchError(".processed resolves outside inputDir", "WATCH_FOLDER_ESCAPE");
  }

  let destPath = join(archiveReal, filename);
  const existingDest = await lstat(destPath).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
  if (existingDest) {
    if (existingDest.isSymbolicLink()) {
      throw watchError("Refusing to overwrite symlink in .processed", "WATCH_FOLDER_SYMLINK");
    }
    const ext = extname(filename);
    const stem = ext ? filename.slice(0, -ext.length) : filename;
    destPath = join(archiveReal, `${stem}-${Date.now()}-${randomUUID().slice(0, 6)}${ext}`);
  }

  await rename(srcPath, destPath);
  return destPath;
}
