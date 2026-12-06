import { describe, expect, it } from "vitest";
import { api } from "../api";
import { useBook } from "../book/store";
import { createBook, openBook, resetSession } from "./session";

describe("a failed open", () => {
  it("keeps the book on screen when the shell kept it open", async () => {
    resetSession();
    await createBook("C:/books/a.tidings", "A", "standard");
    expect(await openBook("C:/books/missing.tidings")).toBe(false);
    expect(useBook.getState().path).toBe("C:/books/a.tidings");
  });

  it("goes back to the start when the shell has no book open any more", async () => {
    resetSession();
    await createBook("C:/books/a.tidings", "A", "standard");
    await api.bookClose();
    expect(await openBook("C:/books/missing.tidings")).toBe(false);
    expect(useBook.getState().book).toBeNull();
  });
});
