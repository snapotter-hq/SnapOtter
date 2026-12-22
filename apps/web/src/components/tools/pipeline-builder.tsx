import {
  type CollisionDescriptor,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { type Modality, TOOLS } from "@snapotter/shared";
import { AlertTriangle, GripVertical, Workflow, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { ICON_MAP } from "@/lib/icon-map";
import { computeStepWarnings, type StepWarning } from "@/lib/pipeline-compat";
import { getToolName } from "@/lib/tool-i18n";
import { cn } from "@/lib/utils";
import type { PipelineStep } from "@/stores/pipeline-store";
import { hasConfigurablePipelineSettings, PipelineStepSettings } from "./pipeline-step-settings";
import { getSettingsSummary } from "./pipeline-step-summary";
import { ToolPresetProvider, ToolPresetsBar, useToolPresetBridge } from "./tool-presets";

interface PipelineBuilderProps {
  steps: PipelineStep[];
  expandedStepId: string | null;
  uploadedModality?: Modality | null;
  toolPresetsEnabled?: boolean;
  onRemoveStep: (id: string) => void;
  onReorderSteps: (activeId: string, overId: string) => void;
  onUpdateSettings: (id: string, settings: Record<string, unknown>) => void;
  onToggleStep: (id: string | null) => void;
}

/* ------------------------------------------------------------------ */
/*  SortableStep                                                       */
/* ------------------------------------------------------------------ */

interface SortableStepProps {
  step: PipelineStep;
  index: number;
  isExpanded: boolean;
  toolPresetsEnabled?: boolean;
  warning?: StepWarning | null;
  onToggle: () => void;
  onRemove: () => void;
  onUpdateSettings: (settings: Record<string, unknown>) => void;
}

/** Shared step badge, icon, title, warning, and summary for a step row and its drag overlay. */
function StepHeaderIdentity({
  step,
  index,
  showSummary,
  warning,
}: {
  step: PipelineStep;
  index: number;
  showSummary: boolean;
  warning?: StepWarning | null;
}) {
  const { t, locale } = useTranslation();
  const tool = TOOLS.find((item) => item.id === step.toolId);
  if (!tool) return null;

  const Icon = (ICON_MAP[tool.icon] as React.ComponentType<{ className?: string }>) ?? Workflow;
  const summary = showSummary ? getSettingsSummary(step.toolId, step.settings, t, locale) : null;

  return (
    <>
      {/* Step number badge */}
      <span className="w-6 h-6 rounded-full bg-primary/10 text-primary-ink text-xs font-semibold flex items-center justify-center shrink-0">
        {index + 1}
      </span>

      {/* Tool icon + name */}
      <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
      <span className="text-sm font-medium text-foreground">
        {getToolName(t, tool.id, tool.name)}
      </span>

      {/* Modality mismatch warning */}
      {warning && (
        <span
          title={format(t.automate.modalityWarningTooltip, {
            expected: warning.expects,
            received: warning.receives,
          })}
          className="inline-flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-400 ms-1"
        >
          <AlertTriangle className="h-3 w-3" />
          {t.automate.modalityWarning}
        </span>
      )}

      {/* Settings summary when collapsed */}
      {summary && <span className="text-xs text-muted-foreground truncate ms-1">{summary}</span>}

      <span className="flex-1" />
    </>
  );
}

function SortableStep({
  step,
  index,
  isExpanded,
  toolPresetsEnabled,
  warning,
  onToggle,
  onRemove,
  onUpdateSettings,
}: SortableStepProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: step.id,
  });
  const { role: _dragRole, tabIndex: dragTabIndex, ...dragAttributes } = attributes;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  if (!TOOLS.some((item) => item.id === step.toolId)) return null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "rounded-lg border bg-background overflow-hidden transition-colors",
        isDragging && "opacity-40",
        isExpanded ? "border-primary" : "border-border",
      )}
    >
      {/* Header row - click or press Enter/Space on the label area to expand/collapse */}
      <div className="flex items-center gap-2 px-3 w-full text-start">
        {/* Drag handle */}
        {
          // biome-ignore lint/a11y/useSemanticElements: span[aria-roledescription=sortable] preserves unit and mobile E2E selectors
          <span
            role="button"
            tabIndex={dragTabIndex}
            {...dragAttributes}
            {...listeners}
            aria-label={t.a11y.dragToReorder}
            title={t.a11y.dragToReorder}
            style={{ WebkitTouchCallout: "none" }}
            className="select-none [-webkit-touch-callout:none] cursor-grab active:cursor-grabbing p-0.5 rounded hover:bg-muted text-muted-foreground shrink-0 focus-visible:outline-2 focus-visible:outline-ring"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              listeners?.onKeyDown?.(e);
            }}
          >
            <GripVertical className="h-4 w-4" />
          </span>
        }

        {
          // biome-ignore lint/a11y/useSemanticElements: div[role=button] preserves step-row selectors without nesting buttons
          <div
            role="button"
            tabIndex={0}
            aria-expanded={isExpanded}
            onClick={onToggle}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onToggle();
              }
            }}
            className="flex items-center gap-2 flex-1 min-w-0 py-3 text-start cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-ring"
          >
            <StepHeaderIdentity
              step={step}
              index={index}
              showSummary={!isExpanded}
              warning={warning}
            />
          </div>
        }

        {/* Remove button */}
        <button
          type="button"
          onClick={onRemove}
          aria-label={t.automate.removeStep}
          title={t.automate.removeStep}
          className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {isExpanded && (
        <div className="border-t border-border p-3 bg-muted/10 space-y-3">
          <ToolPresetProvider>
            <PipelineStepPresets
              toolId={step.toolId}
              settings={step.settings}
              toolPresetsEnabled={toolPresetsEnabled}
              onChange={onUpdateSettings}
            />
          </ToolPresetProvider>
        </div>
      )}
    </div>
  );
}

/**
 * Saves and loads a preset for one pipeline step. The bridge publishes the
 * step's own settings payload, and applying a preset writes it back through
 * `onChange`, so a pipeline stores exactly what an apply produced. Remounting
 * the controls replays the payload through the same seed path a template uses.
 */
function PipelineStepPresets({
  toolId,
  settings,
  toolPresetsEnabled,
  onChange,
}: {
  toolId: string;
  settings: Record<string, unknown>;
  toolPresetsEnabled?: boolean;
  onChange: (settings: Record<string, unknown>) => void;
}) {
  const { applyKey } = useToolPresetBridge(
    hasConfigurablePipelineSettings(toolId) ? toolId : null,
    settings,
    onChange,
  );
  return (
    <>
      {toolPresetsEnabled !== false && <ToolPresetsBar />}
      <PipelineStepSettings
        key={applyKey}
        toolId={toolId}
        settings={settings}
        onChange={onChange}
      />
    </>
  );
}

function StepDragOverlay({
  step,
  index,
  warning,
}: {
  step: PipelineStep;
  index: number;
  warning?: StepWarning | null;
}) {
  if (!TOOLS.some((item) => item.id === step.toolId)) return null;

  return (
    <div
      data-testid="pipeline-step-drag-overlay"
      className="rounded-lg border border-primary bg-background overflow-hidden shadow-lg opacity-90 select-none pointer-events-none cursor-grabbing"
    >
      <div className="flex items-center gap-2 p-3 w-full text-start">
        <span className="p-0.5 rounded text-muted-foreground" aria-hidden="true">
          <GripVertical className="h-4 w-4" />
        </span>
        <StepHeaderIdentity step={step} index={index} showSummary warning={warning} />
        <span className="p-1 rounded text-muted-foreground" aria-hidden="true">
          <X className="h-4 w-4" />
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  PipelineBuilder                                                    */
/* ------------------------------------------------------------------ */

/**
 * Match pointer Y (or DragOverlay vertical midpoint for keyboard drags) against each
 * step's vertical [top, bottom] span so tall expanded steps do not skew center distances.
 */
const verticalStepCollision: CollisionDetection = ({
  active,
  collisionRect,
  droppableRects,
  droppableContainers,
  pointerCoordinates,
}) => {
  const referenceY = pointerCoordinates
    ? pointerCoordinates.y
    : collisionRect.top + collisionRect.height / 2;

  const collisions: Array<CollisionDescriptor & { isActive: boolean; centerDist: number }> = [];

  for (const droppableContainer of droppableContainers) {
    const { id } = droppableContainer;
    const rect = droppableRects.get(id);
    if (!rect) continue;

    const edgeDist =
      referenceY < rect.top
        ? rect.top - referenceY
        : referenceY > rect.bottom
          ? referenceY - rect.bottom
          : 0;
    const centerDist = Math.abs(referenceY - (rect.top + rect.bottom) / 2);

    collisions.push({
      id,
      data: { droppableContainer, value: edgeDist },
      isActive: id === active.id,
      centerDist,
    });
  }

  collisions.sort((a, b) => {
    const valueDiff = a.data.value - b.data.value;
    if (valueDiff !== 0) return valueDiff;
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return a.centerDist - b.centerDist;
  });

  return collisions.map(({ id, data }) => ({ id, data }));
};

export function PipelineBuilder({
  steps,
  expandedStepId,
  uploadedModality,
  toolPresetsEnabled,
  onRemoveStep,
  onReorderSteps,
  onUpdateSettings,
  onToggleStep,
}: PipelineBuilderProps) {
  const { t } = useTranslation();
  const [activeId, setActiveId] = useState<string | null>(null);
  const warnings = computeStepWarnings(
    steps.map((s) => s.toolId),
    uploadedModality ?? null,
  );
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (activeId !== null && !steps.some((s) => s.id === activeId)) {
      setActiveId(null);
    }
  }, [activeId, steps]);

  function handleDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const { active, over } = event;
    if (over && active.id !== over.id) {
      onReorderSteps(String(active.id), String(over.id));
    }
  }

  function handleDragCancel() {
    setActiveId(null);
  }

  const activeIndex = activeId !== null ? steps.findIndex((s) => s.id === activeId) : -1;
  const activeStep = activeIndex >= 0 ? steps[activeIndex] : null;

  if (steps.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="p-4 rounded-full bg-muted/50 mb-4">
          <Workflow className="h-8 w-8 text-muted-foreground" />
        </div>
        <h2 className="text-sm font-medium text-foreground mb-1">{t.automate.noStepsHeading}</h2>
        <p className="text-sm text-muted-foreground max-w-[240px]">{t.automate.addToolsPrompt}</p>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={verticalStepCollision}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext items={steps.map((s) => s.id)} strategy={verticalListSortingStrategy}>
        <div className="space-y-2">
          {steps.map((step, idx) => (
            <SortableStep
              key={step.id}
              step={step}
              index={idx}
              isExpanded={expandedStepId === step.id}
              toolPresetsEnabled={toolPresetsEnabled}
              warning={warnings[idx]}
              onToggle={() => onToggleStep(expandedStepId === step.id ? null : step.id)}
              onRemove={() => onRemoveStep(step.id)}
              onUpdateSettings={(s) => onUpdateSettings(step.id, s)}
            />
          ))}
        </div>
      </SortableContext>
      <DragOverlay dropAnimation={null}>
        {activeStep ? (
          <StepDragOverlay step={activeStep} index={activeIndex} warning={warnings[activeIndex]} />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
