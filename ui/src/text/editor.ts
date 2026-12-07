// Text shown by the spread editor (src/editor): the stage, the spread's
// marks, the guides and the page strip.

const photos = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);
const pagesCount = (n: number) => (n === 1 ? "1 page" : `${n} pages`);

/** "a", "a and b", "a, b and c". */
function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Past this many, the changed pages are counted rather than named. */
const NAMED_PAGES = 5;

/** "page 14", "pages 14, 15 and 2 new pages", "7 pages and 1 new page", "2 new pages". */
function wherePlaced(changed: number[], added: number): string {
  const fresh = added > 0 ? [added === 1 ? "1 new page" : `${added} new pages`] : [];
  if (changed.length === 0) return listOf(fresh);
  if (changed.length > NAMED_PAGES) return listOf([pagesCount(changed.length), ...fresh]);
  return `${changed.length === 1 ? "page" : "pages"} ${listOf([...changed.map(String), ...fresh])}`;
}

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

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * "14 April 2026": the day a photo was taken, read from its ISO date (no
 * zone) without the machine's locale or time zone; null when there is none.
 */
export function longDate(taken: string | null): string | null {
  const m = taken === null ? null : /^(\d{4})-(\d{2})-(\d{2})/.exec(taken);
  if (m === null) return null;
  const month = MONTHS[Number(m[2]) - 1];
  const day = Number(m[3]);
  if (month === undefined || day < 1 || day > 31) return null;
  return `${day} ${month} ${m[1]}`;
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
  /** The frame menu's Delete when the selection holds text boxes as well. */
  deleteSelected: "Delete items",
  removePhoto: "Remove photo",
  deleteFrame: "Delete frame",
  swapPhotos: "Swap photos",
  movePhoto: "Move photo",
  placePhotos: (n: number) => (n === 1 ? "Place photo" : "Place photos"),
  movedToNotPlaced: (n: number) => `${photos(n)} moved to Not placed`,
  notPlacedNoFrame: (n: number) => `${photos(n)} not placed: no empty frame`,
  swapNext: "Swap with next photo",
  swapPrevious: "Swap with previous photo",
  noNextPhoto: "No photo after this one on the spread",
  noPreviousPhoto: "No photo before this one on the spread",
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

  // The side panel
  panelBook: "Book",
  panelPage: (page: number | null) => (page === null ? "Page" : `Page ${page}`),
  panelPhoto: "Photo",
  panelEmptyFrame: "Empty frame",
  panelText: "Text",
  panelSeveral: (n: number) => `${n} items selected`,
  severalHint: "Move them together with the arrow keys, or press Delete. Select one to change it here.",
  inches: (text: string) => `${text} in`,
  points: (pt: number) => `${Number.isInteger(pt) ? pt : pt.toFixed(1)} pt`,

  // The side panel's sections
  sectionPage: "Page",
  sectionStyle: "Style",
  sectionDraftOptions: "Options",
  sectionMenu: (title: string) => `Section menu for ${title}`,
  sectionMoveUp: "Move up",
  sectionMoveDown: "Move down",
  sectionHide: "Hide section",
  sectionFirst: "This section is at the top already.",
  sectionLast: "This section is at the bottom already.",
  sectionsHidden: (n: number) => `${n} hidden`,
  sectionsShow: "Show…",
  sectionsShowMenu: "Hidden sections",
  sectionsShowAll: "Show all",
  // The panels by name, as Settings lists their hidden sections.
  panelNames: { book: "Book", page: "Page", photo: "Photo", text: "Text", cover: "Cover", draft: "Draft" },

  // Book settings
  bookSettings: "Book settings",
  bookSettingsButton: "Book settings…",
  bookSettingsDone: "Done",
  bookPagesOn: (pages: number, paper: string) => `${pages} pages on ${paper}`,
  bookPhotosPlaced: (placed: number, all: number) => `${placed} of ${photos(all)} placed`,
  bookSettingsHint: "Title, paper, spacing, border and text styles.",

  // The Book panel
  title: "Title",
  subtitle: "Subtitle",
  needsTitle: "Give the book a name first.",
  paper: "Paper",
  paperLimit: (min: number, max: number) => `A book on this paper has ${min} to ${max} pages.`,
  paperTooSmall: (pages: number, paper: string, max: number) =>
    `This book has ${pages} pages, and ${paper} takes at most ${max}. Delete pages first.`,
  changePaper: "Change paper",
  paperColour: "Paper colour",
  white: "White",
  black: "Black",
  custom: "Custom",
  customColour: (what: string) => `${what}, custom colour`,
  margin: "Margin",
  gap: "Space between photos",
  spacingStep: "Change spacing",
  border: "Photo border",
  borderOnLabel: "Border round photos",
  borderWidth: "Border width",
  borderColour: "Border colour",
  changeBorder: "Change border",
  captions: "Captions",
  texts: "Text boxes",
  textsHint: "For new text boxes.",
  font: "Font",
  size: "Size",
  bold: "Bold",
  colour: "Colour",
  alignment: "Alignment",
  alignLeft: "Left",
  alignCentre: "Centre",
  alignRight: "Right",
  changeStyle: "Change text style",
  changeBook: "Change book",

  // The Page panel
  pageSettings: "Page settings",
  layouts: "Layouts",
  layoutCount: (n: number) => (n === 0 ? "No photos" : photos(n)),
  layoutMenu: (name: string) => `Layout menu for ${name}`,
  deleteLayout: "Delete layout",
  chooseLayout: "Layout",
  shuffleLayout: "Shuffle layout",
  noShuffle: "No other layout has this many photos.",
  tidyPage: "Tidy page",
  nothingToTidy: "This page has no photos to tidy.",
  pagePaper: "Paper colour for this page",
  sameAsBook: "Same as the book",
  edgeToEdge: "Edge to edge",
  edgeToEdgeHint: "No margin: photos at the edge run off the page.",
  noLayoutForEdge: "Edge to edge works on a page that follows a layout; this one was arranged by hand.",
  edgeAlready: "This page's layout already runs to the edge of the paper.",
  noMargin: "The book's margin is 0, so every page is edge to edge.",
  lockHint: "Kept as it is when the draft is made again.",
  saveAsLayout: "Save as layout…",
  saveLayoutTitle: "Save as layout",
  layoutName: "Layout name",
  saveLayout: "Save layout",
  needsLayoutName: "Give the layout a name first.",
  layoutNameTaken: (name: string) => `There is already a layout called ${name}. Choose another name.`,
  layoutNameLimit: (max: number) => `Up to ${max} characters.`,
  savingLayout: "Saving…",
  deleteLayoutTitle: (name: string) => `Delete the layout ${name}?`,
  deleteLayoutBody: "Pages laid out with it keep their frames. This can't be undone.",
  keepLayout: "Keep",
  noFramesToSave: "This page has no photo frames to save.",
  layoutSaved: (name: string) => `Saved the layout ${name}`,
  couldNotSaveLayout: (reason: string) => `Couldn't save the layout: ${reason}`,
  couldNotDeleteLayout: (reason: string) => `Couldn't delete the layout: ${reason}`,
  layoutDeleted: (name: string) => `Deleted the layout ${name}`,

  // The Photo panel
  fillFrame: "Fill frame",
  alreadyFills: "The photo already fills its frame.",
  printedAt: (dpi: number) => `Prints at ${dpi} DPI.`,
  lowDpi: (dpi: number) => `Low resolution: ${dpi} DPI. It may print blurry.`,
  suggestions: "Suggestions",
  chipsCantPrint: (chars: string[]) => `Some suggestions hold characters the font can't print: ${chars.join(" ")}`,
  chipTitle: (v: string) => `Title: ${v}`,
  chipNotes: (v: string) => `Notes: ${v}`,
  chipDate: (v: string) => `Date: ${v}`,
  chipPlace: (v: string) => `Place: ${v}`,
  photoBorder: "Border for this photo",
  on: "On",
  off: "Off",
  placeAndSize: "Position and size, in inches",
  fromLeft: "From the left",
  fromTop: "From the top",
  width: "Width",
  height: "Height",
  notANumber: "Type a number of inches.",
  emptyFrameHint: "Drag a photo here from the library.",
  missingHint: "This photo's file can't be found. Use Find photos… in the library.",

  // The Text panel
  cantPrintList: (chars: string[]) => `The font can't print these characters: ${chars.join(" ")}`,
  overflows: "Text doesn't fit its box",

  // The Draft panel
  draftButton: "Draft",
  panelDraft: "Draft",
  draftBack: "Back to the book",
  draftPhotoCount: (n: number) => `${photos(n)} in the book`,
  draftNoPhotos: "Add photos to the book first.",
  photosPerPage: "Photos per page",
  roomy: "Roomy",
  dense: "Dense",
  draftPages: "Pages",
  draftSuggested: (n: number) => `Suggested for these photos: ${n}.`,
  useSuggestion: (n: number) => `Use the suggestion (${n})`,
  groupBy: "Group by",
  groupAuto: "Automatic",
  groupDay: "Day",
  groupMonth: "Month",
  groupNone: "Don't group",
  draftTitlePage: "Start with a title page",
  draftCaptions: "Caption photos from their titles",
  draftFooters: "Fill the caption line with dates and places",
  makeDraft: "Make the draft",
  updateDraft: "Update draft",
  anotherVariation: "Another variation",
  startDraftAgain: "Start the draft again",
  startAgainTitle: "Start again?",
  startAgainBody: "Every page that isn't locked will be replaced.",
  startAgain: "Start again",
  keepMyPages: "Keep my pages",
  draftKeepsHint: "Update draft and Another variation leave locked pages and pages you edited by hand as they are.",
  draftEmptyHint: (n: number) => `${photos(n)} in the library and no page holds one yet.`,
  draftPlaced: (n: number, pages: number) => `Placed ${photos(n)} on ${pagesCount(pages)}`,
  draftAdded: (n: number, changed: number[], added: number) => `Added ${photos(n)} to ${wherePlaced(changed, added)}`,
  draftNotPlaced: (n: number) => `${photos(n)} didn't fit and ${n === 1 ? "is" : "are"} in Not placed`,
  draftNothingToAdd: "Every photo is already on a page",
  noOtherVariation:
    "These photos have no other arrangement with these settings. Try another number of photos per page or another grouping.",
};
