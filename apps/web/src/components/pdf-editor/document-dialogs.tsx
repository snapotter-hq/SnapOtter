import { BatesDialog } from "./bates-dialog";
import { useDocumentUi } from "./document-ui-store";
import { HeaderFooterDialog } from "./header-footer-dialog";
import { MetadataDialog } from "./metadata-dialog";
import { PageLabelsDialog } from "./page-labels-dialog";
import { WatermarkDialog } from "./watermark-dialog";

/** Mounts whichever document dialog the Document menu opened. */
export function DocumentDialogs() {
  const dialog = useDocumentUi((s) => s.dialog);
  const close = useDocumentUi((s) => s.closeDialog);
  return (
    <>
      {dialog === "metadata" && <MetadataDialog onClose={close} />}
      {dialog === "pageLabels" && <PageLabelsDialog onClose={close} />}
      <HeaderFooterDialog />
      <BatesDialog />
      <WatermarkDialog />
    </>
  );
}
