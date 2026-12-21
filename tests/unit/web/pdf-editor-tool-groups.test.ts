import { en } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { LEFT_PANEL_TABS } from "../../../apps/web/src/components/pdf-editor/left-panel.js";
import { TOOL_GROUPS } from "../../../apps/web/src/components/pdf-editor/tool-groups.js";
import { PDF_EDITOR_TOOLS } from "../../../apps/web/src/stores/pdf-editor-store.js";

describe("PDF editor tool groups", () => {
  it("offer every tool exactly once, so the rail and the mobile sheet stay in parity", () => {
    const listed = TOOL_GROUPS.flatMap((group) => group.tools.map((tool) => tool.id));
    expect([...listed].sort()).toEqual([...PDF_EDITOR_TOOLS].sort());
  });

  it("have an English label for every tool and group", () => {
    for (const group of TOOL_GROUPS) {
      expect(en.pdfEditor.tools.groups[group.id]).toBeTruthy();
      for (const tool of group.tools) expect(en.pdfEditor.tools[tool.id]).toBeTruthy();
    }
  });

  it("have a label for every side panel tab", () => {
    for (const tab of LEFT_PANEL_TABS) expect(en.pdfEditor.panels[tab.id]).toBeTruthy();
  });
});
