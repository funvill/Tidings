import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { newBook } from "../book/model";
import { useBook } from "../book/store";
import { seriousFindings } from "../test/axe";
import { Stage } from "./Stage";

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
