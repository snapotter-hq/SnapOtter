import type { OutlineItem } from "@snapotter/shared";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { PanelEmpty } from "./panel-empty";

interface OutlinePanelProps {
  /** Jump to a base page index (inspect outline pages are 1-based). */
  onSelectBasePage: (baseIndex: number) => void;
}

function OutlineTree({
  items,
  depth,
  onSelect,
}: {
  items: OutlineItem[];
  depth: number;
  onSelect: (baseIndex: number) => void;
}) {
  return (
    <ul className="flex flex-col">
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: outline entries have no id and titles repeat
        <li key={`${depth}-${i}`}>
          <button
            type="button"
            data-testid="pe-outline-item"
            disabled={item.page < 1}
            onClick={() => onSelect(item.page - 1)}
            className="w-full truncate rounded px-2 py-1 text-start text-sm text-foreground hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent"
            style={{ paddingInlineStart: `${0.5 + depth * 0.875}rem` }}
            title={item.title}
          >
            {item.title}
          </button>
          {item.children.length > 0 && (
            <OutlineTree items={item.children} depth={depth + 1} onSelect={onSelect} />
          )}
        </li>
      ))}
    </ul>
  );
}

/** Read-only bookmarks from inspect; editing comes with the outline task. */
export function OutlinePanel({ onSelectBasePage }: OutlinePanelProps) {
  const { t } = useTranslation();
  const outline = usePdfEditorStore((s) => s.inspect.document?.outline ?? []);
  if (outline.length === 0) {
    return <PanelEmpty testId="pe-panel-outline">{t.pdfEditor.panels.outlineEmpty}</PanelEmpty>;
  }
  return (
    <div data-testid="pe-panel-outline" className="h-full overflow-y-auto p-2">
      <OutlineTree items={outline} depth={0} onSelect={onSelectBasePage} />
    </div>
  );
}
