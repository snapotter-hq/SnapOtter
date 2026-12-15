import * as pdfjs from "pdfjs-dist";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ProgressCard } from "@/components/common/progress-card";
import { useToolPresetBridge } from "@/components/tools/tool-presets";
import { useTranslation } from "@/contexts/i18n-context";
import { useToolProcessor } from "@/hooks/use-tool-processor";
import {
  type PdfFormField,
  type PdfJsWidgetAnnotation,
  pagesToFormFields,
} from "@/lib/pdf-form-fields";
import { pdfDocumentOptions } from "@/lib/pdfjs-options";
import { useFileStore } from "@/stores/file-store";

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).href;

type FieldValue = string | boolean | string[];

const INPUT_CLASS =
  "w-full mt-0.5 px-2 py-1.5 rounded border border-border bg-background text-sm text-foreground disabled:opacity-60";

type ReadState = "idle" | "loading" | "ready" | "empty" | "error";

export function FillPdfFormSettings() {
  const { t } = useTranslation();
  const s = t.toolSettings["fill-pdf-form"];
  const entry = useFileStore((state) => state.entries[state.selectedIndex]);
  const { processFiles, processing, error, progress } = useToolProcessor("fill-pdf-form");

  const [fields, setFields] = useState<PdfFormField[]>([]);
  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [readState, setReadState] = useState<ReadState>("idle");
  const [flatten, setFlatten] = useState(true);

  const presetSettings = useMemo(() => ({ flatten }), [flatten]);
  const applyPreset = useCallback((next: Record<string, unknown>) => {
    if (next.flatten != null) setFlatten(Boolean(next.flatten));
  }, []);
  useToolPresetBridge("fill-pdf-form", presetSettings, applyPreset);

  const file = entry?.file;

  useEffect(() => {
    if (!file) {
      setFields([]);
      setValues({});
      setReadState("idle");
      return;
    }
    let cancelled = false;
    let doc: pdfjs.PDFDocumentProxy | undefined;
    setReadState("loading");
    (async () => {
      try {
        const data = new Uint8Array(await file.arrayBuffer());
        doc = await pdfjs.getDocument({ data, ...pdfDocumentOptions() }).promise;
        const pages: PdfJsWidgetAnnotation[][] = [];
        for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber += 1) {
          const page = await doc.getPage(pageNumber);
          pages.push((await page.getAnnotations()) as PdfJsWidgetAnnotation[]);
        }
        if (cancelled) return;
        const parsed = pagesToFormFields(pages);
        const editable = parsed.filter((field) => field.type !== "signature" && !field.readOnly);
        const initial: Record<string, FieldValue> = {};
        for (const field of editable) initial[field.name] = field.value;
        setFields(parsed);
        setValues(initial);
        setReadState(editable.length > 0 ? "ready" : "empty");
      } catch {
        if (!cancelled) {
          setFields([]);
          setValues({});
          setReadState("error");
        }
      }
    })();
    return () => {
      cancelled = true;
      doc?.loadingTask.destroy();
    };
  }, [file]);

  const signaturesOnly = fields.length > 0 && fields.every((field) => field.type === "signature");

  const setValue = (name: string, value: FieldValue) =>
    setValues((current) => ({ ...current, [name]: value }));

  const handleProcess = () => {
    if (!file) return;
    processFiles([file], { fields: values, flatten });
  };

  if (readState === "loading") {
    return <p className="text-xs text-muted-foreground">{s.loading}</p>;
  }

  if (readState === "error") {
    return <p className="text-xs text-destructive-ink">{s.readError}</p>;
  }

  if (readState === "empty" || signaturesOnly) {
    return (
      <div className="space-y-1">
        <p className="text-xs text-foreground">{s.noFields}</p>
        <p className="text-xs text-muted-foreground">
          {signaturesOnly ? s.signature : s.noFieldsHint}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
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
        <>
          <div className="space-y-3">
            {fields.map((field) => (
              <FieldInput
                key={`${field.page}:${field.name}`}
                field={field}
                value={values[field.name]}
                onChange={(value) => setValue(field.name, value)}
                readOnlyLabel={s.readOnly}
              />
            ))}
          </div>

          <label className="flex items-start gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={flatten}
              onChange={(event) => setFlatten(event.target.checked)}
              className="mt-0.5"
              data-testid="fill-pdf-form-flatten"
            />
            <span>
              {s.flatten}
              <span className="block text-muted-foreground">{s.flattenHint}</span>
            </span>
          </label>

          <button
            type="button"
            data-testid="fill-pdf-form-submit"
            onClick={handleProcess}
            disabled={!file || processing || readState !== "ready"}
            className="w-full py-2.5 rounded-lg bg-primary text-primary-foreground font-medium disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {s.submit}
          </button>
        </>
      )}
    </div>
  );
}

function FieldInput({
  field,
  value,
  onChange,
  readOnlyLabel,
}: {
  field: PdfFormField;
  value: FieldValue | undefined;
  onChange: (value: FieldValue) => void;
  readOnlyLabel: string;
}) {
  const id = `fill-pdf-form-${field.page}-${field.name.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  if (field.type === "signature") {
    return null;
  }

  if (field.type === "checkbox") {
    return (
      <label className="flex items-center gap-2 text-xs text-foreground">
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          disabled={field.readOnly}
          onChange={(event) => onChange(event.target.checked)}
          data-testid={id}
        />
        <span>
          {field.name}
          {field.readOnly && <span className="ms-1 text-muted-foreground">({readOnlyLabel})</span>}
        </span>
      </label>
    );
  }

  if (field.type === "radio") {
    return (
      <fieldset className="space-y-1">
        <legend className="text-xs text-muted-foreground">{field.name}</legend>
        {(field.options ?? []).map((option) => (
          <label key={option.value} className="flex items-center gap-2 text-xs text-foreground">
            <input
              type="radio"
              name={id}
              checked={value === option.value}
              disabled={field.readOnly}
              onChange={() => onChange(option.value)}
              data-testid={`${id}-${option.value}`}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
    );
  }

  if (field.type === "choice") {
    if (field.multiple) {
      return (
        <div>
          <label htmlFor={id} className="text-xs text-muted-foreground">
            {field.name}
          </label>
          <select
            id={id}
            multiple
            value={Array.isArray(value) ? value : []}
            disabled={field.readOnly}
            onChange={(event) =>
              onChange([...event.target.selectedOptions].map((option) => option.value))
            }
            className={INPUT_CLASS}
            data-testid={id}
          >
            {(field.options ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      );
    }
    return (
      <div>
        <label htmlFor={id} className="text-xs text-muted-foreground">
          {field.name}
        </label>
        <select
          id={id}
          value={typeof value === "string" ? value : ""}
          disabled={field.readOnly}
          onChange={(event) => onChange(event.target.value)}
          className={INPUT_CLASS}
          data-testid={id}
        >
          {(field.options ?? []).map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (field.multiline) {
    return (
      <div>
        <label htmlFor={id} className="text-xs text-muted-foreground">
          {field.name}
          {field.readOnly && <span className="ms-1">({readOnlyLabel})</span>}
        </label>
        <textarea
          id={id}
          rows={3}
          value={typeof value === "string" ? value : ""}
          disabled={field.readOnly}
          onChange={(event) => onChange(event.target.value)}
          className={INPUT_CLASS}
          data-testid={id}
        />
      </div>
    );
  }

  return (
    <div>
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {field.name}
        {field.readOnly && <span className="ms-1">({readOnlyLabel})</span>}
      </label>
      <input
        id={id}
        type="text"
        value={typeof value === "string" ? value : ""}
        disabled={field.readOnly}
        onChange={(event) => onChange(event.target.value)}
        className={INPUT_CLASS}
        data-testid={id}
      />
    </div>
  );
}
