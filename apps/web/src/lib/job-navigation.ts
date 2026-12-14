import { TOOLS, type TranslationKeys } from "@snapotter/shared";
import { getToolName } from "@/lib/tool-i18n";

const TOOL_BY_ID = new Map(TOOLS.map((tool) => [tool.id, tool]));

function isPipelineTool(toolId: string | null): boolean {
  return toolId === "pipeline" || toolId === "pipeline-batch";
}

/** Display name for a job row or tool filter option across tray and history. */
export function jobToolDisplayName(t: TranslationKeys, toolId: string | null): string {
  if (isPipelineTool(toolId)) return t.jobsTray.pipeline;
  if (!toolId) return t.jobsTray.unknownTool;
  const tool = TOOL_BY_ID.get(toolId);
  return getToolName(t, toolId, tool?.name ?? t.jobsTray.unknownTool);
}

/** Route to the tool screen (or Automate builder) for a job row, if one exists. */
export function jobBaseRoute(toolId: string | null): string | null {
  if (!toolId) return null;
  if (isPipelineTool(toolId)) return "/automate";
  return TOOL_BY_ID.get(toolId)?.route ?? null;
}

/**
 * Target link when clicking an operation item in the jobs tray or history list.
 * Non-swept finished/failed rows pass `?jobId=` so the tool screen restores the
 * previous run's inputs, result, and settings; running and swept rows reopen
 * the tool directly without stale state.
 */
export function jobOpenTarget(job: {
  jobId: string;
  toolId: string | null;
  status: "queued" | "processing" | "completed" | "failed" | "canceled";
  swept: boolean;
}): string | null {
  const route = jobBaseRoute(job.toolId);
  if (!route) return null;
  if (job.swept || job.status === "queued" || job.status === "processing") {
    return route;
  }
  return `${route}?jobId=${encodeURIComponent(job.jobId)}`;
}
