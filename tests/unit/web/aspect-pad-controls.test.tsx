// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/contexts/i18n-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/contexts/i18n-context")>();
  const { en: english } = await import("@snapotter/shared");
  return {
    ...actual,
    useTranslation: () => ({
      t: english,
      locale: "en",
      dir: "ltr",
      setLocale: () => {},
      supportedLocales: [],
    }),
  };
});

import { AspectPadControls } from "@/components/tools/aspect-pad-settings";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AspectPadControls", () => {
  it("emits the 9:16 pad defaults on mount", () => {
    const onChange = vi.fn();
    render(<AspectPadControls onChange={onChange} />);
    expect(onChange).toHaveBeenCalledWith({
      target: "9:16",
      fill: "pad",
      color: "#000000",
    });
  });

  it("offers the four social aspect presets", () => {
    render(<AspectPadControls />);
    const options = [...screen.getByLabelText(/target ratio/i).querySelectorAll("option")].map(
      (option) => option.getAttribute("value"),
    );
    expect(options).toEqual(expect.arrayContaining(["9:16", "4:5", "1:1", "16:9"]));
  });

  it("emits the chosen preset", async () => {
    const onChange = vi.fn();
    render(<AspectPadControls onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText(/target ratio/i), "4:5");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ target: "4:5" }));
  });

  it("switches to a blurred background and sends the blur strength", async () => {
    const onChange = vi.fn();
    render(<AspectPadControls onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText(/^fill$/i), "blur");
    const last = onChange.mock.lastCall?.[0];
    expect(last).toMatchObject({ fill: "blur", blur: 20 });
    expect(last).not.toHaveProperty("color");
  });

  it("crops to fill without colour or blur settings", async () => {
    const onChange = vi.fn();
    render(<AspectPadControls onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText(/^fill$/i), "crop");
    const last = onChange.mock.lastCall?.[0];
    expect(last).toMatchObject({ fill: "crop" });
    expect(last).not.toHaveProperty("color");
    expect(last).not.toHaveProperty("blur");
  });

  it("sends a custom ratio when custom is selected", async () => {
    const onChange = vi.fn();
    render(<AspectPadControls onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText(/target ratio/i), "custom");
    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      target: "custom",
      ratioW: 1,
      ratioH: 1,
    });
  });

  it("initializes from incoming pipeline settings", () => {
    const onChange = vi.fn();
    render(
      <AspectPadControls
        settings={{ target: "4:5", fill: "blur", blur: 30 }}
        onChange={onChange}
      />,
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ target: "4:5", fill: "blur", blur: 30 }),
    );
  });
});
