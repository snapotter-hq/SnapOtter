import { formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";

/** One saved settings payload for one tool, owned by the current user. */
export interface ToolPreset {
  id: string;
  toolId: string;
  name: string;
  settings: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/** A request the preset API refused, carrying the status and the server's code. */
export class ToolPresetRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ToolPresetRequestError";
  }
}

async function readFailure(res: Response): Promise<ToolPresetRequestError> {
  const body = (await res.json().catch(() => null)) as { error?: unknown; code?: unknown } | null;
  const message = typeof body?.error === "string" ? body.error : `Request failed (${res.status})`;
  const code = typeof body?.code === "string" ? body.code : undefined;
  return new ToolPresetRequestError(message, res.status, code);
}

async function parsePreset(res: Response): Promise<ToolPreset> {
  const body = (await res.json().catch(() => null)) as { preset?: unknown } | null;
  const preset = body?.preset as ToolPreset | undefined;
  if (!preset || typeof preset.id !== "string" || !preset.settings) {
    throw new ToolPresetRequestError("Malformed preset response", res.status);
  }
  return preset;
}

export async function listToolPresets(toolId: string): Promise<ToolPreset[]> {
  const query = new URLSearchParams({ toolId });
  const res = await fetch(appUrl(`/api/v1/tool-presets?${query.toString()}`), {
    headers: formatHeaders(),
  });
  if (!res.ok) throw await readFailure(res);
  const body = (await res.json().catch(() => null)) as { presets?: unknown } | null;
  return Array.isArray(body?.presets) ? (body.presets as ToolPreset[]) : [];
}

export async function createToolPreset(
  toolId: string,
  name: string,
  settings: Record<string, unknown>,
): Promise<ToolPreset> {
  const res = await fetch(appUrl("/api/v1/tool-presets"), {
    method: "POST",
    headers: formatHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ toolId, name, settings }),
  });
  if (!res.ok) throw await readFailure(res);
  return parsePreset(res);
}

export async function updateToolPreset(
  id: string,
  patch: { name?: string; settings?: Record<string, unknown> },
): Promise<ToolPreset> {
  const res = await fetch(appUrl(`/api/v1/tool-presets/${encodeURIComponent(id)}`), {
    method: "PATCH",
    headers: formatHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw await readFailure(res);
  return parsePreset(res);
}

export async function deleteToolPreset(id: string): Promise<void> {
  const res = await fetch(appUrl(`/api/v1/tool-presets/${encodeURIComponent(id)}`), {
    method: "DELETE",
    headers: formatHeaders(),
  });
  if (!res.ok) throw await readFailure(res);
}
