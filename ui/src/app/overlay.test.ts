import { describe, expect, it } from "vitest";
import { typing } from "./overlay";

describe("typing", () => {
  it("counts every editable element as typing, and contenteditable=false as not", () => {
    const make = (html: string) => {
      const box = document.createElement("div");
      box.innerHTML = html;
      return box.firstElementChild!;
    };
    expect(typing(make("<input>"))).toBe(true);
    expect(typing(make("<textarea></textarea>"))).toBe(true);
    expect(typing(make('<div contenteditable="true"></div>'))).toBe(true);
    expect(typing(make('<div contenteditable=""></div>'))).toBe(true);
    expect(typing(make('<div contenteditable="plaintext-only"></div>'))).toBe(true);
    expect(typing(make('<div contenteditable="false"></div>'))).toBe(false);
    expect(typing(make("<button></button>"))).toBe(false);
  });
});

describe("editsText", () => {
  it("counts text fields and text areas, not sliders, checkboxes, colours or lists", async () => {
    const { editsText } = await import("./overlay");
    const make = (html: string) => {
      const box = document.createElement("div");
      box.innerHTML = html;
      return box.firstElementChild!;
    };
    expect(editsText(make("<input>"))).toBe(true);
    expect(editsText(make('<input type="search">'))).toBe(true);
    expect(editsText(make("<textarea></textarea>"))).toBe(true);
    expect(editsText(make('<div contenteditable="true"></div>'))).toBe(true);
    expect(editsText(make('<input type="range">'))).toBe(false);
    expect(editsText(make('<input type="checkbox">'))).toBe(false);
    expect(editsText(make('<input type="color">'))).toBe(false);
    expect(editsText(make("<select></select>"))).toBe(false);
  });
});
