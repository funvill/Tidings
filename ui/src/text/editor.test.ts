import { describe, expect, it } from "vitest";
import { editorText } from "./editor";

describe("the draft's summaries", () => {
  it("say how many photos went on how many pages, one or more", () => {
    expect(editorText.draftPlaced(118, 22)).toBe("Placed 118 photos on 22 pages");
    expect(editorText.draftPlaced(1, 1)).toBe("Placed 1 photo on 1 page");
  });

  it("say where Update draft put the photos", () => {
    expect(editorText.draftAdded(12, [14, 15], 2)).toBe("Added 12 photos to pages 14, 15 and 2 new pages");
    expect(editorText.draftAdded(1, [14], 0)).toBe("Added 1 photo to page 14");
    expect(editorText.draftAdded(2, [14, 15], 0)).toBe("Added 2 photos to pages 14 and 15");
    expect(editorText.draftAdded(3, [14, 15, 16], 0)).toBe("Added 3 photos to pages 14, 15 and 16");
    expect(editorText.draftAdded(3, [], 1)).toBe("Added 3 photos to 1 new page");
    expect(editorText.draftAdded(4, [9], 2)).toBe("Added 4 photos to page 9 and 2 new pages");
    expect(editorText.draftAdded(40, [2, 4, 6, 8, 10, 12, 14], 2)).toBe("Added 40 photos to 7 pages and 2 new pages");
  });

  it("say how many photos didn't fit", () => {
    expect(editorText.draftNotPlaced(8)).toBe("8 photos didn't fit and are in Not placed");
    expect(editorText.draftNotPlaced(1)).toBe("1 photo didn't fit and is in Not placed");
  });

  it("count the photos and the pages", () => {
    expect(editorText.draftPhotoCount(1)).toBe("1 photo in the book");
    expect(editorText.draftPhotoCount(120)).toBe("120 photos in the book");
  });
});
