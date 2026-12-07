import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "../api";
import { seriousFindings } from "../test/axe";
import { usePanelLayout } from "./panelLayout";
import { Sections } from "./Sections";

const parts = {
  cover: <p>Cover controls</p>,
  designs: <p>Design controls</p>,
  spine: <p>Spine controls</p>,
  layouts: <p>Layout controls</p>,
};

function renderSections() {
  return render(<Sections kind="cover" parts={parts} />);
}

/** The sections' names, top to bottom. */
const order = () => screen.getAllByRole("group").map((g) => g.getAttribute("data-section"));
const toggle = (name: string) => screen.getByRole("button", { name });
const head = (id: string) => document.querySelector(`[data-section="${id}"] .td-section__head`) as HTMLElement;

/** Gives each section a place on screen, 100 px tall, one under the other, in the order shown. */
function laidOut() {
  for (const g of screen.getAllByRole("group")) {
    vi.spyOn(g, "getBoundingClientRect").mockImplementation(() => {
      const i = order().indexOf(g.getAttribute("data-section"));
      return { top: i * 100, bottom: i * 100 + 100, height: 100, left: 0, right: 200, width: 200, x: 0, y: i * 100, toJSON: () => ({}) };
    });
  }
}

describe("a panel's sections", () => {
  it("shows each under a heading button that folds and unfolds it, with a click or the keyboard", async () => {
    renderSections();
    expect(order()).toEqual(["cover", "designs", "spine", "layouts"]);
    const spine = toggle("Spine width");
    expect(spine).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("group", { name: "Spine width" })).toHaveTextContent("Spine controls");
    await userEvent.click(spine);
    expect(spine).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Spine controls")).toBeNull();
    expect(usePanelLayout.getState().layouts.cover?.folded).toEqual(["spine"]);
    spine.focus();
    await userEvent.keyboard("{Enter}");
    expect(screen.getByText("Spine controls")).toBeInTheDocument();
    // With the pointer captured by the heading, the window sends the click to it.
    fireEvent.click(head("spine"));
    expect(spine).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(screen.getByRole("button", { name: "Section menu for Spine width" }));
    expect(spine).toHaveAttribute("aria-expanded", "false");
  });

  it("moves a section up and down from its menu, and says why the top one can't go up", async () => {
    renderSections();
    await userEvent.click(screen.getByRole("button", { name: "Section menu for Starting designs" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(order()).toEqual(["cover", "spine", "designs", "layouts"]);
    await userEvent.click(screen.getByRole("button", { name: "Section menu for Cover" }));
    expect(screen.getByRole("menuitem", { name: "Move up" })).toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{ArrowDown}{Enter}");
    expect(order()).toEqual(["spine", "cover", "designs", "layouts"]);
    expect(JSON.parse(vi.mocked(api.settings.setPanels).mock.lastCall![0])).toEqual({
      cover: { order: ["spine", "cover", "designs", "layouts"], folded: [], hidden: [] },
    });
  });

  it("opens the same menu with a right-click on the heading, or Shift+F10", async () => {
    renderSections();
    fireEvent.contextMenu(head("spine"), { clientX: 20, clientY: 30 });
    expect(screen.getByRole("menu", { name: "Section menu for Spine width" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    toggle("Cover").focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.getByRole("menu", { name: "Section menu for Cover" })).toBeInTheDocument();
  });

  it("hides a section, counts it at the foot, and shows it again from there", async () => {
    renderSections();
    await userEvent.click(screen.getByRole("button", { name: "Section menu for Spine width" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Hide section" }));
    expect(order()).toEqual(["cover", "designs", "layouts"]);
    expect(screen.getByText("1 hidden")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show…" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Spine width" }));
    expect(order()).toEqual(["cover", "designs", "spine", "layouts"]);
    expect(screen.queryByText("1 hidden")).toBeNull();
  });

  it("moves a section dragged by its heading, and the drag does not fold it", () => {
    renderSections();
    laidOut();
    const from = head("cover");
    fireEvent.pointerDown(from, { button: 0, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(from, { clientY: 200, pointerId: 1 });
    fireEvent.pointerMove(from, { clientY: 280, pointerId: 1 });
    expect(document.querySelector('[data-section="layouts"]')).toHaveClass("td-section--before");
    fireEvent.pointerUp(from, { clientY: 280, pointerId: 1 });
    fireEvent.click(from, { detail: 1 });
    expect(order()).toEqual(["designs", "spine", "cover", "layouts"]);
    expect(toggle("Cover")).toHaveAttribute("aria-expanded", "true");
  });

  it("folds with the keyboard after a drag whose click never came", async () => {
    renderSections();
    laidOut();
    const from = head("cover");
    fireEvent.pointerDown(from, { button: 0, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(from, { clientY: 280, pointerId: 1 });
    fireEvent.pointerUp(from, { clientY: 280, pointerId: 1 });
    toggle("Spine width").focus();
    await userEvent.keyboard("{Enter}");
    expect(toggle("Spine width")).toHaveAttribute("aria-expanded", "false");
  });

  it("puts a dragged section back with Escape", () => {
    renderSections();
    laidOut();
    const from = head("cover");
    const outside = vi.fn();
    window.addEventListener("keydown", outside);
    fireEvent.pointerDown(from, { button: 0, clientY: 50, pointerId: 1 });
    fireEvent.pointerMove(from, { clientY: 280, pointerId: 1 });
    fireEvent.keyDown(from, { key: "Escape" });
    window.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
    expect(document.querySelector(".td-section--before")).toBeNull();
    fireEvent.pointerUp(from, { clientY: 280, pointerId: 1 });
    // The release still makes a click; it is not a fold.
    fireEvent.click(from, { detail: 1 });
    expect(order()).toEqual(["cover", "designs", "spine", "layouts"]);
    expect(toggle("Cover")).toHaveAttribute("aria-expanded", "true");
  });

  it("treats a press without a move as a click, and a cancelled drag as nothing", () => {
    renderSections();
    laidOut();
    const from = head("designs");
    fireEvent.pointerDown(from, { button: 0, clientY: 150, pointerId: 1 });
    fireEvent.pointerMove(from, { clientY: 152, pointerId: 1 });
    fireEvent.pointerUp(from, { clientY: 152, pointerId: 1 });
    expect(order()).toEqual(["cover", "designs", "spine", "layouts"]);
    fireEvent.pointerDown(from, { button: 0, clientY: 150, pointerId: 2 });
    fireEvent.pointerMove(from, { clientY: 390, pointerId: 2 });
    fireEvent.pointerCancel(from, { pointerId: 2 });
    fireEvent.pointerUp(from, { clientY: 390, pointerId: 2 });
    expect(order()).toEqual(["cover", "designs", "spine", "layouts"]);
  });

  it("keeps the layout for the panel kind, for the next time it shows", async () => {
    const { unmount } = renderSections();
    await userEvent.click(toggle("Starting designs"));
    unmount();
    renderSections();
    expect(toggle("Starting designs")).toHaveAttribute("aria-expanded", "false");
    act(() => usePanelLayout.setState({ layouts: {} }));
    expect(toggle("Starting designs")).toHaveAttribute("aria-expanded", "true");
  });

  it("has no serious accessibility findings, folded or not", async () => {
    const { container } = renderSections();
    await userEvent.click(toggle("Cover"));
    expect(await seriousFindings(container)).toEqual([]);
  });
});
