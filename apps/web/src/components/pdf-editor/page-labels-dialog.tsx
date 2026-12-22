import { Hash, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import {
  currentLabelRules,
  type LabelRule,
  MAX_LABEL_PREFIX,
  MAX_LABEL_RULES,
  PAGE_LABEL_STYLES,
  type PageLabelStyle,
  previewPageLabels,
  rulesToOps,
} from "@/lib/pdf-editor/page-labels";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { DocumentDialogFrame } from "./document-dialog-frame";

const FIELD_CLASS =
  "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary";
const PREVIEW_LIMIT = 300;

function initialRules(): LabelRule[] {
  const state = usePdfEditorStore.getState();
  const rules = currentLabelRules(
    state.doc.document,
    state.doc.pages,
    state.inspect.document?.pageLabels,
  );
  const first = rules[0];
  // The first range always starts on page 1: a file whose labels start later cannot be read back.
  if (first && first.startIndex === 0) return rules;
  return [{ startIndex: 0, style: "D", prefix: "", firstNumber: 1 }, ...rules];
}

/** Numbering ranges (roman front matter, a prefix, a restart) with a live preview of each page's label. */
export function PageLabelsDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.documentTools.labels;
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const [rules, setRules] = useState<LabelRule[]>(initialRules);
  const preview = useMemo(() => previewPageLabels(rules, pages.length), [rules, pages.length]);

  const styleNames: Record<PageLabelStyle, string> = {
    D: labels.styleDecimal,
    r: labels.styleLowerRoman,
    R: labels.styleUpperRoman,
    a: labels.styleLowerAlpha,
    A: labels.styleUpperAlpha,
    "": labels.styleNone,
  };

  const patch = (index: number, change: Partial<LabelRule>) =>
    setRules((list) => list.map((rule, i) => (i === index ? { ...rule, ...change } : rule)));

  const addRange = () =>
    setRules((list) => {
      if (list.length >= MAX_LABEL_RULES) return list;
      const last = list[list.length - 1];
      const startIndex = Math.min(pages.length - 1, (last?.startIndex ?? 0) + 1);
      return [...list, { startIndex, style: "D", prefix: "", firstNumber: 1 }];
    });

  const save = () => {
    usePdfEditorStore.getState().updateDocumentOps({ pageLabels: rulesToOps(rules, pages) });
    onClose();
  };

  const removeAll = () => {
    usePdfEditorStore.getState().updateDocumentOps({ pageLabels: [] });
    onClose();
  };

  return (
    <DocumentDialogFrame
      testId="pe-labels-dialog"
      title={labels.title}
      icon={<Hash size={15} aria-hidden="true" />}
      onClose={onClose}
      onSubmit={save}
      wide
      footer={
        <>
          <button
            type="button"
            data-testid="pe-labels-remove-all"
            onClick={removeAll}
            className="rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
          >
            {labels.removeAll}
          </button>
          <div className="ms-auto flex gap-2">
            <button
              type="button"
              data-testid="pe-labels-cancel"
              onClick={onClose}
              className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              data-testid="pe-labels-save"
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
            >
              {labels.apply}
            </button>
          </div>
        </>
      }
    >
      <p className="text-xs text-muted-foreground">{labels.intro}</p>
      <ul className="mt-3 flex flex-col gap-2">
        {rules.map((rule, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: ranges have no id; rows are edited in place
            key={index}
            data-testid="pe-labels-rule"
            className="grid grid-cols-[1fr_1.4fr_1fr_5rem_auto] items-end gap-2"
          >
            <label className="text-xs text-muted-foreground">
              {labels.startPage}
              <input
                type="number"
                min={1}
                max={pages.length}
                disabled={index === 0}
                data-testid="pe-labels-start"
                value={rule.startIndex + 1}
                onChange={(event) => {
                  const n = Math.floor(Number(event.target.value));
                  if (Number.isFinite(n)) {
                    patch(index, { startIndex: Math.min(pages.length, Math.max(1, n)) - 1 });
                  }
                }}
                className={FIELD_CLASS}
              />
            </label>
            <label className="text-xs text-muted-foreground">
              {labels.style}
              <select
                data-testid="pe-labels-style"
                value={rule.style}
                onChange={(event) => patch(index, { style: event.target.value as PageLabelStyle })}
                className={FIELD_CLASS}
              >
                {PAGE_LABEL_STYLES.map((style) => (
                  <option key={style || "none"} value={style}>
                    {styleNames[style]}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-muted-foreground">
              {labels.prefix}
              <input
                type="text"
                maxLength={MAX_LABEL_PREFIX}
                data-testid="pe-labels-prefix"
                value={rule.prefix}
                onChange={(event) => patch(index, { prefix: event.target.value })}
                className={FIELD_CLASS}
              />
            </label>
            <label className="text-xs text-muted-foreground">
              {labels.firstNumber}
              <input
                type="number"
                min={1}
                disabled={rule.style === ""}
                data-testid="pe-labels-first"
                value={rule.firstNumber}
                onChange={(event) => {
                  const n = Math.floor(Number(event.target.value));
                  if (Number.isFinite(n)) patch(index, { firstNumber: Math.max(1, n) });
                }}
                className={FIELD_CLASS}
              />
            </label>
            <button
              type="button"
              data-testid="pe-labels-remove"
              aria-label={format(labels.removeRange, { n: index + 1 })}
              title={format(labels.removeRange, { n: index + 1 })}
              disabled={index === 0}
              onClick={() => setRules((list) => list.filter((_, i) => i !== index))}
              className="flex h-8 w-8 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:invisible"
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        data-testid="pe-labels-add"
        disabled={rules.length >= MAX_LABEL_RULES || pages.length < 2}
        onClick={addRange}
        className="mt-3 flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm text-foreground hover:bg-muted disabled:opacity-40"
      >
        <Plus size={14} aria-hidden="true" />
        {labels.addRange}
      </button>
      <h3 className="mt-4 text-xs font-medium text-foreground">{labels.preview}</h3>
      <ol
        data-testid="pe-labels-preview"
        className="mt-1.5 flex max-h-40 flex-wrap gap-1 overflow-y-auto"
      >
        {preview.slice(0, PREVIEW_LIMIT).map((label, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: one chip per page, in page order
            key={i}
            data-testid="pe-labels-preview-item"
            title={format(labels.previewPage, { page: i + 1 })}
            className="rounded border border-border px-1.5 py-0.5 text-xs tabular-nums text-foreground"
          >
            {label || <span className="text-muted-foreground">{labels.previewNone}</span>}
          </li>
        ))}
        {preview.length > PREVIEW_LIMIT && (
          <li className="px-1 text-xs text-muted-foreground">
            {format(labels.previewMore, { count: preview.length - PREVIEW_LIMIT })}
          </li>
        )}
      </ol>
    </DocumentDialogFrame>
  );
}
