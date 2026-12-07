import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { previewUrl, thumbUrl } from "../api";
import { newBook, type Book, type Frame } from "../book/model";
import type { Measure } from "../book/textLayout";
import { photoRecord } from "../test/book";
import { seriousFindings } from "../test/axe";
import { SpreadView } from "./SpreadView";

/** Five points a character. */
const five: Measure = (text) => Array.from(text).length * 5;

const a = photoRecord("C:\\Photos\\a.jpg", { id: "a", modified: 7 });
const b = photoRecord("C:\\Photos\\b.jpg", { id: "b", modified: 8 });

function frame(id: string, rect: Frame["rect"], photoId: string | null, over: Partial<Frame> = {}): Frame {
  return { id, rect, photoId, crop: null, caption: "", border: null, ...over };
}

function bookWith(index: number, frames: Frame[]): Book {
  const book = newBook("Test", "premium-matte");
  book.spreads[index]!.frames = frames;
  return book;
}

function show(book: Book, index: number, over: { guides?: boolean; missing?: string[]; zoom?: number } = {}) {
  return render(
    <SpreadView
      book={book}
      index={index}
      zoom={over.zoom ?? 1}
      guides={over.guides ?? true}
      photos={[a, b]}
      missing={over.missing ?? []}
      measure={five}
    />,
  );
}

const box = (el: Element) => {
  const s = (el as HTMLElement).style;
  return { left: s.left, top: s.top, width: s.width, height: s.height };
};

describe("SpreadView", () => {
  it("draws two framed photos inside their borders, placed by the crop, at zoom 1", () => {
    const book = bookWith(2, [
      frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a"),
      frame("f2", { x: 900, y: 100, w: 300, h: 200 }, "b"),
    ]);
    const { container } = show(book, 2);
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(2);
    const [one, two] = [...images] as [HTMLImageElement, HTMLImageElement];
    expect(one.getAttribute("src")).toBe(previewUrl("a", 7));
    expect(two.getAttribute("src")).toBe(previewUrl("b", 8));
    // The photo sits 1 pt inside the frame, inside the white border.
    expect(box(one.parentElement!)).toEqual({ left: "101px", top: "101px", width: "198px", height: "198px" });
    expect(box(two.parentElement!)).toEqual({ left: "901px", top: "101px", width: "298px", height: "198px" });
    // A 3:2 photo covering a square: drawn 300 pt wide, its middle in the frame.
    expect(box(one)).toEqual({ left: "-51px", top: "-1px", width: "300px", height: "200px" });
    // The frames carry their ids, at their own rect.
    expect(box(container.querySelector("[data-frame-id='f1']")!)).toEqual({
      left: "100px",
      top: "100px",
      width: "200px",
      height: "200px",
    });
  });

  it("scales everything by the zoom", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    const { container } = show(book, 2, { zoom: 0.5 });
    expect(box(container.querySelector("[data-frame-id='f1']")!)).toEqual({
      left: "50px",
      top: "50px",
      width: "100px",
      height: "100px",
    });
  });

  it("shows an empty frame with an icon and the word Empty", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, null)]);
    const { container } = show(book, 2);
    const f = container.querySelector("[data-frame-id='f1']")!;
    expect(f).toHaveAttribute("data-state", "empty");
    expect(within(f as HTMLElement).getByText("Empty")).toBeInTheDocument();
    expect(f.querySelector(".td-icon")).not.toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("shows a missing photo as Missing with its file name", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    const { container } = show(book, 2, { missing: ["a"] });
    const f = container.querySelector("[data-frame-id='f1']") as HTMLElement;
    expect(f).toHaveAttribute("data-state", "missing");
    expect(within(f).getByText("Missing")).toBeInTheDocument();
    expect(within(f).getByText("a.jpg")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("marks a photo printed at 90 DPI as Low resolution with its DPI", () => {
    // 600 px across 480 pt (6.67 inches) is 90 DPI.
    const book = bookWith(2, [
      frame("f1", { x: 100, y: 100, w: 480, h: 320 }, "a"),
      frame("f2", { x: 900, y: 100, w: 100, h: 100 }, "b"),
    ]);
    const { container } = show(book, 2);
    const low = container.querySelector("[data-frame-id='f1']") as HTMLElement;
    expect(within(low).getByText("Low resolution")).toBeInTheDocument();
    expect(within(low).getByText("90 DPI")).toBeInTheDocument();
    const fine = container.querySelector("[data-frame-id='f2']") as HTMLElement;
    expect(within(fine).queryByText("Low resolution")).toBeNull();
  });

  it("shows the inside cover beside the first page and the last", () => {
    const book = newBook("Test", "premium-matte");
    const first = show(book, 0);
    const inside = screen.getByText("Inside cover (not printed)");
    expect(inside.closest("[data-side]")).toHaveAttribute("data-side", "left");
    expect(first.container.querySelectorAll(".td-page")).toHaveLength(1);
    first.unmount();
    show(book, 10);
    expect(screen.getByText("Inside cover (not printed)").closest("[data-side]")).toHaveAttribute("data-side", "right");
  });

  it("has no inside cover on a middle spread", () => {
    show(newBook("Test", "premium-matte"), 3);
    expect(screen.queryByText("Inside cover (not printed)")).toBeNull();
  });

  it("draws the guides, and none when they are off", () => {
    const book = newBook("Test", "premium-matte");
    const on = show(book, 3);
    expect(on.container.querySelector(".td-guides")).not.toBeNull();
    on.unmount();
    const off = show(book, 3, { guides: false });
    expect(off.container.querySelector(".td-guides")).toBeNull();
  });

  it("draws captions and text boxes line by line in the book fonts", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a", { caption: "Kyoto" })]);
    book.spreads[2]!.texts = [
      {
        id: "t1",
        rect: { x: 900, y: 50, w: 300, h: 100 },
        text: "Hello there",
        style: { family: "Caveat", bold: true, size: 20, color: { kind: "black" }, align: "centre" },
        role: "free",
      },
    ];
    const { container } = show(book, 2);
    const caption = screen.getByText("Kyoto");
    expect(caption.tagName.toLowerCase()).toBe("text");
    // Quoted: "Source Serif 4" ends in a number, which is no valid bare family name.
    expect(caption).toHaveAttribute("font-family", '"Tidings Inter"');
    const text = container.querySelector("[data-text-id='t1']") as HTMLElement;
    const line = within(text).getByText("Hello there");
    expect(line).toHaveAttribute("font-family", '"Tidings Caveat"');
    expect(line).toHaveAttribute("font-weight", "700");
    expect(line).toHaveAttribute("text-anchor", "middle");
    expect(line).toHaveAttribute("x", "1050");
    // The lines fill the text box itself, not its rect again inside it.
    expect(box(text.querySelector("svg")!)).toEqual({ left: "0px", top: "0px", width: "300px", height: "100px" });
  });

  it("draws no text before the fonts are ready, but keeps the text box", () => {
    const book = newBook("Test", "premium-matte");
    book.spreads[2]!.texts = [
      {
        id: "t1",
        rect: { x: 900, y: 50, w: 300, h: 100 },
        text: "Hello",
        style: book.settings.textStyle,
        role: "free",
      },
    ];
    const { container } = render(
      <SpreadView book={book} index={2} zoom={1} guides photos={[]} missing={[]} measure={null} />,
    );
    expect(container.querySelector("[data-text-id='t1']")).not.toBeNull();
    expect(screen.queryByText("Hello")).toBeNull();
  });

  it("shows Locked on a locked spread", () => {
    const book = newBook("Test", "premium-matte");
    book.spreads[3]!.locked = true;
    show(book, 3);
    expect(screen.getByText("Locked")).toBeInTheDocument();
  });

  it("leaves the caption strip of an empty or missing frame uncovered, as print does", () => {
    const book = bookWith(2, [
      frame("f1", { x: 100, y: 100, w: 200, h: 200 }, null, { caption: "Kyoto" }),
      frame("f2", { x: 400, y: 100, w: 200, h: 200 }, "a", { caption: "Nara" }),
    ]);
    const { container } = show(book, 2, { missing: ["a"] });
    // A 9 pt caption takes 9 x 1.6 = 14.4 pt off the bottom; the filled box stops above it.
    for (const id of ["f1", "f2"]) {
      const fill = container.querySelector(`[data-frame-id='${id}'] .td-frame__fill`) as HTMLElement;
      expect(box(fill)).toEqual({ left: "0px", top: "0px", width: "200px", height: "185.6px" });
    }
    expect(screen.getByText("Kyoto")).toBeInTheDocument();
    expect(screen.getByText("Nara")).toBeInTheDocument();
  });

  it("never reads 150 DPI on the Low resolution badge: the DPI is rounded down", () => {
    // 99% of 416 px (the border insets the crop) over the 198 pt photo is 149.76 DPI.
    const sq = photoRecord("C:\\Photos\\sq.jpg", { id: "sq", width: 416, height: 416 });
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "sq")]);
    const { container } = render(
      <SpreadView book={book} index={2} zoom={1} guides photos={[sq]} missing={[]} measure={five} />,
    );
    const f = container.querySelector("[data-frame-id='f1']") as HTMLElement;
    expect(within(f).getByText("149 DPI")).toBeInTheDocument();
  });

  it("keeps the Low resolution badge inside a small frame: the icon stays, with its name", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 480, h: 320 }, "a")]);
    const { container } = show(book, 2, { zoom: 0.15 });
    const f = container.querySelector("[data-frame-id='f1']") as HTMLElement;
    expect(within(f).queryByText("Low resolution")).toBeNull();
    const badge = f.querySelector(".td-frame__badge") as HTMLElement;
    expect(badge.querySelector(".td-icon")).not.toBeNull();
    expect(badge).toHaveAttribute("title", "Low resolution, 90 DPI");
  });

  it("shows the small thumbnail behind the preview while the preview loads", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    const { container } = show(book, 2);
    const img = container.querySelector("img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(previewUrl("a", 7));
    expect(img.style.backgroundImage).toContain(thumbUrl("a", 7));
    expect(img.style.backgroundSize).toBe("100% 100%");
    // The stage's photos are always wanted, so they load at once.
    expect(img).not.toHaveAttribute("loading", "lazy");
  });

  it("shows a new photo's thumbnail at once when the frame's photo changes", () => {
    const props = { index: 2, zoom: 1, guides: true, photos: [a, b], missing: [], measure: five };
    const one = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    const { container, rerender } = render(<SpreadView book={one} {...props} />);
    const before = container.querySelector("img");
    const two = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "b")]);
    rerender(<SpreadView book={two} {...props} />);
    const after = container.querySelector("img") as HTMLImageElement;
    // A new picture, not the old one kept on screen until the preview loads.
    expect(after).not.toBe(before);
    expect(after.style.backgroundImage).toContain(thumbUrl("b", 8));
  });

  it("says when a preview can't be shown, with an icon and words", () => {
    const book = bookWith(2, [frame("f1", { x: 100, y: 100, w: 200, h: 200 }, "a")]);
    const { container } = show(book, 2);
    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("Can't show this photo")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps frames clipped away over the inside cover out of the accessibility tree", () => {
    const book = bookWith(0, [
      frame("hidden", { x: 100, y: 100, w: 200, h: 200 }, "a"),
      frame("shown", { x: 900, y: 100, w: 200, h: 200 }, "b"),
    ]);
    show(book, 0);
    expect(screen.queryByRole("img", { name: /a\.jpg/ })).toBeNull();
    expect(screen.getByRole("img", { name: /b\.jpg/ })).toBeInTheDocument();
  });

  it("has no serious accessibility findings", async () => {
    const book = bookWith(0, [
      frame("f1", { x: 900, y: 100, w: 200, h: 200 }, "a", { caption: "Kyoto" }),
      frame("f2", { x: 1200, y: 100, w: 200, h: 200 }, null),
    ]);
    book.spreads[0]!.locked = true;
    const { container } = show(book, 0, { missing: [] });
    expect(await seriousFindings(container)).toEqual([]);
  });
});
