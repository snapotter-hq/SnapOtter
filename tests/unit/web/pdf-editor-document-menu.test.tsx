// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DOCUMENT_MENU_ITEMS, DocumentMenu } from "@/components/pdf-editor/document-menu";
import { usePageMarksStore } from "@/components/pdf-editor/page-marks-store";

const toggle = () => screen.getByTestId("pe-document-menu-toggle");
const items = () => screen.getAllByRole("menuitem");

describe("Document menu", () => {
  afterEach(() => {
    cleanup();
    usePageMarksStore.getState().closeDialog();
  });

  it("holds the page marks next to the other document actions", () => {
    const ids = DOCUMENT_MENU_ITEMS.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining(["headerFooter", "bates", "watermark"]));
    const icon = (id: string) => DOCUMENT_MENU_ITEMS.find((item) => item.id === id)?.icon;
    expect(icon("pageLabels")).not.toBe(icon("bates"));
  });

  it("opens with focus on the first item and walks with arrows, Home and End", () => {
    render(<DocumentMenu />);
    fireEvent.click(toggle());
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    const all = items();
    expect(all[0]).toHaveFocus();
    fireEvent.keyDown(all[0], { key: "ArrowDown" });
    expect(all[1]).toHaveFocus();
    fireEvent.keyDown(all[1], { key: "ArrowUp" });
    fireEvent.keyDown(all[0], { key: "ArrowUp" });
    expect(all[all.length - 1]).toHaveFocus();
    fireEvent.keyDown(all[all.length - 1], { key: "Home" });
    expect(all[0]).toHaveFocus();
    fireEvent.keyDown(all[0], { key: "End" });
    expect(all[all.length - 1]).toHaveFocus();
  });

  it("closes on Escape and hands focus back to the toggle", () => {
    render(<DocumentMenu />);
    fireEvent.click(toggle());
    fireEvent.keyDown(items()[2], { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(toggle()).toHaveFocus();
  });

  it("ArrowDown on the toggle opens the menu", () => {
    render(<DocumentMenu />);
    fireEvent.keyDown(toggle(), { key: "ArrowDown" });
    expect(items()[0]).toHaveFocus();
  });

  it("opens the watermark dialog from its item", () => {
    render(<DocumentMenu />);
    fireEvent.click(toggle());
    fireEvent.click(screen.getByTestId("pe-document-menu-watermark"));
    expect(usePageMarksStore.getState().open).toBe("watermark");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(toggle()).toHaveFocus();
  });
});
