import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { newBook } from "../book/model";
import { useBook } from "../book/store";
import { fake } from "../test/book";
import { ExportDialog } from "./ExportDialog";
import { resetBookFonts } from "./bookFonts";

// The book fonts fail to load: the dialog says so and writes nothing.
vi.mock("./fonts", () => ({ loadBookFonts: vi.fn(() => Promise.reject(new Error("no fonts"))) }));

afterEach(() => {
  resetBookFonts();
  vi.unstubAllGlobals();
  delete (document as { fonts?: unknown }).fonts;
});

it("says the fonts didn't load and does not export", async () => {
  vi.stubGlobal("FontFace", class {});
  Object.defineProperty(document, "fonts", { value: { add: () => {} }, configurable: true });
  useBook.getState().open("C:\\Books\\B.tidings", newBook("B", "premium-matte"), [], []);
  render(<ExportDialog open onClose={() => {}} />);
  await userEvent.click(await screen.findByRole("radio", { name: "PDF" }));
  const sentence = "The book's fonts didn't load, so the text can't be laid out for the PDF. Close this and try again.";
  expect(await screen.findByText(sentence)).toBeInTheDocument();
  const button = screen.getByRole("button", { name: "Export PDF" });
  expect(button).toHaveAttribute("aria-disabled", "true");
  await userEvent.click(button);
  expect(fake.exportPdf).not.toHaveBeenCalled();
});
