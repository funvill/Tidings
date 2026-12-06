import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Measure } from "../book/textLayout";
import { loadBookFonts } from "./fonts";

const measure: Measure = (text) => text.length * 7;

vi.mock("./fonts", () => ({ loadBookFonts: vi.fn(() => Promise.resolve()) }));
vi.mock("./measure", () => ({ canvasMeasure: vi.fn(() => measure) }));

afterEach(async () => {
  (await import("./bookFonts")).resetBookFonts();
  vi.mocked(loadBookFonts).mockImplementation(() => Promise.resolve());
  vi.useRealTimers();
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

  function canLoad() {
    vi.stubGlobal("FontFace", class {});
    Object.defineProperty(document, "fonts", { value: { add: () => {} }, configurable: true });
  }

  it("says lastingly that the fonts failed, and loads them again on Try again", async () => {
    canLoad();
    vi.mocked(loadBookFonts).mockImplementationOnce(() => Promise.reject(new Error("gone")));
    const { useBookFonts } = await import("./bookFonts");
    function Probe() {
      const { measure, failed, retry } = useBookFonts();
      return (
        <span>
          {failed ? "failed" : measure === null ? "waiting" : "ready"}
          <button onClick={retry}>again</button>
        </span>
      );
    }
    render(<Probe />);
    expect(await screen.findByText("failed")).toBeInTheDocument();
    await act(async () => screen.getByRole("button", { name: "again" }).click());
    expect(await screen.findByText("ready")).toBeInTheDocument();
  });

  it("gives up on fonts that never load, rather than hiding text for good", async () => {
    canLoad();
    vi.useFakeTimers();
    vi.mocked(loadBookFonts).mockImplementationOnce(() => new Promise(() => {}));
    const { useBookFonts, FONT_TIMEOUT_MS } = await import("./bookFonts");
    function Probe() {
      const { failed } = useBookFonts();
      return <span>{failed ? "failed" : "waiting"}</span>;
    }
    render(<Probe />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FONT_TIMEOUT_MS + 10);
    });
    expect(screen.getByText("failed")).toBeInTheDocument();
  });
});
