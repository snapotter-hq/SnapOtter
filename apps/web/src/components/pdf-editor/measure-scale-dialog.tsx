import { Ruler } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import {
  MEASURE_UNITS,
  PAGE_LENGTH_UNITS,
  type PageLengthUnit,
  scaleFromRatio,
} from "@/lib/pdf-editor/measure";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { useMeasureUi } from "./measure-store";

const PAGE_UNITS = Object.keys(PAGE_LENGTH_UNITS) as PageLengthUnit[];
const roundTo = (n: number) => String(Math.round(n * 100) / 100);

function ScaleForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.measure.dialog;
  const scale = usePdfEditorStore((s) => s.measureScale);
  const drawn = useMeasureUi((s) => s.drawnPoints);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [pageLength, setPageLength] = useState(
    drawn !== null ? roundTo(drawn) : scale ? roundTo(scale.pdfPoints) : "",
  );
  const [pageUnit, setPageUnit] = useState<PageLengthUnit>("pt");
  const [real, setReal] = useState(scale ? String(scale.value) : "");
  const [unit, setUnit] = useState<(typeof MEASURE_UNITS)[number]>(scale?.unit ?? "in");
  const [showError, setShowError] = useState(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onClose]);

  const parsed = scaleFromRatio(Number(pageLength), pageUnit, Number(real), unit);

  const save = () => {
    if (!parsed) {
      setShowError(true);
      return;
    }
    usePdfEditorStore.getState().setMeasureScale(parsed);
    onClose();
  };

  const field = "h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="pe-measure-scale-dialog"
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-y-auto rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <Ruler size={15} className="text-primary" aria-hidden="true" />
            </span>
            <div>
              <h2 id={titleId} className="text-sm font-semibold text-foreground">
                {labels.title}
              </h2>
              <p className="text-xs text-muted-foreground">{labels.description}</p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pe-scale-page" className="text-xs font-medium text-muted-foreground">
              {labels.pageLength}
            </label>
            <div className="flex gap-2">
              <input
                id="pe-scale-page"
                data-testid="pe-scale-page-length"
                inputMode="decimal"
                value={pageLength}
                onChange={(event) => setPageLength(event.target.value)}
                className={`${field} min-w-0 flex-1`}
              />
              <select
                aria-label={labels.unit}
                data-testid="pe-scale-page-unit"
                value={pageUnit}
                onChange={(event) => setPageUnit(event.target.value as PageLengthUnit)}
                className={field}
              >
                {PAGE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
            {drawn !== null && (
              <p data-testid="pe-scale-drawn" className="text-xs text-muted-foreground">
                {format(labels.drawnLine, { length: roundTo(drawn) })}
              </p>
            )}
            <button
              type="button"
              data-testid="pe-scale-draw"
              onClick={() => {
                usePdfEditorStore.getState().setTool("measure");
                useMeasureUi.getState().startCalibration();
              }}
              className="self-start rounded-md border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
            >
              {labels.drawLine}
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pe-scale-real" className="text-xs font-medium text-muted-foreground">
              {labels.realLength}
            </label>
            <div className="flex gap-2">
              <input
                id="pe-scale-real"
                data-testid="pe-scale-real-length"
                inputMode="decimal"
                value={real}
                onChange={(event) => setReal(event.target.value)}
                className={`${field} min-w-0 flex-1`}
              />
              <select
                aria-label={labels.unit}
                data-testid="pe-scale-real-unit"
                value={unit}
                onChange={(event) => setUnit(event.target.value as (typeof MEASURE_UNITS)[number])}
                className={field}
              >
                {MEASURE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {showError && !parsed && (
            <p role="alert" data-testid="pe-scale-error" className="text-xs text-destructive">
              {labels.invalid}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              data-testid="pe-scale-cancel"
              onClick={onClose}
              className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
            >
              {labels.cancel}
            </button>
            <button
              type="submit"
              data-testid="pe-scale-save"
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              {labels.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** The measuring scale dialog, and the banner shown while a calibration line is drawn. */
export function MeasureScaleDialog() {
  const { t } = useTranslation();
  const open = useMeasureUi((s) => s.dialogOpen);
  const calibrating = useMeasureUi((s) => s.calibrating);
  const drawn = useMeasureUi((s) => s.drawnPoints);
  const close = useMeasureUi((s) => s.closeDialog);
  return (
    <>
      {open && <ScaleForm key={drawn ?? "typed"} onClose={close} />}
      {calibrating && (
        <div
          role="status"
          data-testid="pe-calibrating"
          className="fixed start-1/2 top-16 z-[60] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-background px-4 py-2 text-sm shadow-lg rtl:translate-x-1/2"
        >
          <span>{t.pdfEditor.measure.calibrating}</span>
          <button
            type="button"
            data-testid="pe-calibrating-cancel"
            onClick={() => useMeasureUi.getState().cancelCalibration()}
            className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted"
          >
            {t.pdfEditor.measure.cancelCalibration}
          </button>
        </div>
      )}
    </>
  );
}
