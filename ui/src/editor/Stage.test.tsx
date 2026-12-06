import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newBook } from "../book/model";
import { useBook } from "../book/store";
import { seriousFindings } from "../test/axe";
import { drawSpread } from "./drawing";
import { anchorScroll, Stage, stepZoom, ZOOM_MIN } from "./Stage";

vi.mock("./drawing", async (original) => {
  const real = await original<typeof import("./drawing")>();
  return { ...real, drawSpread: vi.fn(real.drawSpread) };
});

beforeEach(() => {
  act(() => useBook.getState().open("C:\\Books\\a.tidings", newBook("A", "premium-matte"), []));
});

const caption = () => screen.getByTestId("spread-caption");

describe("Stage", () => {
  it("shows the first spread with its caption", () => {
    render(<Stage measure={null} />);
    expect(caption()).toHaveTextContent("Page 1 of 20");
    expect(document.querySelector(".td-spread")).toHaveAttribute("data-spread-id", useBook.getState().book!.spreads[0]!.id);
  });

  it("moves to the next spread with PageDown and back with PageUp, and the caption follows", async () => {
    render(<Stage measure={null} />);
    await userEvent.keyboard("{PageDown}");
    expect(useBook.getState().view.spreadIndex).toBe(1);
    expect(caption()).toHaveTextContent("Pages 2–3 of 20");
    await userEvent.keyboard("{PageDown}");
    expect(caption()).toHaveTextContent("Pages 4–5 of 20");
    await userEvent.keyboard("{PageUp}");
    expect(caption()).toHaveTextContent("Pages 2–3 of 20");
  });

  it("names the last page alone", () => {
    act(() => useBook.getState().goToSpread(10));
    render(<Stage measure={null} />);
    expect(caption()).toHaveTextContent("Page 20 of 20");
  });

  it("moves with the previous and next buttons, which say why they can't at either end", async () => {
    render(<Stage measure={null} />);
    const previous = screen.getByRole("button", { name: "Previous pages" });
    expect(previous).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(screen.getByRole("button", { name: "Next pages" }));
    expect(caption()).toHaveTextContent("Pages 2–3 of 20");
    await userEvent.click(screen.getByRole("button", { name: "Previous pages" }));
    expect(caption()).toHaveTextContent("Page 1 of 20");
  });

  it("does not turn the page while typing in a field", async () => {
    render(
      <>
        <input aria-label="Field" />
        <Stage measure={null} />
      </>,
    );
    await userEvent.click(screen.getByRole("textbox", { name: "Field" }));
    await userEvent.keyboard("{PageDown}");
    expect(useBook.getState().view.spreadIndex).toBe(0);
  });

  it("zooms with Ctrl+plus and Ctrl+minus, and fits again with Ctrl+0", async () => {
    render(<Stage measure={null} />);
    expect(useBook.getState().view.zoom).toBe("fit");
    await userEvent.keyboard("{Control>}={/Control}");
    const bigger = useBook.getState().view.zoom as number;
    expect(typeof bigger).toBe("number");
    await userEvent.keyboard("{Control>}-{/Control}");
    expect(useBook.getState().view.zoom as number).toBeLessThan(bigger);
    await userEvent.keyboard("{Control>}0{/Control}");
    expect(useBook.getState().view.zoom).toBe("fit");
  });

  it("zooms with Ctrl and the wheel, and scrolls without Ctrl", () => {
    render(<Stage measure={null} />);
    const view = document.querySelector(".td-stage__view")!;
    fireEvent.wheel(view, { deltaY: 100 });
    expect(useBook.getState().view.zoom).toBe("fit");
    const fit = Number(screen.getByTestId("zoom-level").textContent?.replace("%", ""));
    fireEvent.wheel(view, { deltaY: -100, ctrlKey: true });
    expect(useBook.getState().view.zoom as number).toBeGreaterThan(fit / 100);
  });

  it("zooms by a step that follows the wheel's distance, so a touchpad pinch does not jump", () => {
    act(() => useBook.getState().setZoom(1));
    render(<Stage measure={null} />);
    const view = document.querySelector(".td-stage__view")!;
    fireEvent.wheel(view, { deltaY: -4, ctrlKey: true });
    const z = useBook.getState().view.zoom as number;
    expect(z).toBeGreaterThan(1);
    expect(z).toBeLessThan(1.05);
    // A big wheel turn is still one step at most.
    fireEvent.wheel(view, { deltaY: -1000, ctrlKey: true });
    expect(useBook.getState().view.zoom as number).toBeCloseTo(z * 1.25, 5);
  });

  it("keeps the spread point under the pointer still when zooming", () => {
    // At zoom 1 the point 100 pt into the trim is at client x 24 + (9 + 100) = 133 with no scroll.
    const before = { spreadBox: { left: 24, top: 24 }, zoom: 1 };
    const client = { x: 133, y: 133 };
    // After zooming to 2 with no scroll yet, the spread is laid out at the same place.
    const scroll = anchorScroll({ client, ...before }, { spreadBox: { left: 24, top: 24 }, zoom: 2 }, { left: 0, top: 0 });
    // The point is now drawn at 24 + 109 x 2 = 242: scroll 109 to bring it back under the pointer.
    expect(scroll).toEqual({ left: 109, top: 109 });
  });

  it("zooms out from a fit below the least zoom without jumping up to it", () => {
    expect(stepZoom(0.05, -1, 0.05)).toBe(0.05);
    expect(stepZoom(0.05, 1, 0.05)).toBeCloseTo(0.0625, 6);
    expect(stepZoom(0.5, -1, 0.6)).toBeCloseTo(0.4, 6);
    expect(stepZoom(0.11, -1, 0.6)).toBe(ZOOM_MIN);
  });

  it("does not draw the spread again when another part of the book changes", () => {
    render(<Stage measure={null} />);
    const calls = vi.mocked(drawSpread).mock.calls.length;
    act(() => useBook.getState().change("Rename", (d) => void (d.title = "Another")));
    act(() => useBook.getState().change("Edit page 5", (d) => void (d.spreads[5]!.locked = true)));
    expect(vi.mocked(drawSpread).mock.calls.length).toBe(calls);
  });

  it("pads the canvas from one source", () => {
    render(<Stage measure={null} />);
    expect((document.querySelector(".td-stage__canvas") as HTMLElement).style.padding).toBe("24px");
  });

  it("draws the spread at the chosen zoom", () => {
    act(() => useBook.getState().setZoom(1));
    render(<Stage measure={null} />);
    expect((document.querySelector(".td-spread") as HTMLElement).style.width).toBe("1710px");
  });

  it("has no serious accessibility findings", async () => {
    const { container } = render(<Stage measure={null} />);
    expect(await seriousFindings(container)).toEqual([]);
  });
});
