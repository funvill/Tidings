// Text shown by the spread editor (src/editor): the stage, the spread's
// marks, the guides and the page strip.

const photos = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);

/** "Page 1", "Pages 12–13" or "Page 60": the pages a spread holds. */
export function pagesName(left: number | null, right: number | null): string {
  if (left !== null && right !== null) return `Pages ${left}–${right}`;
  return `Page ${left ?? right ?? ""}`;
}

/** "1", "12–13" or "60": a strip tile's short label. */
export function pagesShort(left: number | null, right: number | null): string {
  if (left !== null && right !== null) return `${left}–${right}`;
  return String(left ?? right ?? "");
}

export const editorText = {
  // The stage
  spreadCaption: (pages: string, total: number) => `${pages} of ${total}`,
  previous: "Previous pages",
  next: "Next pages",
  atFirst: "These are the first pages",
  atLast: "These are the last pages",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  zoomFit: "Fit to the window",
  zoomLevel: (percent: number) => `${percent}%`,
  zoomGroup: "Zoom",
  mostZoom: "Zoomed in as far as it goes",
  leastZoom: "Zoomed out as far as it goes",
  spread: (pages: string) => `Spread, ${pages}`,
  fontsFailed: "Couldn't load the book's fonts, so text on the pages is hidden.",
  tryAgain: "Try again",

  // On the spread
  insideCover: "Inside cover (not printed)",
  empty: "Empty",
  missing: "Missing",
  cantShow: "Can't show this photo",
  lowResolution: "Low resolution",
  dpi: (dpi: number) => `${dpi} DPI`,
  locked: "Locked",
  photoFrame: (name: string) => `Photo frame, ${name}`,
  emptyFrame: "Empty photo frame",
  missingFrame: (name: string) => `Photo frame, ${name}, missing`,
  lowFrame: (dpi: number) => `low resolution, ${dpi} DPI`,
  textBox: (text: string) => `Text box, ${text}`,

  // The guides
  guides: "Guides",

  // The page strip
  strip: "Page strip",
  stripList: "Pages",
  stripMenu: "Pages menu",
  cover: "Cover",
  coverLater: "Cover, comes in a later version",
  tileName: (pages: string, locked: boolean) => (locked ? `${pages}, locked` : pages),
  addAfter: "Add pages after",
  duplicate: "Duplicate",
  deletePages: "Delete pages",
  lockPages: "Lock pages",
  moveEarlier: "Move earlier",
  moveLater: "Move later",
  /** The undo step of moving a spread. */
  movePages: "Move pages",
  firstLastFixed: "The first and last pages stay where they are.",
  firstLastKept: "The first and last pages can't be deleted.",
  lastStaysLast: "The last page stays last: add pages after an earlier spread.",
  tooFew: (min: number) => `A book needs at least ${min} pages.`,
  tooMany: (max: number) => `A book on this paper has at most ${max} pages.`,
  alreadyFirst: "These pages are already the first that can move.",
  alreadyLast: "These pages are already the last that can move.",
  deleted: (pages: string, freed: number) =>
    freed === 0 ? `Deleted ${pages}` : `Deleted ${pages}. ${photos(freed)} moved to Not placed.`,

  // Editing on the spread
  editor: "Spread editor",
  moveItems: "Move",
  resizeItem: "Resize",
  nudge: "Move",
  deleteItems: "Delete",
  removePhoto: "Remove photo",
  deleteFrame: "Delete frame",
  swapPhotos: "Swap photos",
  movePhoto: "Move photo",
  placePhotos: (n: number) => (n === 1 ? "Place photo" : "Place photos"),
  movedToNotPlaced: (n: number) => `${photos(n)} moved to Not placed`,
  crop: "Crop",
  cropBar: "Crop",
  cropZoom: "Zoom",
  cropFill: "Fill",
  cropReset: "Reset",
  cropDone: "Done",
  cropHint: "Drag to move the photo, scroll to zoom. Enter keeps it, Escape puts it back.",
  zoomTimes: (z: number) => `${z.toFixed(1)}×`,
  editText: "Edit text",
  textArea: "Text",
  captionArea: "Caption",
  addCaption: "Add caption",
  editCaption: "Edit caption",
  caption: "Caption",
  addText: "Add text",
  paste: "Paste",
  deleteText: "Delete",
  borderOff: "Turn border off",
  borderOn: "Turn border on",
  borderAtEdge: "A photo that reaches the edge of the page prints no border.",
  borderNoWidth: "The book's border is set to no width.",
  bringToFront: "Bring to front",
  sendToBack: "Send to back",
  noPhoto: "This frame has no photo.",
  photoMissing: "This photo's file can't be found.",
  lockSpread: "Lock pages",
  unlockSpread: "Unlock pages",
  editMenu: "Spread menu",
  movePhotoHandle: "Drag to move or swap the photo",
  cantPrint: (chars: string[]) => `Can't print: ${chars.join(" ")}`,
  cantPrintTip: (chars: string[]) => `The font can't print ${chars.join(" ")}. Change the text or the font before export.`,
  dragging: (n: number) => photos(n),
};
