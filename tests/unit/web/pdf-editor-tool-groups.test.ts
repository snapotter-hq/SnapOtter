import { en } from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import { LEFT_PANEL_TABS } from "../../../apps/web/src/components/pdf-editor/left-panel-tabs.js";
import { propertySectionKey } from "../../../apps/web/src/components/pdf-editor/properties/registry.js";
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

  it("have a label for every side panel tab, and one tab per panel id", () => {
    for (const tab of LEFT_PANEL_TABS) expect(en.pdfEditor.panels[tab.labelKey]).toBeTruthy();
    expect(new Set(LEFT_PANEL_TABS.map((tab) => tab.id)).size).toBe(LEFT_PANEL_TABS.length);
  });
});

describe("propertySectionKey", () => {
  const box = { id: "a", type: "textBox" } as never;
  const image = { id: "b", type: "image" } as never;

  it("is the document with nothing selected, the object type for one, multi for several", () => {
    expect(propertySectionKey([])).toBe("document");
    expect(propertySectionKey([box])).toBe("textBox");
    expect(propertySectionKey([box, image])).toBe("multi");
  });
});
