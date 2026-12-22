import { STAMP_PRESETS } from "@snapotter/shared";
import { CalendarDays, ImagePlus, PenLine } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { uploadEditorAsset } from "@/lib/pdf-editor/assets";
import {
  DEFAULT_STAMP_TEXT_COLOR,
  STAMP_ARTWORK,
  STAMP_CHOICE_OPTION,
  STAMP_TEXT_COLORS,
  type StampChoice,
  stampChoice,
} from "@/lib/pdf-editor/stamps";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { IMAGE_ACCEPT, isPlaceableImage, uploadableImage } from "./image-insert";
import { ColorField, Section, ToggleButton } from "./properties/controls";
import { StampBadge } from "./stamp-badge";

const choose = (choice: StampChoice) =>
  usePdfEditorStore.getState().setToolOptions({ [STAMP_CHOICE_OPTION]: choice });

async function decode(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The stamp tool's options: standard stamps, a custom text stamp, a picture stamp and quick stamps. */
export function StampPicker() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.stamp;
  const toolOptions = usePdfEditorStore((s) => s.toolOptions);
  const session = usePdfEditorStore((s) => s.session);
  const current = stampChoice(toolOptions);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const textChoice = current.kind === "text" ? current : null;
  const [text, setText] = useState(textChoice?.text ?? "");
  const [color, setColor] = useState(textChoice?.color ?? DEFAULT_STAMP_TEXT_COLOR);

  const chooseText = (nextText: string, nextColor: string) => {
    setText(nextText);
    setColor(nextColor);
    choose({ kind: "text", text: nextText, color: nextColor });
  };

  const pickPicture = async (file: File) => {
    if (!session || !isPlaceableImage(file)) {
      toast.error(labels.pictureFailed, { id: "pdf-editor-stamp-picture" });
      return;
    }
    setBusy(true);
    try {
      const img = await decode(file);
      const width = img.naturalWidth || 120;
      const height = img.naturalHeight || 60;
      const upload = await uploadableImage(file, img, {
        width: 120,
        height: (120 * height) / width,
      });
      const { assetId } = await uploadEditorAsset(session.id, upload, "image");
      choose({ kind: "image", assetId, width, height, name: file.name });
    } catch {
      toast.error(labels.pictureFailed, { id: "pdf-editor-stamp-picture" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Section title={labels.presets}>
        <div className="grid grid-cols-2 gap-1.5" data-testid="pe-stamp-presets">
          {STAMP_PRESETS.map((name) => {
            const pressed = current.kind === "preset" && current.name === name;
            return (
              <button
                key={name}
                type="button"
                aria-pressed={pressed}
                aria-label={STAMP_ARTWORK[name].join(" ")}
                title={STAMP_ARTWORK[name].join(" ")}
                data-testid={`pe-stamp-preset-${name}`}
                onClick={() => choose({ kind: "preset", name })}
                className={cn(
                  "h-11 rounded-md border bg-background p-1 hover:bg-muted",
                  pressed ? "border-primary ring-2 ring-primary/40" : "border-border",
                )}
              >
                <StampBadge name={name} />
              </button>
            );
          })}
        </div>
      </Section>
      <Section title={labels.custom}>
        <input
          type="text"
          data-testid="pe-stamp-custom-text"
          aria-label={labels.textLabel}
          placeholder={labels.textPlaceholder}
          value={text}
          maxLength={200}
          onChange={(event) => chooseText(event.target.value, color)}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
        />
        <ColorField
          id="pe-stamp-custom-color"
          label={labels.color}
          value={color}
          presets={STAMP_TEXT_COLORS}
          onChange={(next) => next && chooseText(text, next)}
        />
      </Section>
      <Section title={labels.image}>
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_ACCEPT}
          hidden
          tabIndex={-1}
          data-testid="pe-stamp-image-input"
          aria-label={labels.choosePicture}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void pickPicture(file);
          }}
        />
        <button
          type="button"
          disabled={busy || !session}
          data-testid="pe-stamp-image-choose"
          onClick={() => fileInput.current?.click()}
          className="flex h-9 items-center justify-center gap-2 rounded-md border border-border px-3 text-sm text-foreground hover:bg-muted disabled:opacity-40 [&_svg]:h-4 [&_svg]:w-4"
        >
          <ImagePlus />
          {labels.choosePicture}
        </button>
        {current.kind === "image" && (
          <p data-testid="pe-stamp-image-ready" className="text-xs text-muted-foreground">
            {format(labels.pictureReady, { name: current.name })}
          </p>
        )}
      </Section>
      <Section title={labels.quick}>
        <div className="flex gap-1">
          <ToggleButton
            label={labels.date}
            pressed={current.kind === "date"}
            testId="pe-stamp-quick-date"
            onClick={() => choose({ kind: "date" })}
          >
            <CalendarDays />
            <span className="ms-1.5 text-xs">{labels.date}</span>
          </ToggleButton>
          <ToggleButton
            label={labels.initials}
            pressed={current.kind === "initials"}
            testId="pe-stamp-quick-initials"
            onClick={() => choose({ kind: "initials" })}
          >
            <PenLine />
            <span className="ms-1.5 text-xs">{labels.initials}</span>
          </ToggleButton>
        </div>
      </Section>
    </div>
  );
}
