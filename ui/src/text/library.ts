// Text shown by the library (src/library): the filter, the tiles, the
// details of a photo, and what adding and removing photos says.

const photos = (n: number) => (n === 1 ? "1 photo" : `${n} photos`);

export const libraryText = {
  filterLabel: "Show",
  all: "All",
  notPlaced: "Not placed",
  favourites: "Favourites",
  withCount: (label: string, count: number) => `${label} ${count}`,
  add: "Add photos…",
  /** The undo step of adding back a photo that was removed. */
  addBack: "Add photos",
  grid: "Photos",
  emptyHeading: "No photos yet",
  emptyHint: "Drag photos here from Owlbum or Explorer, paste them with Ctrl+V, or add them from a folder.",
  noneNotPlaced: "Every photo is on a page.",
  noneFavourites: "No favourites yet. Select a photo and press S to make it one.",

  // A tile's name and marks
  tileName: (name: string, favourite: boolean, missing: boolean, uses: number) =>
    [name, favourite && "favourite", missing && "missing", uses > 1 && `used ${uses} times`].filter(Boolean).join(", "),
  missing: "Missing",
  usedTimes: (n: number) => `×${n}`,

  // Adding
  added: (n: number) => `Added ${photos(n)}`,
  already: (n: number) => (n === 1 ? "1 was already in the book" : `${n} were already in the book`),
  refused: (n: number) => (n === 1 ? "1 file was not added" : `${n} files were not added`),
  show: "Show",
  refusedTitle: "Files not added",
  refusedIntro: "These files were not added to the book:",
  close: "Close",
  nothingToPaste: "Nothing to paste: copy photos in Owlbum first",
  couldNotAdd: (reason: string) => `Couldn't add the photos: ${reason}`,
  couldNotPaste: (reason: string) => `Couldn't paste: ${reason}`,

  // Placing
  /** Puts the selected photos on the first empty frames of the spread on the stage. */
  placeOnPage: "Place on this page",

  // Removing
  removeTitle: (n: number) => `Remove ${photos(n)} from the book?`,
  removePlaced: (n: number) =>
    n === 1 ? "1 is on a page and will leave an empty frame." : `${n} are on pages and will leave empty frames.`,
  removeOriginals: "The files themselves are not touched.",
  remove: "Remove from book",
  keep: "Keep",
  removed: (n: number) => `Removed ${photos(n)} from the book`,
  couldNotRemove: (reason: string) => `Couldn't remove the photos: ${reason}`,

  // Missing photos
  cantFind: (n: number) =>
    n === 1 ? "1 photo can't be found. It may have moved." : `${n} photos can't be found. They may have moved.`,
  findPhotos: "Find photos…",
  findTitle: "Find the missing photos in…",
  found: (found: number, still: number) => {
    const said = found === 0 ? "Found no photos there" : `Found ${photos(found)}`;
    if (still === 0) return `${said}.`;
    return `${said}. ${still === 1 ? "1 is" : `${still} are`} still missing.`;
  },
  couldNotFind: (reason: string) => `Couldn't look for the photos: ${reason}`,

  // Favourites and info
  favourite: "Favourite",
  couldNotStar: (reason: string) => `Couldn't change the favourite: ${reason}`,
  readAgain: "Read info again",
  readAgainDone: (n: number) => `Read the info of ${photos(n)} again`,
  couldNotRead: (reason: string) => `Couldn't read the info again: ${reason}`,

  // Details
  details: "Photo details",
  date: "Date",
  noDate: "No date",
  size: "Size",
  pixels: (w: number, h: number) => `${w} × ${h} px`,
  title: "Title",
  notes: "Notes",
  keywords: "Keywords",
  people: "People",
  place: "Place",
  altText: "Alt text",
  used: "Used",
  notPlacedYet: "Not placed",
  usedOn: (pages: number[], cover: boolean) => {
    const list = pages.length === 1 ? `page ${pages[0]}` : `pages ${pages.join(", ")}`;
    if (cover && pages.length > 0) return `Used on the cover and ${list}`;
    if (cover) return "Used on the cover";
    return `Used on ${list}`;
  },
};

/** "14 Apr 2026, 09:30" from the shell's ISO local time, or null when there is none. */
export function takenText(taken: string | null): string | null {
  if (taken === null) return null;
  const date = new Date(taken);
  if (Number.isNaN(date.getTime())) return taken;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(date);
}
