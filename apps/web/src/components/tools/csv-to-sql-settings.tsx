import { useCallback, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import { format } from "@/lib/format";
import { useFileStore } from "@/stores/file-store";

type SqlDialect = "postgres" | "mysql" | "sqlite";

export function CsvToSqlSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["csv-to-sql"];
  const { files } = useFileStore();
  const { processFiles, processAllFiles, processing, error, progress } =
    useToolProcessor("csv-to-sql");

  const [tableName, setTableName] = useState("data");
  const [dialect, setDialect] = useState<SqlDialect>("postgres");
  const [createTable, setCreateTable] = useState(true);
  const [rowsPerInsert, setRowsPerInsert] = useState(100);
  const [sheet, setSheet] = useState(1);

  const presetSettings = useMemo(
    () => ({ tableName, dialect, createTable, rowsPerInsert, sheet }),
    [tableName, dialect, createTable, rowsPerInsert, sheet],
  );
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (typeof next.tableName === "string") setTableName(next.tableName);
    if (typeof next.dialect === "string") setDialect(next.dialect as SqlDialect);
    if (next.createTable != null) setCreateTable(Boolean(next.createTable));
    if (next.rowsPerInsert != null) setRowsPerInsert(Number(next.rowsPerInsert));
    if (next.sheet != null) setSheet(Number(next.sheet));
  }, []);
  useToolPresetBridge("csv-to-sql", presetSettings, applyPreset);

  const hasFile = files.length > 0;
  const hasMultiple = files.length > 1;
  const hasXlsx = files.some((file) => file.name.toLowerCase().endsWith(".xlsx"));

  const handleProcess = () => {
    const settings = presetSettings;
    if (hasMultiple) {
      processAllFiles(files, settings);
    } else {
      processFiles(files, settings);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="cts-table" className="text-xs text-muted-foreground">
          {s.tableName}
        </label>
        <input
          id="cts-table"
          type="text"
          data-testid="csv-to-sql-table"
          value={tableName}
          onChange={(e) => setTableName(e.target.value)}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>

      <div>
        <label htmlFor="cts-dialect" className="text-xs text-muted-foreground">
          {s.dialect}
        </label>
        <select
          id="cts-dialect"
          data-testid="csv-to-sql-dialect"
          value={dialect}
          onChange={(e) => setDialect(e.target.value as SqlDialect)}
          className="border-border bg-background w-full rounded-md border px-3 py-2 text-sm"
        >
          <option value="postgres">{s.dialectPostgres}</option>
          <option value="mysql">{s.dialectMysql}</option>
          <option value="sqlite">{s.dialectSqlite}</option>
        </select>
      </div>

      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          data-testid="csv-to-sql-create-table"
          checked={createTable}
          onChange={(e) => setCreateTable(e.target.checked)}
          className="rounded"
        />
        {s.createTable}
      </label>

      <div>
        <label htmlFor="cts-rows" className="text-xs text-muted-foreground">
          {s.rowsPerInsert}
        </label>
        <input
          id="cts-rows"
          type="number"
          data-testid="csv-to-sql-rows"
          min={1}
          max={1000}
          step={1}
          value={rowsPerInsert}
          onChange={(e) => setRowsPerInsert(Number(e.target.value))}
          className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
        />
      </div>

      {hasXlsx && (
        <div>
          <label htmlFor="cts-sheet" className="text-xs text-muted-foreground">
            {s.sheet}
          </label>
          <input
            id="cts-sheet"
            type="number"
            data-testid="csv-to-sql-sheet"
            min={1}
            step={1}
            value={sheet}
            onChange={(e) => setSheet(Number(e.target.value))}
            className="w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground"
          />
        </div>
      )}

      {error && <p className="text-xs text-destructive-ink">{error}</p>}

      {processing ? (
        <ProgressCard
          active={processing}
          phase={progress.phase === "idle" ? "uploading" : progress.phase}
          label={s.progressLabel}
          stage={progress.stage}
          percent={progress.percent}
          elapsed={progress.elapsed}
        />
      ) : (
        <button
          type="button"
          data-testid="csv-to-sql-submit"
          onClick={handleProcess}
          disabled={!hasFile || processing}
          className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {hasMultiple ? format(s.submitBatch, { count: files.length }) : s.submit}
        </button>
      )}
    </div>
  );
}
