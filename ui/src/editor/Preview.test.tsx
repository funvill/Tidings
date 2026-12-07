import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { bookSpine, coverGeometry } from "../book/cover";
import { useBook } from "../book/store";
import { seriousFindings } from "../test/axe";
import { makeBook, openInApp, photoPaths, placed } from "../test/book";
import { TRIM } from "./space";

const slider = () => screen.getByRole("slider", { name: "Place in the book" });
const place = () => slider().getAttribute("aria-valuetext");
const sheet = () => document.querySelector<HTMLElement>(".td-preview__clip")!;
const size = (el: HTMLElement) => ({ w: parseFloat(el.style.width), h: parseFloat(el.style.height), x: parseFloat(el.style.left) });

async function openPreview() {
  await userEvent.click(screen.getByRole("button", { name: "Preview" }));
  return screen.findByRole("dialog", { name: "Preview" });
}

describe("Preview", () => {
  it("opens on the front cover alone, and the arrows, Home and End move through the book", async () => {
    await makeBook();
    await openInApp();
    await openPreview();
    expect(place()).toBe("Front cover");
    expect(screen.getByText("Front cover", { selector: "output" })).toBeInTheDocument();
    // Only the front panel: its own width and height, not the whole cover.
    const g = coverGeometry(bookSpine(useBook.getState().book!).pt);
    const front = size(sheet());
    expect(front.w / front.h).toBeCloseTo(g.front.w / g.front.h, 3);

    await userEvent.keyboard("{ArrowRight}");
    expect(place()).toBe("Page 1 of 20");
    // Page 1 alone, on the right, as a real book opens.
    const one = size(sheet());
    expect(one.w / one.h).toBeCloseTo(1, 3);
    expect(one.x).toBeCloseTo(one.w, 3);
    await userEvent.keyboard("{ArrowRight}");
    expect(place()).toBe("Pages 2–3 of 20");
    expect(screen.getByText("Pages 2–3 of 20", { selector: "output" })).toBeInTheDocument();
    await userEvent.keyboard("{ArrowLeft}");
    expect(place()).toBe("Page 1 of 20");
    await userEvent.keyboard("{End}");
    expect(place()).toBe("Back cover");
    const back = size(sheet());
    expect(back.w / back.h).toBeCloseTo(g.back.w / g.back.h, 3);
    await userEvent.keyboard("{ArrowRight}");
    expect(place()).toBe("Back cover");
    await userEvent.keyboard("{Home}");
    expect(place()).toBe("Front cover");
    await userEvent.keyboard("{ArrowLeft}");
    expect(place()).toBe("Front cover");
  });

  it("shows the last page alone on the left before the back cover", async () => {
    await makeBook();
    await openInApp();
    await openPreview();
    await userEvent.keyboard("{End}{ArrowLeft}");
    expect(place()).toBe("Page 20 of 20");
    const last = size(sheet());
    expect(last.x).toBe(0);
    expect(last.w / last.h).toBeCloseTo(1, 3);
  });

  it("moves one place a key with the slider focused, and the slider itself moves through the book", async () => {
    await makeBook();
    await openInApp();
    await openPreview();
    slider().focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(place()).toBe("Page 1 of 20");
    fireEvent.change(slider(), { target: { value: "6" } });
    expect(place()).toBe("Pages 10–11 of 20");
    expect(slider()).toHaveAttribute("max", "12");
  });

  it("moves back and forward with a click on the left or right half", async () => {
    await makeBook();
    await openInApp();
    const dialog = await openPreview();
    const forward = dialog.querySelector<HTMLElement>("[data-zone='forward']")!;
    const back = dialog.querySelector<HTMLElement>("[data-zone='back']")!;
    await userEvent.click(forward);
    await userEvent.click(forward);
    expect(place()).toBe("Pages 2–3 of 20");
    await userEvent.click(back);
    expect(place()).toBe("Page 1 of 20");
    // The keys still work after a click: the focus stays in Preview.
    await userEvent.keyboard("{ArrowRight}");
    expect(place()).toBe("Pages 2–3 of 20");
  });

  it("closes on Escape and gives the focus back to the button", async () => {
    await makeBook();
    await openInApp();
    await openPreview();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Preview" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Preview" })).toHaveFocus();
  });

  it("opens with F5, and the stage's keys do nothing behind it", async () => {
    await makeBook();
    await openInApp();
    const before = useBook.getState().view;
    const pressed = fireEvent.keyDown(window, { key: "F5" });
    // F5 would reload the window's page.
    expect(pressed).toBe(false);
    await screen.findByRole("dialog", { name: "Preview" });
    await userEvent.keyboard("g{PageDown}");
    expect(useBook.getState().view.guides).toBe(before.guides);
    expect(useBook.getState().view.spreadIndex).toBe(before.spreadIndex);
    // The close button closes it too.
    await userEvent.click(screen.getByRole("button", { name: "Close preview" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Preview" })).not.toBeInTheDocument());
  });

  it("draws the pages as trimmed: no guides, handles, badges, inside cover or empty frames, and only the pages shown", async () => {
    const paths = photoPaths(3);
    await makeBook({
      photos: paths,
      arrange: (book, ids) => {
        // Pages 2–3: a photo stretched over a whole page (low resolution), one small one and an empty frame.
        book.spreads[1]!.frames = [
          { ...placed(ids.get("IMG_0001.jpg")!, 0), rect: { x: 0, y: 0, w: TRIM, h: TRIM } },
          placed(ids.get("IMG_0002.jpg")!, 900),
          { ...placed(ids.get("IMG_0003.jpg")!, 1200), photoId: null },
        ];
        book.spreads[1]!.locked = true;
        // Page 1: a photo of its own.
        book.spreads[0]!.frames = [placed(ids.get("IMG_0003.jpg")!, 900)];
      },
    });
    await openInApp();
    act(() => useBook.getState().setGuides(true));
    const dialog = await openPreview();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(place()).toBe("Pages 2–3 of 20");
    for (const chrome of [".td-guides", ".td-badge", "[data-photo-handle]", ".td-spread__inside", ".td-frame", ".td-text", "[data-frame-id]"]) {
      expect(dialog.querySelector(chrome), chrome).toBeNull();
    }
    expect(within(dialog).queryByText("Empty")).toBeNull();
    expect(within(dialog).queryByText("Locked")).toBeNull();
    // Only the two photos of pages 2–3 are mounted.
    expect(dialog.querySelectorAll(".td-preview__clip img")).toHaveLength(2);
  });

  it("has no serious accessibility findings", async () => {
    await makeBook({ photos: photoPaths(1), arrange: (book, ids) => void (book.spreads[1]!.frames = [placed(ids.get("IMG_0001.jpg")!)]) });
    await openInApp();
    const dialog = await openPreview();
    expect(await seriousFindings(dialog)).toEqual([]);
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(await seriousFindings(dialog)).toEqual([]);
  });
});
