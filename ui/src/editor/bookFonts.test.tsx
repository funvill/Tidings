import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Measure } from "../book/textLayout";

const measure: Measure = (text) => text.length * 7;

vi.mock("./fonts", () => ({ loadBookFonts: vi.fn(() => Promise.resolve()) }));
vi.mock("./measure", () => ({ canvasMeasure: vi.fn(() => measure) }));

afterEach(() => {
  vi.unstubAllGlobals();
  delete (document as { fonts?: unknown }).fonts;
});

describe("useBookMeasure", () => {
  it("hands over the measure itself once the fonts are loaded, never calling it as a state function", async () => {
    vi.stubGlobal("FontFace", class {});
    Object.defineProperty(document, "fonts", { value: { add: () => {} }, configurable: true });
    const { useBookMeasure } = await import("./bookFonts");
    function Probe() {
      const m = useBookMeasure();
      return <span>{m === null ? "waiting" : `width ${m("abc", { family: "Inter", bold: false, size: 10 })}`}</span>;
    }
    render(<Probe />);
    expect(await screen.findByText("width 21")).toBeInTheDocument();
    // A second stage after loading starts with the measure at once.
    render(<Probe />);
    expect(screen.getAllByText("width 21")).toHaveLength(2);
  });

  it("uses the measure it is given", async () => {
    const { useBookMeasure } = await import("./bookFonts");
    function Probe() {
      const m = useBookMeasure(measure);
      return <span>{m === measure ? "given" : "other"}</span>;
    }
    render(<Probe />);
    expect(screen.getByText("given")).toBeInTheDocument();
  });
});
