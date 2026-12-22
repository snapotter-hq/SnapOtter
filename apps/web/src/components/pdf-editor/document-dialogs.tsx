import { useDocumentUi } from "./document-ui-store";
import { MetadataDialog } from "./metadata-dialog";
import { PageLabelsDialog } from "./page-labels-dialog";

/** Mounts whichever document dialog the Document menu opened. */
export function DocumentDialogs() {
  const dialog = useDocumentUi((s) => s.dialog);
  const close = useDocumentUi((s) => s.closeDialog);
  if (dialog === "metadata") return <MetadataDialog onClose={close} />;
  if (dialog === "pageLabels") return <PageLabelsDialog onClose={close} />;
  return null;
}
