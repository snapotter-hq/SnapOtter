// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ToolSubmitButton } from "@/components/common/tool-submit-button";

afterEach(cleanup);

describe("ToolSubmitButton", () => {
  it("renders an enabled button with the shared test id and no reason", () => {
    render(
      <ToolSubmitButton disabled={false} disabledReason="Enter a target size" testId="demo-submit">
        Process
      </ToolSubmitButton>,
    );

    const button = screen.getByTestId("demo-submit");
    expect(button).toBeEnabled();
    expect(button.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByTestId("demo-submit-reason")).toBeNull();
  });

  it("shows the reason and links it with aria-describedby when disabled", () => {
    render(
      <ToolSubmitButton disabled disabledReason="Enter a target size" testId="demo-submit">
        Process
      </ToolSubmitButton>,
    );

    const button = screen.getByTestId("demo-submit");
    expect(button).toBeDisabled();

    const reason = screen.getByTestId("demo-submit-reason");
    expect(reason.textContent).toBe("Enter a target size");
    expect(button.getAttribute("aria-describedby")).toBe(reason.id);
    expect(document.getElementById(reason.id)).toBe(reason);
  });

  it("stays silent when disabled without a reason", () => {
    render(
      <ToolSubmitButton disabled testId="demo-submit">
        Process
      </ToolSubmitButton>,
    );

    const button = screen.getByTestId("demo-submit");
    expect(button).toBeDisabled();
    expect(button.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByTestId("demo-submit-reason")).toBeNull();
  });

  it("hides the reason while processing and marks the button busy", () => {
    render(
      <ToolSubmitButton
        disabled
        processing
        disabledReason="Enter a target size"
        testId="demo-submit"
      >
        Processing
      </ToolSubmitButton>,
    );

    const button = screen.getByTestId("demo-submit");
    expect(button).toBeDisabled();
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.getAttribute("aria-describedby")).toBeNull();
    expect(screen.queryByTestId("demo-submit-reason")).toBeNull();
  });

  it("disables while processing even when the caller passes disabled={false}", () => {
    render(
      <ToolSubmitButton disabled={false} processing testId="demo-submit">
        Processing
      </ToolSubmitButton>,
    );

    expect(screen.getByTestId("demo-submit")).toBeDisabled();
  });

  it("uses text-start so helper text follows the page direction", () => {
    render(
      <ToolSubmitButton disabled disabledReason="Enter a page range" testId="demo-submit">
        Process
      </ToolSubmitButton>,
    );

    expect(screen.getByTestId("demo-submit-reason").className).toContain("text-start");
  });
});
