import type { EditObject } from "@snapotter/shared";
import { Crop, ImageUp, RotateCcw } from "lucide-react";
import { NumberSlider } from "@/components/common/number-slider";
import { useTranslation } from "@/contexts/i18n-context";
import { normalizeDegrees } from "@/lib/pdf-editor/object-transform";
import { isFullCrop, uncropImage } from "@/lib/pdf-editor/placement";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { startCropping, stopCropping, useEditingStore } from "../editing-store";
import { openImagePicker } from "../image-insert";
import { ActionButton, OpacityField, SectionStack } from "./controls";
import type { PropertySectionProps } from "./registry";

type ImageObject = Extract<EditObject, { type: "image" }>;

export function ImageProperties({ objects }: PropertySectionProps) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.image;
  const image = objects[0] as ImageObject | undefined;
  const cropping = useEditingStore((s) => image !== undefined && s.croppingId === image.id);
  if (!image) return null;
  const update = (patch: Partial<ImageObject>, field: string) =>
    usePdfEditorStore
      .getState()
      .updateObject(image.id, patch, { coalesceKey: `props:${image.id}:${field}` });

  return (
    <SectionStack testId="pe-properties-image">
      {image.role !== "image" && (
        <p data-testid="pe-image-visual-signature" className="text-xs text-muted-foreground">
          {image.role === "initials"
            ? t.pdfEditor.sign.visualInitialsNote
            : t.pdfEditor.sign.visualNote}
        </p>
      )}
      <ActionButton
        testId="pe-image-replace"
        onClick={() => openImagePicker({ pageId: image.pageId, point: null, replaceId: image.id })}
      >
        <ImageUp />
        {labels.replace}
      </ActionButton>
      <div className="flex gap-1">
        <ActionButton
          testId="pe-image-crop"
          onClick={() => (cropping ? stopCropping() : startCropping(image.id))}
        >
          <Crop />
          {cropping ? labels.cropDone : labels.crop}
        </ActionButton>
        <ActionButton
          testId="pe-image-crop-reset"
          disabled={isFullCrop(image.crop)}
          onClick={() => update(uncropImage(image), "crop")}
        >
          <RotateCcw />
          {labels.cropReset}
        </ActionButton>
      </div>
      <OpacityField
        id="pe-image-opacity"
        value={image.opacity}
        onChange={(opacity) => update({ opacity }, "opacity")}
      />
      <NumberSlider
        id="pe-image-rotation"
        label={t.pdfEditor.properties.rotation}
        value={Math.round(normalizeDegrees(image.rotation))}
        min={0}
        max={359}
        unit="°"
        onChange={(rotation) => update({ rotation }, "rotation")}
      />
    </SectionStack>
  );
}
