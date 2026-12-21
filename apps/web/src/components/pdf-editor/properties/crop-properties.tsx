import { useEffect, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  type CropScope,
  type CropTargetPage,
  type CropUnit,
  cropFromMargins,
  cropsForTargets,
  type Margins,
  marginsDisplayToU,
  marginsOf,
  marginsUToDisplay,
  ptToUnit,
  scopeTargetIds,
  unitToPt,
  unrotatedPageSize,
  visibleRect,
} from "@/lib/pdf-editor/crop";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import {
  CROP_RANGE_OPTION,
  CROP_SCOPE_OPTION,
  CROP_UNIT_OPTION,
  useCropDraft,
} from "../crop-store";
import { usePdfDocuments } from "../pdf-documents-context";
import { ActionButton, Section, SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";

const EDGES = ["top", "right", "bottom", "left"] as const;
const SCOPES: readonly CropScope[] = ["page", "all", "range"];
const UNITS: readonly CropUnit[] = ["pt", "mm", "in"];

function MarginField({
  edge,
  label,
  valuePt,
  unit,
  onChange,
}: {
  edge: (typeof EDGES)[number];
  label: string;
  valuePt: number;
  unit: CropUnit;
  onChange: (pt: number) => void;
}) {
  const shown = ptToUnit(valuePt, unit);
  const [text, setText] = useState(String(shown));
  useEffect(() => {
    setText((current) => (Number(current) === shown ? current : String(shown)));
  }, [shown]);
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step={unit === "pt" ? 1 : 0.1}
        data-testid={`pe-crop-margin-${edge}`}
        data-owns-keys="true"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          const value = Number(event.target.value);
          if (event.target.value !== "" && Number.isFinite(value) && value >= 0) {
            onChange(unitToPt(value, unit));
          }
        }}
        className="h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground"
      />
    </label>
  );
}

/**
 * The crop tool's options (shown in place of the selection's properties):
 * margins of the crop being drawn, which pages it applies to, Apply and Reset.
 */
export function CropProperties(_props: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.crop;
  const documents = usePdfDocuments();
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const currentPage = usePdfEditorStore((s) => s.currentPage);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const draft = useCropDraft((s) => s.draft);

  const scope = (toolOptions[CROP_SCOPE_OPTION] as CropScope | undefined) ?? "page";
  const unit = (toolOptions[CROP_UNIT_OPTION] as CropUnit | undefined) ?? "mm";
  const rangeText = (toolOptions[CROP_RANGE_OPTION] as string | undefined) ?? "";

  const reference = pages.find((p) => p.id === draft?.pageId) ?? pages[currentPage] ?? pages[0];
  if (!reference) return null;

  const describe = (ref: (typeof pages)[number]): CropTargetPage => ({
    id: ref.id,
    size: unrotatedPageSize(ref, documents),
    rotation: displayRotation(ref.rotate, viewRotation),
  });
  const refInfo = describe(reference);
  const rect = draft?.rect ?? visibleRect(reference.cropBox, refInfo.size);
  const margins = marginsUToDisplay(marginsOf(rect, refInfo.size), refInfo.rotation);

  const targetIds = scopeTargetIds(scope, pages, reference.id, rangeText);
  const rangeInvalid = scope === "range" && targetIds === null;
  const anyCropped = (targetIds ?? []).some((id) => pages.find((p) => p.id === id)?.cropBox);

  const setOption = (patch: Record<string, unknown>) =>
    usePdfEditorStore.getState().setToolOptions(patch);

  const setMargin = (edge: keyof Margins, pt: number) => {
    const next = marginsDisplayToU({ ...margins, [edge]: pt }, refInfo.rotation);
    useCropDraft.getState().setDraft(reference.id, cropFromMargins(next, refInfo.size));
  };

  const apply = () => {
    if (!draft || !targetIds) return;
    const targets = targetIds
      .map((id) => pages.find((p) => p.id === id))
      .filter((p): p is (typeof pages)[number] => p !== undefined)
      .map(describe);
    usePdfEditorStore
      .getState()
      .cropPages(cropsForTargets({ page: refInfo, crop: draft.rect }, targets));
    useCropDraft.getState().clearDraft();
  };

  const reset = () => {
    if (!targetIds) return;
    usePdfEditorStore.getState().cropPages(new Map(targetIds.map((id) => [id, null])));
    useCropDraft.getState().clearDraft();
  };

  return (
    <SectionStack testId="pe-properties-crop">
      <p className="text-xs text-muted-foreground">{labels.hint}</p>

      <Section title={labels.margins}>
        <div className="grid grid-cols-2 gap-2">
          {EDGES.map((edge) => (
            <MarginField
              key={edge}
              edge={edge}
              label={labels[edge]}
              valuePt={margins[edge]}
              unit={unit}
              onChange={(pt) => setMargin(edge, pt)}
            />
          ))}
        </div>
        <fieldset aria-label={labels.unit} className="flex gap-1.5">
          {UNITS.map((u) => (
            <button
              key={u}
              type="button"
              data-testid={`pe-crop-unit-${u}`}
              aria-pressed={unit === u}
              onClick={() => setOption({ [CROP_UNIT_OPTION]: u })}
              className={cn(
                "h-8 min-w-10 rounded-md border px-2 text-xs",
                unit === u
                  ? "border-primary bg-primary/10 text-foreground"
                  : "border-border text-foreground hover:bg-muted",
              )}
            >
              {u}
            </button>
          ))}
        </fieldset>
      </Section>

      <Section title={labels.applyTo}>
        <fieldset aria-label={labels.applyTo} className="flex flex-col gap-1.5">
          {SCOPES.map((value) => (
            <label key={value} className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="radio"
                name="pe-crop-scope"
                data-testid={`pe-crop-scope-${value}`}
                checked={scope === value}
                onChange={() => setOption({ [CROP_SCOPE_OPTION]: value })}
              />
              {labels.scope[value]}
            </label>
          ))}
        </fieldset>
        {scope === "range" && (
          <div className="flex flex-col gap-1">
            <input
              type="text"
              data-testid="pe-crop-range"
              data-owns-keys="true"
              aria-label={labels.range}
              aria-invalid={rangeInvalid}
              placeholder={labels.rangePlaceholder}
              value={rangeText}
              onChange={(event) => setOption({ [CROP_RANGE_OPTION]: event.target.value })}
              className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
            />
            {rangeInvalid && (
              <p
                role="alert"
                data-testid="pe-crop-range-error"
                className="text-xs text-destructive"
              >
                {format(labels.rangeInvalid, { count: pages.length })}
              </p>
            )}
          </div>
        )}
        {scope !== "page" && <p className="text-xs text-muted-foreground">{labels.marginsNote}</p>}
      </Section>

      <div className="flex flex-col gap-2">
        <ActionButton testId="pe-crop-apply" onClick={apply} disabled={!draft || !targetIds}>
          {labels.apply}
        </ActionButton>
        <ActionButton
          testId="pe-crop-reset"
          onClick={reset}
          disabled={!targetIds || (!anyCropped && !draft)}
        >
          {labels.reset}
        </ActionButton>
      </div>
    </SectionStack>
  );
}
