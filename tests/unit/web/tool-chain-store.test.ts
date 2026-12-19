// @vitest-environment node
import { beforeEach, describe, expect, it } from "vitest";
import { useToolChainStore } from "../../../apps/web/src/stores/tool-chain-store.js";

beforeEach(() => {
  useToolChainStore.getState().reset();
});

describe("tool chain store (issue #5665)", () => {
  it("records the tools a person chained, in order", () => {
    const { recordHandoff } = useToolChainStore.getState();
    recordHandoff("resize", "compress");
    expect(useToolChainStore.getState().steps).toEqual(["resize", "compress"]);

    recordHandoff("compress", "watermark");
    expect(useToolChainStore.getState().steps).toEqual(["resize", "compress", "watermark"]);
  });

  it("does not count the rerun after Adjust settings as another step", () => {
    const { recordHandoff } = useToolChainStore.getState();
    recordHandoff("resize", "compress");
    // Adjust settings then rerun compress: no handoff is recorded for it. The
    // next handoff still starts from compress, so it appears once.
    recordHandoff("compress", "watermark");

    const steps = useToolChainStore.getState().steps;
    expect(steps.filter((toolId) => toolId === "compress")).toHaveLength(1);
    expect(steps).toEqual(["resize", "compress", "watermark"]);
  });

  it("starts a new chain when the handoff does not continue the last tool", () => {
    const { recordHandoff } = useToolChainStore.getState();
    recordHandoff("resize", "compress");
    recordHandoff("crop", "watermark");

    expect(useToolChainStore.getState().steps).toEqual(["crop", "watermark"]);
  });

  it("stays dismissed after the prompt is accepted or dismissed", () => {
    const { dismissPrompt, recordHandoff } = useToolChainStore.getState();
    recordHandoff("resize", "compress");
    dismissPrompt();

    expect(useToolChainStore.getState().promptDismissed).toBe(true);
    recordHandoff("compress", "watermark");
    expect(useToolChainStore.getState().promptDismissed).toBe(true);
    expect(useToolChainStore.getState().steps).toHaveLength(3);
  });

  it("clears the chain on reset", () => {
    const { recordHandoff, dismissPrompt, reset } = useToolChainStore.getState();
    recordHandoff("resize", "compress");
    dismissPrompt();
    reset();

    expect(useToolChainStore.getState().steps).toEqual([]);
    expect(useToolChainStore.getState().promptDismissed).toBe(false);
  });
});
