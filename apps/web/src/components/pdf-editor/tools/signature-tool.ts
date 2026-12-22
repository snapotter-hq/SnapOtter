import { registerSignatureFieldHandler } from "@/lib/pdf-editor/signature-fields";
import { handleSignGesture, signField } from "../sign-actions";
import { boxTool } from "./box-tool";
import { registerToolHandler } from "./tool-handlers";

// A click places the chosen signature (inside a signature field when it lands
// on one); a dragged box sizes it. While the certificate dialog waits for a
// new field, the same gesture draws that field instead.
registerToolHandler(
  "signature",
  boxTool("copy", ({ geometry, start, end, sized }) => {
    handleSignGesture({ pageId: geometry.pageId, start, end, sized });
  }),
);

// An empty signature field clicked with the select tool asks for a signature to put in it.
registerSignatureFieldHandler(signField);
