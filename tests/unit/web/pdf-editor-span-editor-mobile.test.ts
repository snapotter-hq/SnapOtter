import { describe, expect, it } from "vitest";
import {
  inputZoomFactor,
  keyboardRevealDelta,
  MIN_INPUT_FONT_PX,
} from "@/lib/pdf-editor/visual-viewport";

describe("inputZoomFactor", () => {
  it("leaves text at 16px or more alone", () => {
    expect(inputZoomFactor(16)).toBe(1);
    expect(inputZoomFactor(30)).toBe(1);
  });

  it("enlarges smaller text to 16px, to be scaled back down with a transform", () => {
    expect(inputZoomFactor(8)).toBe(2);
    expect(8 * inputZoomFactor(8)).toBe(MIN_INPUT_FONT_PX);
  });
});

describe("keyboardRevealDelta", () => {
  // A 800px tall phone whose keyboard leaves the top 450px visible.
  const visible = { offsetTop: 0, height: 450 };

  it("scrolls down by how far the editor sits under the keyboard, plus a margin", () => {
    expect(keyboardRevealDelta({ top: 600, bottom: 620 }, visible, 16)).toBe(620 - 450 + 16);
  });

  it("scrolls up when the editor is above the visible area", () => {
    expect(keyboardRevealDelta({ top: -40, bottom: -20 }, visible, 16)).toBe(-40 - 16);
  });

  it("does nothing when the editor is already in view", () => {
    expect(keyboardRevealDelta({ top: 200, bottom: 220 }, visible, 16)).toBe(0);
  });

  it("follows a visual viewport panned down the page", () => {
    expect(
      keyboardRevealDelta({ top: 300, bottom: 320 }, { offsetTop: 200, height: 450 }, 16),
    ).toBe(0);
    expect(
      keyboardRevealDelta({ top: 100, bottom: 120 }, { offsetTop: 200, height: 450 }, 16),
    ).toBe(100 - 216);
  });
});
