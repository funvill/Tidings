import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { api, type PhotoRecord } from "../api";
import { photoPlaces, usedPhotoIds } from "../book/model";
import { useBook } from "../book/store";
import { Button, Dialog, EmptyState, Segmented, showToast, type SegmentOption } from "../controls";
import { problemReason } from "../text/book";
import { libraryText } from "../text/library";
import { pickAndAddPhotos } from "./adding";
import { PhotoDetails } from "./PhotoDetails";
import { PhotoGrid } from "./PhotoGrid";
import { useLibraryView, type LibraryFilter } from "./view";
import "./Library.css";

/** Empties every frame that holds one of `ids`; one undo step. */
function emptyFrames(ids: ReadonlySet<string>): void {
  useBook.getState().change(libraryText.remove, (draft) => {
    for (const spread of [...draft.spreads, draft.cover]) {
      for (const frame of spread.frames) {
        if (frame.photoId !== null && ids.has(frame.photoId)) {
          frame.photoId = null;
          frame.crop = null;
        }
      }
    }
  });
}

/** Takes photos out of the book: the library forgets them and their frames empty. The files stay. */
async function removePhotos(ids: string[]): Promise<void> {
  const path = useBook.getState().path;
  try {
    await api.photosRemove(ids);
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotRemove(problemReason(error)) });
    return;
  }
  const state = useBook.getState();
  if (state.path !== path || state.book === null) return;
  const gone = new Set(ids);
  state.setLibrary(state.library.filter((p) => !gone.has(p.id)));
  state.setMissing(state.missing.filter((id) => !gone.has(id)));
  state.select([]);
  if ([...usedPhotoIds(state.book).keys()].some((id) => gone.has(id))) emptyFrames(gone);
  showToast({ kind: "success", message: libraryText.removed(ids.length) });
}

/** Stars the photos, or un-stars them when every one is already a favourite. */
async function toggleFavourite(ids: string[]): Promise<void> {
  const { library, path } = useBook.getState();
  const photos = library.filter((p) => ids.includes(p.id));
  if (photos.length === 0) return;
  const on = !photos.every((p) => p.favourite);
  const done = new Set<string>();
  try {
    for (const photo of photos) {
      await api.photosSetFavourite(photo.id, on);
      done.add(photo.id);
    }
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotStar(problemReason(error)) });
  }
  const state = useBook.getState();
  if (state.path !== path || done.size === 0) return;
  state.setLibrary(state.library.map((p) => (done.has(p.id) ? { ...p, favourite: on } : p)));
}

/** Reads the photos' XMP info again and keeps what the shell read. */
async function readInfoAgain(ids: string[]): Promise<void> {
  const path = useBook.getState().path;
  let fresh: PhotoRecord[];
  try {
    fresh = await api.photosReadInfoAgain(ids);
  } catch (error) {
    showToast({ kind: "error", message: libraryText.couldNotRead(problemReason(error)) });
    return;
  }
  const state = useBook.getState();
  if (state.path !== path) return;
  const byId = new Map(fresh.map((p) => [p.id, p]));
  state.setLibrary(state.library.map((p) => byId.get(p.id) ?? p));
  showToast({ kind: "success", message: libraryText.readAgainDone(ids.length) });
}

/** The ids from `a` to `b` in `order`, both included. */
function range(order: string[], a: string, b: string): string[] {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return [b];
  return order.slice(Math.min(i, j), Math.max(i, j) + 1);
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
  const library = useBook((s) => s.library);
  const missingIds = useBook((s) => s.missing);
  const allSelected = useBook((s) => s.selection.photos);
  const select = useBook((s) => s.select);
  const { filter, current, anchor, reveal, refused, setFilter, setCurrent, showRefused } = useLibraryView();
  const [confirm, setConfirm] = useState<{ ids: string[]; placed: number } | null>(null);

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
  const shown = useMemo(() => {
    if (filter === "not-placed") return library.filter((p) => !used.has(p.id));
    if (filter === "favourites") return library.filter((p) => p.favourite);
    return library;
  }, [library, used, filter]);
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

  // Read from the store when called, so the handlers stay the same between draws.
  const onTileClick = useCallback(
    (id: string, e: MouseEvent) => {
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
    [order, select],
  );

  const askRemove = (ids: string[]) => {
    if (ids.length === 0) return;
    const placed = ids.filter((id) => used.has(id)).length;
    if (placed === 0) void removePhotos(ids);
    else setConfirm({ ids, placed });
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
  };

  const one = selection.length === 1 ? library.find((p) => p.id === selection[0]) : undefined;

  return (
    <div className="td-library">
      <div className="td-library__head">
        <Button size="sm" icon="plus" onClick={() => void pickAndAddPhotos()}>
          {libraryText.add}
        </Button>
        <Segmented
          label={libraryText.filterLabel}
          value={filter}
          options={options}
          onChange={(value) => setFilter(value as LibraryFilter)}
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
        open={confirm !== null}
        alert
        title={libraryText.removeTitle(confirm?.ids.length ?? 0)}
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
                const ids = confirm?.ids ?? [];
                setConfirm(null);
                void removePhotos(ids);
              }}
            >
              {libraryText.remove}
            </Button>
          </>
        }
      >
        <p>{libraryText.removePlaced(confirm?.placed ?? 0)}</p>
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
