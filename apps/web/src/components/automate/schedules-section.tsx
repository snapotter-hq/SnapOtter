import { CalendarClock, Loader2, Pause, Pencil, Play, Plus, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocation } from "react-router";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { useTranslation } from "@/contexts/i18n-context";
import { useAuth } from "@/hooks/use-auth";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { apiDelete, apiErrorMessage, apiGet, apiPatch, apiPost, formatHeaders } from "@/lib/api";
import { appUrl } from "@/lib/app-url";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type SavedPipeline, usePipelineStore } from "@/stores/pipeline-store";

interface Schedule {
  id: string;
  name: string;
  pipelineId: string;
  pipelineName: string | null;
  cronExpression: string;
  timezone: string;
  inputDir: string;
  outputDir: string;
  processedAction: "skip" | "move";
  enabled: boolean;
  lastRunAt: string | null;
  lastRunStatus: "idle" | "running" | "completed" | "failed";
  lastRunProcessedCount: number;
  lastRunError: string | null;
  nextRunAt: string | null;
}

interface ScheduleList {
  watchFoldersEnabled: boolean;
  schedules: Schedule[];
}

interface FormState {
  name: string;
  pipelineId: string;
  preset: string;
  cronExpression: string;
  timezone: string;
  inputDir: string;
  outputDir: string;
  processedAction: "skip" | "move";
  enabled: boolean;
}

const CUSTOM = "custom";

/** Cron for each preset in the picker; the order is the order shown. */
export const SCHEDULE_PRESETS: ReadonlyArray<{
  id: string;
  cron: string;
  label: "presetQuarterHour" | "presetHourly" | "presetDaily" | "presetWeekly";
}> = [
  { id: "quarter", cron: "*/15 * * * *", label: "presetQuarterHour" },
  { id: "hourly", cron: "0 * * * *", label: "presetHourly" },
  { id: "daily", cron: "0 2 * * *", label: "presetDaily" },
  { id: "weekly", cron: "0 2 * * 1", label: "presetWeekly" },
];

export function presetForCron(cron: string): string {
  return SCHEDULE_PRESETS.find((p) => p.cron === cron.trim())?.id ?? CUSTOM;
}

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function timezoneOptions(): string[] {
  try {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    return intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    return [];
  }
}

function emptyForm(pipelines: SavedPipeline[]): FormState {
  return {
    name: "",
    pipelineId: pipelines[0]?.id ?? "",
    preset: "daily",
    cronExpression: "0 2 * * *",
    timezone: browserTimezone(),
    inputDir: "",
    outputDir: "",
    processedAction: "skip",
    enabled: true,
  };
}

function formFor(s: Schedule): FormState {
  return {
    name: s.name,
    pipelineId: s.pipelineId,
    preset: presetForCron(s.cronExpression),
    cronExpression: s.cronExpression,
    timezone: s.timezone,
    inputDir: s.inputDir,
    outputDir: s.outputDir,
    processedAction: s.processedAction,
    enabled: s.enabled,
  };
}

/**
 * The row in the left pane that opens the schedules dialog.
 *
 * It only appears once there is something to show: the server has watch
 * folders on, or this user already has schedules. On a server with the feature
 * off the page looks exactly as it did before, and an administrator who wants
 * the setup hint opens `/automate?schedules=open`.
 */
export function SchedulesSection() {
  const { t } = useTranslation();
  const { hasPermission, pipelinesEnabled } = useAuth();
  const { search } = useLocation();
  const [open, setOpen] = useState(() => new URLSearchParams(search).get("schedules") === "open");
  const [visible, setVisible] = useState(false);

  const allowed =
    pipelinesEnabled !== false &&
    hasPermission("tools:use") &&
    (hasPermission("pipelines:own") || hasPermission("pipelines:all"));

  useEffect(() => {
    if (!allowed) return;
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch(appUrl("/api/v1/schedules"), {
          headers: formatHeaders(),
          signal: ac.signal,
        });
        if (!res.ok) return;
        const body = (await res.json()) as Partial<ScheduleList> | null;
        if (ac.signal.aborted) return;
        setVisible(body?.watchFoldersEnabled === true || (body?.schedules?.length ?? 0) > 0);
      } catch {
        // Offline or not allowed: the row simply stays hidden.
      }
    })();
    return () => ac.abort();
  }, [allowed]);

  if (!allowed) return null;

  return (
    <>
      {visible && (
        <div className="px-3 py-2 border-t border-border shrink-0">
          <button
            type="button"
            onClick={() => setOpen(true)}
            data-testid="schedules-open"
            className="w-full flex items-center gap-2 text-xs font-semibold uppercase text-muted-foreground tracking-wider hover:text-primary-ink transition-colors"
          >
            <CalendarClock className="h-3.5 w-3.5" />
            {t.schedules.title}
          </button>
        </div>
      )}
      {open && <SchedulesDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function SchedulesDialog({ onClose }: { onClose: () => void }) {
  const { t, locale } = useTranslation();
  const { role } = useAuth();
  const savedPipelines = usePipelineStore((s) => s.savedPipelines);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(dialogRef, true);

  const [data, setData] = useState<ScheduleList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Schedule | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
    },
    [],
  );

  const errorByCode = useCallback(
    () => ({
      INVALID_CRON: t.schedules.errorInvalidCron,
      INVALID_TIMEZONE: t.schedules.errorInvalidTimezone,
      INVALID_WATCH_FOLDER: t.schedules.errorInvalidFolder,
      WATCH_FOLDERS_OVERLAP: t.schedules.errorFoldersOverlap,
      WATCH_FOLDER_ESCAPE: t.schedules.errorFolderEscape,
      WATCH_FOLDER_SYMLINK: t.schedules.errorFolderEscape,
      WATCH_FOLDER_NOT_FOUND: t.schedules.errorFolderEscape,
      WATCH_FOLDERS_DISABLED: t.schedules.errorDisabled,
      SCHEDULE_RUNNING: t.schedules.errorRunning,
      LIMIT_REACHED: t.schedules.errorLimit,
    }),
    [t],
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await apiGet<ScheduleList>("/v1/schedules", { signal });
        if (signal?.aborted) return;
        setData(res);
        setLoadError(null);
      } catch (err) {
        if (signal?.aborted) return;
        setLoadError(apiErrorMessage(t, err, errorByCode(), t.schedules.loadFailed));
      }
    },
    [t, errorByCode],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  // A run in flight changes status on its own; poll while one is live.
  const anyRunning = data?.schedules.some((s) => s.lastRunStatus === "running") ?? false;
  useEffect(() => {
    if (!anyRunning) return;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [anyRunning, load]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || pendingDelete) return;
      if (form) setForm(null);
      else onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [form, onClose, pendingDelete]);

  const enabled = data?.watchFoldersEnabled ?? true;

  const startCreate = () => {
    setEditingId(null);
    setActionError(null);
    setForm(emptyForm(savedPipelines));
  };

  const startEdit = (s: Schedule) => {
    setEditingId(s.id);
    setActionError(null);
    setForm(formFor(s));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form || saving) return;
    setSaving(true);
    setActionError(null);
    const body = {
      name: form.name,
      pipelineId: form.pipelineId,
      cronExpression: form.cronExpression,
      timezone: form.timezone,
      inputDir: form.inputDir,
      outputDir: form.outputDir,
      processedAction: form.processedAction,
      enabled: form.enabled,
    };
    try {
      if (editingId) await apiPatch(`/v1/schedules/${editingId}`, body);
      else await apiPost("/v1/schedules", body);
      setForm(null);
      await load();
    } catch (err) {
      setActionError(apiErrorMessage(t, err, errorByCode(), t.schedules.saveFailed));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (s: Schedule) => {
    setBusyId(s.id);
    setActionError(null);
    try {
      await apiPatch(`/v1/schedules/${s.id}`, { enabled: !s.enabled });
      await load();
    } catch (err) {
      setActionError(apiErrorMessage(t, err, errorByCode(), t.schedules.toggleFailed));
    } finally {
      setBusyId(null);
    }
  };

  const runNow = async (s: Schedule) => {
    setBusyId(s.id);
    setActionError(null);
    setNotice(null);
    try {
      await apiPost(`/v1/schedules/${s.id}/run`);
      setNotice(t.schedules.runQueued);
      // The worker claims the row a moment after the request returns.
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(() => void load(), 1500);
    } catch (err) {
      setActionError(apiErrorMessage(t, err, errorByCode(), t.schedules.runFailed));
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    const target = pendingDelete;
    if (!target) return;
    setPendingDelete(null);
    setBusyId(target.id);
    setActionError(null);
    try {
      await apiDelete(`/v1/schedules/${target.id}`);
      setNotice(format(t.schedules.deleted, { name: target.name }));
      await load();
    } catch (err) {
      setActionError(apiErrorMessage(t, err, errorByCode(), t.schedules.deleteFailed));
    } finally {
      setBusyId(null);
    }
  };

  const formatTime = (iso: string) => new Date(iso).toLocaleString(locale);

  const statusLabel = (s: Schedule) => {
    if (s.lastRunStatus === "running") return t.schedules.statusRunning;
    if (s.lastRunStatus === "completed") return t.schedules.statusCompleted;
    if (s.lastRunStatus === "failed") return t.schedules.statusFailed;
    return t.schedules.statusIdle;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/60 cursor-default"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="schedules-dialog"
        className="relative z-10 w-full max-w-2xl max-h-[85vh] bg-background border border-border rounded-xl shadow-xl flex flex-col mx-4 text-start"
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border shrink-0">
          <CalendarClock className="h-5 w-5 text-primary" />
          <h2 id={titleId} className="text-sm font-semibold text-foreground flex-1">
            {t.schedules.title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.common.close}
            className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 py-3 overflow-y-auto flex flex-col gap-3">
          <p className="text-xs text-muted-foreground">{t.schedules.intro}</p>

          {loadError && (
            <p role="alert" className="text-xs text-destructive-ink">
              {loadError}
            </p>
          )}
          {!data && !loadError && (
            <p className="text-xs text-muted-foreground flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t.schedules.loading}
            </p>
          )}

          {data && !enabled && (
            <p
              data-testid="schedules-disabled-hint"
              className="text-xs rounded-lg border border-border bg-muted px-3 py-2 text-foreground"
            >
              {role === "admin" ? t.schedules.disabledAdmin : t.schedules.disabledUser}
            </p>
          )}

          {actionError && (
            <p role="alert" className="text-xs text-destructive-ink">
              {actionError}
            </p>
          )}
          {notice && (
            <p role="status" className="text-xs text-success-ink">
              {notice}
            </p>
          )}

          {form ? (
            <ScheduleForm
              form={form}
              setForm={setForm}
              pipelines={savedPipelines}
              saving={saving}
              onSubmit={submit}
              onCancel={() => setForm(null)}
            />
          ) : (
            data && (
              <>
                {data.schedules.length === 0 && (
                  <p className="text-sm text-muted-foreground">{t.schedules.empty}</p>
                )}
                <ul className="flex flex-col gap-2">
                  {data.schedules.map((s) => (
                    <li
                      key={s.id}
                      data-testid="schedule-row"
                      className="rounded-lg border border-border p-3 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-foreground truncate flex-1">
                          {s.name}
                        </span>
                        {!s.enabled && (
                          <span className="text-[10px] uppercase rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                            {t.schedules.paused}
                          </span>
                        )}
                        <span
                          data-testid="schedule-status"
                          data-status={s.lastRunStatus}
                          className={cn(
                            "text-[10px] rounded px-1.5 py-0.5",
                            s.lastRunStatus === "failed" &&
                              "bg-red-50 text-destructive-ink dark:bg-red-950/30",
                            s.lastRunStatus === "completed" &&
                              "bg-green-50 text-success-ink dark:bg-green-950/30",
                            (s.lastRunStatus === "idle" || s.lastRunStatus === "running") &&
                              "bg-muted text-muted-foreground",
                          )}
                        >
                          {statusLabel(s)}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {s.pipelineName ?? t.schedules.pipelineMissing} · {s.cronExpression} ·{" "}
                        {s.timezone}
                      </p>
                      <p className="text-xs text-muted-foreground font-mono truncate">
                        {s.inputDir} → {s.outputDir}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {s.lastRunAt && (
                          <>
                            {format(t.schedules.lastRun, { time: formatTime(s.lastRunAt) })} ·{" "}
                            {format(t.schedules.processedCount, { count: s.lastRunProcessedCount })}
                          </>
                        )}
                        {s.enabled && s.nextRunAt && (
                          <>
                            {s.lastRunAt ? " · " : ""}
                            {format(t.schedules.nextRun, { time: formatTime(s.nextRunAt) })}
                          </>
                        )}
                      </p>
                      {s.lastRunStatus === "failed" && s.lastRunError && (
                        <p className="text-xs text-destructive-ink break-words">{s.lastRunError}</p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <RowButton
                          icon={Play}
                          label={t.schedules.runNow}
                          disabled={busyId === s.id || !enabled}
                          onClick={() => void runNow(s)}
                        />
                        <RowButton
                          icon={s.enabled ? Pause : Play}
                          label={s.enabled ? t.schedules.pause : t.schedules.resume}
                          disabled={busyId === s.id}
                          onClick={() => void toggle(s)}
                        />
                        <RowButton
                          icon={Pencil}
                          label={t.schedules.edit}
                          disabled={busyId === s.id || !enabled}
                          onClick={() => startEdit(s)}
                        />
                        <RowButton
                          icon={Trash2}
                          label={t.common.delete}
                          disabled={busyId === s.id}
                          onClick={() => setPendingDelete(s)}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
                {enabled &&
                  (savedPipelines.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{t.schedules.noPipelines}</p>
                  ) : (
                    <button
                      type="button"
                      onClick={startCreate}
                      data-testid="schedules-add"
                      className="self-start flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t.schedules.add}
                    </button>
                  ))}
              </>
            )
          )}
        </div>
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title={t.schedules.deleteTitle}
          body={format(t.schedules.deleteBody, { name: pendingDelete.name })}
          confirmLabel={t.common.delete}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}

function RowButton({
  icon: Icon,
  label,
  disabled,
  onClick,
}: {
  icon: typeof Play;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Icon className="h-3 w-3" />
      {label}
    </button>
  );
}

const fieldClass =
  "w-full rounded-lg border border-border bg-muted px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring";

function ScheduleForm({
  form,
  setForm,
  pipelines,
  saving,
  onSubmit,
  onCancel,
}: {
  form: FormState;
  setForm: (next: FormState) => void;
  pipelines: SavedPipeline[];
  saving: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const ids = {
    name: useId(),
    pipeline: useId(),
    preset: useId(),
    cron: useId(),
    tz: useId(),
    tzList: useId(),
    input: useId(),
    output: useId(),
    action: useId(),
  };
  const zones = timezoneOptions();
  const set = (patch: Partial<FormState>) => setForm({ ...form, ...patch });

  const onPreset = (preset: string) => {
    const found = SCHEDULE_PRESETS.find((p) => p.id === preset);
    set(found ? { preset, cronExpression: found.cron } : { preset });
  };

  const canSave =
    !saving &&
    form.name.trim() !== "" &&
    form.pipelineId !== "" &&
    form.cronExpression.trim() !== "" &&
    form.inputDir.trim() !== "" &&
    form.outputDir.trim() !== "";

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" data-testid="schedule-form">
      <label htmlFor={ids.name} className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t.schedules.name}
        <input
          id={ids.name}
          className={fieldClass}
          value={form.name}
          maxLength={100}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>

      <label htmlFor={ids.pipeline} className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t.schedules.pipeline}
        <select
          id={ids.pipeline}
          className={fieldClass}
          value={form.pipelineId}
          onChange={(e) => set({ pipelineId: e.target.value })}
        >
          {form.pipelineId === "" && <option value="">{t.schedules.pipelinePlaceholder}</option>}
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <label htmlFor={ids.preset} className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t.schedules.when}
        <select
          id={ids.preset}
          className={fieldClass}
          value={form.preset}
          onChange={(e) => onPreset(e.target.value)}
        >
          {SCHEDULE_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {t.schedules[p.label]}
            </option>
          ))}
          <option value={CUSTOM}>{t.schedules.presetCustom}</option>
        </select>
      </label>

      {form.preset === CUSTOM && (
        <label htmlFor={ids.cron} className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t.schedules.cronExpression}
          <input
            id={ids.cron}
            className={cn(fieldClass, "font-mono")}
            value={form.cronExpression}
            placeholder="*/30 * * * *"
            dir="ltr"
            onChange={(e) => set({ cronExpression: e.target.value })}
          />
          <span>{t.schedules.cronHint}</span>
        </label>
      )}

      <label htmlFor={ids.tz} className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t.schedules.timezone}
        <input
          id={ids.tz}
          className={fieldClass}
          value={form.timezone}
          list={ids.tzList}
          dir="ltr"
          onChange={(e) => set({ timezone: e.target.value })}
        />
        <datalist id={ids.tzList}>
          {zones.map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label htmlFor={ids.input} className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t.schedules.inputDir}
          <input
            id={ids.input}
            className={cn(fieldClass, "font-mono")}
            value={form.inputDir}
            dir="ltr"
            onChange={(e) => set({ inputDir: e.target.value })}
          />
        </label>
        <label htmlFor={ids.output} className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t.schedules.outputDir}
          <input
            id={ids.output}
            className={cn(fieldClass, "font-mono")}
            value={form.outputDir}
            dir="ltr"
            onChange={(e) => set({ outputDir: e.target.value })}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground -mt-1">{t.schedules.folderHint}</p>

      <label htmlFor={ids.action} className="flex flex-col gap-1 text-xs text-muted-foreground">
        {t.schedules.afterProcessing}
        <select
          id={ids.action}
          className={fieldClass}
          value={form.processedAction}
          onChange={(e) => set({ processedAction: e.target.value as "skip" | "move" })}
        >
          <option value="skip">{t.schedules.actionSkip}</option>
          <option value="move">{t.schedules.actionMove}</option>
        </select>
      </label>

      <label className="flex items-center gap-2 text-xs text-foreground">
        <input
          type="checkbox"
          checked={form.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        {t.schedules.enabled}
      </label>

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!canSave}
          data-testid="schedule-save"
          className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? t.common.saving : t.schedules.save}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
        >
          {t.common.cancel}
        </button>
      </div>
    </form>
  );
}
