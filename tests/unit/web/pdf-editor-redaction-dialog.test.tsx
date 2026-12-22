// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RedactionsPanel } from "../../../apps/web/src/components/pdf-editor/panels/redactions-panel.js";
import { markQuads } from "../../../apps/web/src/components/pdf-editor/redaction-actions.js";
import { RedactionSaveWarning } from "../../../apps/web/src/components/pdf-editor/redaction-save-warning.js";
import {
  confirmSaveWithRedactions,
  useRedactionUi,
} from "../../../apps/web/src/components/pdf-editor/redaction-store.js";
import { usePdfEditorStore } from "../../../apps/web/src/stores/pdf-editor-store.js";

const quad = [
  { x: 10, y: 10 },
  { x: 50, y: 10 },
  { x: 10, y: 24 },
  { x: 50, y: 24 },
];

beforeEach(() => {
  usePdfEditorStore.getState().closeSession();
  useRedactionUi.getState().reset();
  usePdfEditorStore.getState().openSession({
    session: { id: "s1", filename: "a.pdf", fileId: null },
    inspectDocument: null,
    pages: [{ id: "p1", kind: "source", source: "base", index: 0, rotate: 0, cropBox: null }],
  });
  markQuads([{ pageId: "p1", quads: [quad] }]);
});

afterEach(cleanup);

const scrub = () => usePdfEditorStore.getState().doc.export.scrubMetadata;

async function ask() {
  let answer: Promise<boolean> = Promise.resolve(false);
  act(() => {
    answer = confirmSaveWithRedactions();
  });
  return answer;
}

describe("redaction save confirmation", () => {
  it("states what the save removes and offers metadata removal, on by default", async () => {
    render(<RedactionSaveWarning />);
    const answer = ask();
    const dialog = await screen.findByTestId("confirm-dialog");
    expect(dialog).toHaveTextContent("text, images and line art under each mark");
    expect(dialog).toHaveTextContent("Marked areas: 1");
    const box = screen.getByTestId("pe-redact-confirm-scrub");
    expect(box).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save and redact" }));
    await expect(answer).resolves.toBe(true);
    expect(scrub()).toBe(true);
  });

  it("keeps metadata when the box is cleared, and remembers that choice", async () => {
    render(<RedactionSaveWarning />);
    const first = ask();
    fireEvent.click(await screen.findByTestId("pe-redact-confirm-scrub"));
    fireEvent.click(screen.getByRole("button", { name: "Save and redact" }));
    await expect(first).resolves.toBe(true);
    expect(scrub()).toBe(false);

    markQuads([{ pageId: "p1", quads: [quad] }]);
    const second = ask();
    expect(await screen.findByTestId("pe-redact-confirm-scrub")).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save and redact" }));
    await expect(second).resolves.toBe(true);
  });

  it("changes nothing when cancelled", async () => {
    render(<RedactionSaveWarning />);
    const answer = ask();
    await screen.findByTestId("confirm-dialog");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(answer).resolves.toBe(false);
    expect(scrub()).toBe(false);
  });

  it("follows the panel's choice", async () => {
    render(<RedactionsPanel onSelectPage={() => {}} />);
    fireEvent.click(screen.getByTestId("pe-redactions-scrub"));
    fireEvent.click(screen.getByTestId("pe-redactions-scrub"));
    expect(scrub()).toBe(false);
    cleanup();
    render(<RedactionSaveWarning />);
    const answer = ask();
    expect(await screen.findByTestId("pe-redact-confirm-scrub")).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await answer;
  });
});

describe("redactions panel", () => {
  it("explains exactly what is removed and that search counts are estimates", () => {
    usePdfEditorStore.getState().updateDocumentOps({
      redactSearch: [
        { query: "x", caseSensitive: false, wholeWord: false, pageIds: "all", fill: "#000000" },
      ],
    });
    render(<RedactionsPanel onSelectPage={() => {}} />);
    const explainer = screen.getByTestId("pe-redactions-explainer");
    expect(explainer).toHaveTextContent("text, images and line art under each mark");
    expect(explainer).toHaveTextContent(
      "comments, link addresses, form values, bookmarks, attachments and document properties",
    );
    expect(screen.getByTestId("pe-redact-search-estimate")).toHaveTextContent("estimates");
  });
});
