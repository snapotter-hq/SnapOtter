import { TOOLS } from "@snapotter/shared";
import type { FileEntry } from "@/stores/file-store";
import { extensionFromName } from "./suggested-tool-handoff";

/**
 * Whether the file set is a committed working image that may outlive the tool
 * page: exactly one entry, promoted from a result, and not mid-run.
 */
export function hasCommittedWorkingImage(
  entries: readonly FileEntry[],
  promotedEntryIds: readonly string[],
): boolean {
  if (entries.length !== 1) return false;
  const entry = entries[0];
  return promotedEntryIds.includes(entry.id) && entry.status !== "processing";
}

/**
 * Whether the current working image should follow the person to another tool.
 *
 * Only a result the person explicitly committed counts: a plain upload has no
 * promotion step, and silently seeding the next tool with it would surprise
 * them. The target tool must also accept the file's format, or the handoff
 * fails at submission with a 415 (#784).
 */
export function canCarryWorkingImage({
  entries,
  promotedEntryIds,
  toolId,
}: {
  entries: readonly FileEntry[];
  promotedEntryIds: readonly string[];
  toolId: string | undefined;
}): boolean {
  if (!toolId || !hasCommittedWorkingImage(entries, promotedEntryIds)) return false;
  const entry = entries[0];
  const tool = TOOLS.find((candidate) => candidate.id === toolId);
  if (!tool) return false;
  if (tool.acceptedInputs.length === 0) return true;
  const extension = extensionFromName(entry.file.name);
  return extension !== null && tool.acceptedInputs.includes(extension);
}
