/**
 * Saved presets for one tool's settings.
 *
 * The provider wraps the settings panel; a settings component opts in with
 * `useToolPresetBridge(toolId, settings, apply)`, which publishes the payload
 * the form currently holds and the function that loads a saved payload back
 * into the form. Applying a preset therefore goes through the component's own
 * settings state, the same path a pipeline step preloads it with, and never
 * keeps a second copy of the settings for submission.
 *
 * Only tools whose settings live in one payload state register a bridge, so
 * the bar renders nothing on tools without one.
 */
import { Pencil, Trash2 } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CollapsibleSection } from "@/components/common/collapsible-section";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  createToolPreset,
  deleteToolPreset,
  listToolPresets,
  type ToolPreset,
  ToolPresetRequestError,
  updateToolPreset,
} from "@/lib/tool-presets";

export interface RestoredToolSettings {
  key: string;
  toolId: string;
  settings: Record<string, unknown>;
}

interface ToolPresetBridge {
  toolId: string;
  settings: Record<string, unknown>;
  apply: (next: Record<string, unknown>) => void;
}

interface ToolPresetContextValue {
  bridge: ToolPresetBridge | null;
  publish: (bridge: ToolPresetBridge) => void;
  clear: (toolId: string) => void;
}

const ToolPresetContext = createContext<ToolPresetContextValue | null>(null);

export function ToolPresetProvider({
  children,
  restoredSettings,
}: {
  children: React.ReactNode;
  restoredSettings?: RestoredToolSettings | null;
}) {
  const [bridge, setBridge] = useState<ToolPresetBridge | null>(null);
  const appliedKeyRef = useRef<string | null>(null);
  const publish = useCallback((next: ToolPresetBridge) => setBridge(next), []);
  const clear = useCallback((toolId: string) => {
    setBridge((current) => (current?.toolId === toolId ? null : current));
  }, []);

  useEffect(() => {
    if (!bridge || !restoredSettings) return;
    if (bridge.toolId !== restoredSettings.toolId) return;
    if (appliedKeyRef.current === restoredSettings.key) return;
    appliedKeyRef.current = restoredSettings.key;
    if (Object.keys(restoredSettings.settings).length > 0) {
      bridge.apply(restoredSettings.settings);
    }
  }, [bridge, restoredSettings]);

  const value = useMemo(() => ({ bridge, publish, clear }), [bridge, publish, clear]);
  return <ToolPresetContext.Provider value={value}>{children}</ToolPresetContext.Provider>;
}

/**
 * Publish a tool's current settings and load function to the preset bar.
 *
 * Returns `applyKey`, which changes on each load. Put it on the settings form
 * as its React key so the form remounts with the loaded payload and seeds its
 * local state from it, the way a pipeline step does.
 */
export function useToolPresetBridge(
  toolId: string | null,
  settings: Record<string, unknown>,
  apply: (next: Record<string, unknown>) => void,
): { applyKey: number } {
  const context = useContext(ToolPresetContext);
  const publish = context?.publish;
  const clear = context?.clear;
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const [applyKey, setApplyKey] = useState(0);

  const load = useCallback((next: Record<string, unknown>) => {
    applyRef.current(next);
    setApplyKey((key) => key + 1);
  }, []);

  useEffect(() => {
    // A tool with no configurable settings passes null so the bar stays hidden.
    if (!toolId) return;
    publish?.({ toolId, settings, apply: load });
  }, [publish, toolId, settings, load]);

  useEffect(() => {
    if (!clear || !toolId) return;
    return () => clear(toolId);
  }, [clear, toolId]);

  return { applyKey };
}

function isNameTaken(err: unknown): boolean {
  // A duplicate name is the one 409 this surface raises.
  return err instanceof ToolPresetRequestError && err.status === 409;
}

export function ToolPresetsBar() {
  const { t } = useTranslation();
  const context = useContext(ToolPresetContext);
  const bridge = context?.bridge;

  const [presets, setPresets] = useState<ToolPreset[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const toolId = bridge?.toolId ?? null;

  useEffect(() => {
    if (!toolId) return;
    let cancelled = false;
    listToolPresets(toolId)
      .then((rows) => {
        if (!cancelled) setPresets(rows);
      })
      .catch(() => {
        if (!cancelled) setError(t.toolPresets.loadFailed);
      });
    return () => {
      cancelled = true;
    };
  }, [toolId, t]);

  // The provider publishes on every settings change, which would re-run the
  // fetch above if it depended on the whole context value. toolId is the only
  // thing that should trigger a reload.
  const nextDefaultName = useCallback(() => {
    const used = new Set(presets.map((preset) => preset.name));
    let count = 1;
    let candidate = format(t.toolPresets.defaultPrefix, { count });
    while (used.has(candidate)) {
      count += 1;
      candidate = format(t.toolPresets.defaultPrefix, { count });
    }
    return candidate;
  }, [presets, t]);

  if (!bridge) return null;

  const failMessage = (err: unknown, fallback: string) =>
    isNameTaken(err) ? t.toolPresets.nameTaken : fallback;

  const handleSave = async () => {
    if (busy) return;
    const trimmed = name.trim() || nextDefaultName();
    setBusy(true);
    setError(null);
    try {
      const preset = await createToolPreset(bridge.toolId, trimmed, bridge.settings);
      setPresets((current) => [preset, ...current]);
      setName("");
    } catch (err) {
      setError(failMessage(err, t.toolPresets.saveFailed));
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (preset: ToolPreset) => {
    const trimmed = renameValue.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await updateToolPreset(preset.id, { name: trimmed });
      setPresets((current) => current.map((row) => (row.id === preset.id ? updated : row)));
      setRenamingId(null);
    } catch (err) {
      setError(failMessage(err, t.toolPresets.renameFailed));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (preset: ToolPreset) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteToolPreset(preset.id);
      setPresets((current) => current.filter((row) => row.id !== preset.id));
      setDeletingId(null);
    } catch (err) {
      setError(failMessage(err, t.toolPresets.deleteFailed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="tool-presets-bar">
      <CollapsibleSection
        title={t.toolPresets.title}
        badge={presets.length > 0 ? String(presets.length) : undefined}
      >
        <div className="space-y-2 pt-1">
          <p className="text-xs text-muted-foreground">{t.toolPresets.saveHint}</p>

          <div className="flex gap-1.5">
            <input
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSave();
                }
              }}
              placeholder={t.toolPresets.namePlaceholder}
              aria-label={t.toolPresets.nameLabel}
              maxLength={80}
              className="flex-1 min-w-0 px-2 py-1 rounded border border-border bg-background text-xs text-foreground"
              data-testid="tool-presets-name"
            />
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={busy}
              className="px-2 py-1 rounded bg-primary text-primary-foreground text-xs font-medium disabled:opacity-50"
              data-testid="tool-presets-save"
            >
              {t.common.save}
            </button>
          </div>

          {error && (
            <p className="text-xs text-destructive-ink" role="alert">
              {error}
            </p>
          )}

          {presets.length === 0 ? (
            <p className="text-xs text-muted-foreground">{t.toolPresets.empty}</p>
          ) : (
            <ul className="space-y-1">
              {presets.map((preset) => (
                <li
                  key={preset.id}
                  className="flex items-center gap-1 text-xs"
                  data-testid="tool-presets-item"
                >
                  {renamingId === preset.id ? (
                    <>
                      <input
                        type="text"
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void handleRename(preset);
                          }
                          if (event.key === "Escape") setRenamingId(null);
                        }}
                        aria-label={t.toolPresets.rename}
                        maxLength={80}
                        className="flex-1 min-w-0 px-2 py-1 rounded border border-border bg-background text-xs text-foreground"
                        data-testid="tool-presets-rename-input"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRename(preset)}
                        disabled={busy}
                        className="px-1.5 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50"
                        data-testid="tool-presets-rename-confirm"
                      >
                        {t.common.save}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingId(null)}
                        className="px-1.5 py-1 rounded border border-border text-muted-foreground"
                      >
                        {t.common.cancel}
                      </button>
                    </>
                  ) : deletingId === preset.id ? (
                    <>
                      <span className="flex-1 min-w-0 text-muted-foreground">
                        {t.toolPresets.confirmDelete}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDelete(preset)}
                        disabled={busy}
                        className="px-1.5 py-1 rounded bg-destructive text-destructive-foreground disabled:opacity-50"
                        data-testid="tool-presets-delete-confirm"
                      >
                        {t.common.delete}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingId(null)}
                        className="px-1.5 py-1 rounded border border-border text-muted-foreground"
                      >
                        {t.common.cancel}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          bridge.apply(preset.settings);
                          setError(null);
                        }}
                        className="flex-1 min-w-0 text-start px-2 py-1 rounded border border-border text-foreground hover:bg-muted truncate"
                        title={preset.name}
                        data-testid="tool-presets-load"
                      >
                        {preset.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(preset.id);
                          setRenameValue(preset.name);
                          setDeletingId(null);
                        }}
                        aria-label={t.toolPresets.rename}
                        title={t.toolPresets.rename}
                        className="p-1 rounded text-muted-foreground hover:bg-muted"
                        data-testid="tool-presets-rename"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeletingId(preset.id);
                          setRenamingId(null);
                        }}
                        aria-label={t.toolPresets.delete}
                        title={t.toolPresets.delete}
                        className="p-1 rounded text-muted-foreground hover:bg-muted"
                        data-testid="tool-presets-delete"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </CollapsibleSection>
    </div>
  );
}
