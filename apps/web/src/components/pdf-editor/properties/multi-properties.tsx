import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  Trash2,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import type { AlignMode, DistributeAxis } from "@/lib/pdf-editor/align";
import { objectCaps } from "@/lib/pdf-editor/object-transform";
import { alignSelection, deleteSelection, distributeSelection } from "../selection-actions";
import type { PropertySectionProps } from "./registry";

function IconButton({
  testId,
  label,
  onClick,
  disabled,
  children,
}: {
  testId: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-9 items-center justify-center rounded-md border border-border text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"
    >
      {children}
    </button>
  );
}

const ALIGN: Array<{ mode: AlignMode; icon: ReactNode }> = [
  { mode: "left", icon: <AlignStartVertical /> },
  { mode: "center", icon: <AlignCenterVertical /> },
  { mode: "right", icon: <AlignEndVertical /> },
  { mode: "top", icon: <AlignStartHorizontal /> },
  { mode: "middle", icon: <AlignCenterHorizontal /> },
  { mode: "bottom", icon: <AlignEndHorizontal /> },
];

const DISTRIBUTE: Array<{ axis: DistributeAxis; icon: ReactNode }> = [
  { axis: "horizontal", icon: <AlignHorizontalDistributeCenter /> },
  { axis: "vertical", icon: <AlignVerticalDistributeCenter /> },
];

/** Several objects selected: line them up, space them out, or delete them. */
export function MultiProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.selection;
  const movable = objects.filter((object) => objectCaps(object).movable);
  const onePage = movable.every((object) => object.pageId === movable[0]?.pageId);
  const canAlign = movable.length >= 2 && onePage;
  const canDistribute = movable.length >= 3 && onePage;

  return (
    <div data-testid="pe-properties-multi" className="flex flex-col gap-3 px-3 pb-3">
      <p className="pt-2 text-sm text-foreground">
        {format(t.pdfEditor.properties.selection, { count: objects.length })}
      </p>
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">{labels.align}</h3>
        <div className="grid grid-cols-6 gap-1">
          {ALIGN.map(({ mode, icon }) => (
            <IconButton
              key={mode}
              testId={`pe-align-${mode}`}
              label={labels.alignModes[mode]}
              disabled={!canAlign}
              onClick={() => alignSelection(mode)}
            >
              {icon}
            </IconButton>
          ))}
        </div>
      </section>
      <section className="flex flex-col gap-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">{labels.distribute}</h3>
        <div className="grid grid-cols-6 gap-1">
          {DISTRIBUTE.map(({ axis, icon }) => (
            <IconButton
              key={axis}
              testId={`pe-distribute-${axis}`}
              label={labels.distributeAxes[axis]}
              disabled={!canDistribute}
              onClick={() => distributeSelection(axis)}
            >
              {icon}
            </IconButton>
          ))}
        </div>
      </section>
      <button
        type="button"
        data-testid="pe-selection-delete"
        onClick={deleteSelection}
        className="flex h-9 items-center justify-center gap-2 rounded-md border border-border text-sm text-foreground hover:bg-muted [&_svg]:h-4 [&_svg]:w-4"
      >
        <Trash2 />
        {labels.delete}
      </button>
    </div>
  );
}
