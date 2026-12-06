import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { api, type PhotoRecord } from "../api";
import { visibleLibrary } from "../book/library";
import { photoPlaces, usedPhotoIds } from "../book/model";
import { useBook } from "../book/store";
import { Button, Dialog, EmptyState, Segmented, showToast, type SegmentOption } from "../controls";
import { problemReason } from "../text/book";
import { libraryText } from "../text/library";
import { shellHasShownBook } from "../app/shellBook";
import { useDrag } from "../editor/dragStore";
import { placeOnThisPage } from "../editor/place";
import { pickAndAddPhotos } from "./adding";
import { PhotoDetails } from "./PhotoDetails";
import { PhotoGrid } from "./PhotoGrid";
import { useLibraryView, type LibraryFilter } from "./view";
import "./Library.css";

/**
 * Takes photos out of the book, as one undo step: their frames empty and
 * the book lists them as removed, so the library no longer shows them. The
 * shell keeps their records until the book is next opened, so undo can
 * bring them back. The files are never touched.
 */
function removePhotos(ids: string[], from: { path: string; bookId: string }): void {
  const state = useBook.getState();
  if (state.path !== from.path || state.book?.id !== from.bookId || ids.length === 0) return;
  const gone = new Set(ids);
  state.change(libraryText.remove, (draft) => {
    for (const spread of [...draft.spreads, draft.cover]) {
      for (const frame of spread.frames) {
        if (frame.photoId !== null && gone.has(frame.photoId)) {
          frame.photoId = null;
          frame.crop = null;
        }
      }
    }
    draft.removed = [...draft.removed.filter((id) => !gone.has(id)), ...ids];
  });
  state.select(state.selection.photos.filter((id) => !gone.has(id)));
  showToast({ kind: "success", message: libraryText.removed(ids.length) });
}

/** Stars the photos, or un-stars them when every one is already a favourite; all in one call. */
async function toggleFavourite(ids: string[]): Promise<void> {
  if (!shellHasShownBook()) return;
  const { library, path } = useBook.getState();
  const photos = library.filter((p) => ids.includes(p.id));
  if (photos.length === 0) return;
  const on = !photos.every((p) => p.favourite);
  const changing = new Set(photos.map((p) => p.id));
  try {
    await api.photosSetFavouriteMany([...changing], on);
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotStar(problemReason(error)) });
    return;
  }
  const state = useBook.getState();
  if (state.path !== path) return;
  state.setLibrary(state.library.map((p) => (changing.has(p.id) ? { ...p, favourite: on } : p)));
}

/** Reads the photos' XMP info again, keeps what the shell read, and looks for their files. */
async function readInfoAgain(ids: string[]): Promise<void> {
  if (!shellHasShownBook()) return;
  const path = useBook.getState().path;
  let fresh: PhotoRecord[];
  try {
    fresh = await api.photosReadInfoAgain(ids);
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotRead(problemReason(error)) });
    return;
  }
  const files = fresh.flatMap((p) => (p.source.kind === "File" ? [{ id: p.id, path: p.source.path }] : []));
  // Whether each file is there; a check that fails leaves the marks as they were.
  const found = await api.filesExist(files.map((f) => f.path)).catch(() => null);
  const state = useBook.getState();
  if (state.path !== path) return;
  const byId = new Map(fresh.map((p) => [p.id, p]));
  state.setLibrary(state.library.map((p) => byId.get(p.id) ?? p));
  if (found !== null) {
    const gone = new Set(files.filter((_, i) => found[i] === false).map((f) => f.id));
    const back = new Set(files.filter((_, i) => found[i] === true).map((f) => f.id));
    const missing = state.missing.filter((id) => !back.has(id));
    state.setMissing([...missing, ...[...gone].filter((id) => !missing.includes(id))]);
  }
  showToast({ kind: "success", message: libraryText.readAgainDone(ids.length) });
}

/** The photos a filter shows. */
function filtered(photos: PhotoRecord[], filter: LibraryFilter, used: ReadonlyMap<string, number>): PhotoRecord[] {
  if (filter === "not-placed") return photos.filter((p) => !used.has(p.id));
  if (filter === "favourites") return photos.filter((p) => p.favourite);
  return photos;
}

/** The ids from `a` to `b` in `order`, both included. */
function range(order: string[], a: string, b: string): string[] {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return [b];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
}

/** How far the pointer moves from a tile, in screen pixels, before it drags the photo. */
const DRAG_START = 4;

/**
 * Dragging tiles onto the pages, with pointer events (the shell's native
 * file drop turns HTML5 drag and drop off in WebView2). A press on a tile
 * becomes a drag once the pointer has moved 4 px: of every selected photo
 * when the tile is selected, else of that photo alone; the drag store then
 * follows the pointer and the stage takes the drop. The click that follows
 * a drag is not a click.
 */
function useTileDrag(selection: string[]) {
  const dragged = useRef(false);
  const pending = useRef<(() => void) | null>(null);
  // Read at the press, so the handler stays the same and the tiles are not drawn again.
  const selected = useRef(selection);
  useLayoutEffect(() => {
    selected.current = selection;
  });
  useEffect(() => () => pending.current?.(), []);
  const onPointerDown = useCallback(
    (id: string, e: PointerEvent) => {
      dragged.current = false;
      pending.current?.();
      if (e.button !== 0) return;
      const start = { x: e.clientX, y: e.clientY };
      const ids = selected.current.includes(id) ? selected.current : [id];
      const onMove = (m: globalThis.PointerEvent) => {
        if (Math.hypot(m.clientX - start.x, m.clientY - start.y) < DRAG_START) return;
        stop();
        dragged.current = true;
        useDrag.getState().start(ids, { x: m.clientX, y: m.clientY });
      };
      const stop = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
        pending.current = null;
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
      pending.current = stop;
    },
    [],
  );
  /** Whether a click is the end of a drag, which is not a click; asking forgets it. */
  const wasDrag = useCallback(() => {
    const was = dragged.current;
    dragged.current = false;
    return was;
  }, []);
  return { onPointerDown, wasDrag };
}

interface LibraryProps {
  /** The column's width, for laying out the grid before it can be measured. */
  width: number;
}

/**
 * The book's photos: a filter, the grid of tiles, the details of the one
 * selected, and the ways to add and remove photos.
 */
export function Library({ width }: LibraryProps) {
  const book = useBook((s) => s.book);
  const everyRecord = useBook((s) => s.library);
  const missingIds = useBook((s) => s.missing);
  const allSelected = useBook((s) => s.selection.photos);
  const select = useBook((s) => s.select);
  const { filter, current, anchor, reveal, refused, setFilter, setCurrent, showRefused } = useLibraryView();
  const [confirm, setConfirm] = useState<{ ids: string[]; placed: number; path: string; bookId: string } | null>(
    null,
  );
  const path = useBook((s) => s.path);
  const bookId = book?.id ?? null;

  // Only the photos the book has not removed; see book/library.ts.
  const library = useMemo(() => visibleLibrary({ library: everyRecord, book }), [everyRecord, book]);

  // The question belongs to the book it was asked about: another book open, it is gone.
  const asking = confirm !== null && confirm.path === path && confirm.bookId === bookId ? confirm : null;

  const used = useMemo(() => (book === null ? new Map<string, number>() : usedPhotoIds(book)), [book]);
  const missing = useMemo(() => new Set(missingIds), [missingIds]);
  const counts = useMemo(
    () => ({
      all: library.length,
      notPlaced: library.filter((p) => !used.has(p.id)).length,
      favourites: library.filter((p) => p.favourite).length,
    }),
    [library, used],
  );
  const shown = useMemo(() => filtered(library, filter, used), [library, used, filter]);
  const order = useMemo(() => shown.map((p) => p.id), [shown]);
  // Only what the filter shows counts as selected: S and Delete never reach a hidden photo.
  const selection = useMemo(() => {
    const visible = new Set(order);
    return allSelected.filter((id) => visible.has(id));
  }, [allSelected, order]);
  const selected = useMemo(() => new Set(selection), [selection]);

  // An add selects what it named; if the filter hides it, show everything.
  const seenReveal = useRef(reveal);
  useEffect(() => {
    if (seenReveal.current === reveal) return;
    seenReveal.current = reveal;
    if (current !== null && filter !== "all" && !order.includes(current)) setFilter("all");
  }, [reveal, current, filter, order, setFilter]);

  const options: SegmentOption[] = [
    { value: "all", label: libraryText.withCount(libraryText.all, counts.all) },
    { value: "not-placed", label: libraryText.withCount(libraryText.notPlaced, counts.notPlaced) },
    { value: "favourites", label: libraryText.withCount(libraryText.favourites, counts.favourites) },
  ];

  const { onPointerDown: onTilePointerDown, wasDrag } = useTileDrag(selection);

  // Read from the store when called, so the handlers stay the same between draws.
  const onTileClick = useCallback(
    (id: string, e: MouseEvent) => {
      if (wasDrag()) return;
      const view = useLibraryView.getState();
      const now = useBook.getState().selection.photos;
      if (e.shiftKey && view.anchor !== null) {
        const span = range(order, view.anchor, id);
        select(e.ctrlKey || e.metaKey ? [...new Set([...now, ...span])] : span);
        view.setCurrent(id);
      } else if (e.ctrlKey || e.metaKey) {
        select(now.includes(id) ? now.filter((p) => p !== id) : [...now, id]);
        view.setCurrent(id, id);
      } else {
        select([id]);
        view.setCurrent(id, id);
      }
    },
    [order, select, wasDrag],
  );

  const askRemove = (ids: string[]) => {
    if (ids.length === 0 || path === null || bookId === null) return;
    const placed = ids.filter((id) => used.has(id)).length;
    if (placed === 0) removePhotos(ids, { path, bookId });
    else setConfirm({ ids, placed, path, bookId });
  };

  // A new filter keeps only the selected photos it still shows.
  const changeFilter = (next: LibraryFilter) => {
    setFilter(next);
    const visible = new Set(filtered(library, next, used).map((p) => p.id));
    const now = useBook.getState().selection.photos;
    if (now.some((id) => !visible.has(id))) select(now.filter((id) => visible.has(id)));
  };

  const keys = {
    onMove: (id: string, extend: boolean) => {
      if (extend && anchor !== null) {
        select(range(order, anchor, id));
        setCurrent(id);
      } else {
        select([id]);
        setCurrent(id, id);
      }
    },
    onSelectAll: () => select(order),
    onClear: () => select([]),
    onToggleFavourite: () => void toggleFavourite(selection),
    onRemove: () => askRemove(selection),
    onPlace: () => placeOnThisPage(selection),
  };

  const one = selection.length === 1 ? library.find((p) => p.id === selection[0]) : undefined;

  return (
    <div className="td-library">
      <div className="td-library__head">
        <Button size="sm" icon="plus" onClick={() => void pickAndAddPhotos()}>
          {libraryText.add}
        </Button>
        {selection.length > 0 && (
          <Button size="sm" onClick={() => placeOnThisPage(selection)}>
            {libraryText.placeOnPage}
          </Button>
        )}
        <Segmented
          label={libraryText.filterLabel}
          value={filter}
          options={options}
          onChange={(value) => changeFilter(value as LibraryFilter)}
        />
      </div>
      <div className="td-library__body">
        {library.length === 0 ? (
          <EmptyState heading={libraryText.emptyHeading}>{libraryText.emptyHint}</EmptyState>
        ) : shown.length === 0 ? (
          <p className="td-library__none">
            {filter === "favourites" ? libraryText.noneFavourites : libraryText.noneNotPlaced}
          </p>
        ) : (
          <PhotoGrid
            photos={shown}
            selected={selected}
            current={current}
            missing={missing}
            used={used}
            fallbackWidth={width}
            reveal={reveal}
            onTileClick={onTileClick}
            onTilePointerDown={onTilePointerDown}
            keys={keys}
          />
        )}
      </div>
      {one !== undefined && book !== null && (
        <PhotoDetails
          photo={one}
          places={photoPlaces(book, one.id)}
          missing={missing.has(one.id)}
          onToggleFavourite={() => void toggleFavourite([one.id])}
          onRemove={() => askRemove([one.id])}
          onReadAgain={() => void readInfoAgain([one.id])}
        />
      )}
      <Dialog
        open={asking !== null}
        alert
        title={libraryText.removeTitle(asking?.ids.length ?? 0)}
        onClose={() => setConfirm(null)}
        actions={
          <>
            <Button data-autofocus onClick={() => setConfirm(null)}>
              {libraryText.keep}
            </Button>
            <Button
              danger
              icon="trash"
              onClick={() => {
                setConfirm(null);
                if (asking !== null) removePhotos(asking.ids, asking);
              }}
            >
              {libraryText.remove}
            </Button>
          </>
        }
      >
        <p>{libraryText.removePlaced(asking?.placed ?? 0)}</p>
        <p className="td-library__note">{libraryText.removeOriginals}</p>
      </Dialog>
      <Dialog
        open={refused !== null}
        size="wide"
        title={libraryText.refusedTitle}
        onClose={() => showRefused(null)}
        actions={
          <Button kind="primary" onClick={() => showRefused(null)}>
            {libraryText.close}
          </Button>
        }
      >
        <p>{libraryText.refusedIntro}</p>
        <ul className="td-refused td-selectable">
          {(refused ?? []).map((file, i) => (
            <li key={`${file.name}-${i}`} className="td-refused__item">
              <span className="td-refused__name">{file.name}</span>
              <span className="td-refused__reason">{file.reason}</span>
            </li>
          ))}
        </ul>
      </Dialog>
    </div>
  );
}
