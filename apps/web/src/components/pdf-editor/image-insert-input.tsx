import { useTranslation } from "@/contexts/i18n-context";
import { IMAGE_ACCEPT, registerImagePicker, takePickedFiles } from "./image-insert";

/**
 * The editor's hidden picture input (the image tool and "Replace image" open
 * it). Pasted pictures go through paste.ts.
 */
export function ImageInsertInput() {
  const { t } = useTranslation();

  return (
    <input
      ref={registerImagePicker}
      type="file"
      accept={IMAGE_ACCEPT}
      multiple
      hidden
      tabIndex={-1}
      aria-label={t.pdfEditor.image.choose}
      data-testid="pe-image-input"
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        takePickedFiles(files);
      }}
    />
  );
}
