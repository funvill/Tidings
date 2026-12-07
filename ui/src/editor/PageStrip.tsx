import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { thumbUrl, type PhotoRecord } from "../api";
import { BLURB_12, maxPages } from "../book/blurb";
import { addSpread, deleteSpread, duplicateSpread, moveSpread, setLocked } from "../book/edit";
import { pageCount, spreadPages, type Book } from "../book/model";
import { COVER_INDEX } from "../book/cover";
import { useBook } from "../book/store";
import { Menu, MenuButton, showToast, type MenuEntry } from "../controls";
import type { Point } from "../controls/place";
import { Icon } from "../icons";
import { coverText } from "../text/cover";
import { editorText, pagesName, pagesShort } from "../text/editor";
import { stripDrawing, type DrawContext } from "./drawing";
import { FramePicture } from "./FrameView";
import { BLEED, bleedBox, placeAt, SPREAD_H, SPREAD_W } from "./space";
import "./PageStrip.css";

/** Space before the first tile, in CSS pixels. */
export const STRIP_PAD = 8;
/** One tile and the gap after it, in CSS pixels. */
export const STRIP_SLOT = 96;
const TILE_W = STRIP_SLOT - 8;
const THUMB_ZOOM = TILE_W / SPREAD_W;
/** Tiles drawn beyond each end of the view, so a scroll shows no gap. */
const OVERSCAN = 2;
/** The strip's width before it can be measured (and under tests, which do no layout). */
const FALLBACK_WIDTH = 1200;
/** How far the pointer moves before a press on a tile becomes a drag. */
const DRAG_START = 4;

const tileId = (item: number) => `td-strip-tile-${item}`;
const thumb = (p: PhotoRecord) => thumbUrl(p.id, p.modified);

interface ThumbProps {
  book: Book;
  index: number;
  ctx: DrawContext;
  byId: Map<string, PhotoRecord>;
}

/** A small drawing of a spread from the same geometry as the stage, with thumbnails. */
const SpreadThumb = memo(function SpreadThumb({ book, index, ctx, byId }: ThumbProps) {
  const drawing = stripDrawing(book, index, ctx);
  const z = THUMB_ZOOM;
  // One clip over the pages the spread has, so each picture is drawn once.
  const boxes = drawing.pages.map((p) => bleedBox(p.side));
  const clip =
    boxes.length === 0
      ? null
      : {
          x: Math.min(...boxes.map((b) => b.x)),
          y: -BLEED,
          w: Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x)),
          h: SPREAD_H,
        };
  return (
    <div className="td-strip__thumb" style={{ width: SPREAD_W * z, height: SPREAD_H * z }} aria-hidden="true">
      <div className="td-strip__origin" style={{ left: BLEED * z, top: BLEED * z }}>
        {drawing.pages.map((page) => (
          <div key={page.side} className="td-strip__page" style={{ ...placeAt(bleedBox(page.side), z), background: page.paper }} />
        ))}
        {clip !== null && (
          <div className="td-strip__clip" style={placeAt(clip, z)}>
            <div className="td-strip__plane" style={{ left: -clip.x * z, top: -clip.y * z }}>
              {drawing.frames.map((f) =>
                f.state === "photo" ? (
                  <FramePicture key={f.id} drawing={f} photo={f.photoId === null ? undefined : byId.get(f.photoId)} zoom={z} url={thumb} sayFailure={false} />
                ) : (
                  <div key={f.id} className="td-strip__empty" style={placeAt(f.rect, z)} />
                ),
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

/** Why a spread can't be added after `index` (or duplicated), or undefined when it can. */
function noRoom(book: Book): string | undefined {
  const max = maxPages(book.settings.paper);
  return pageCount(book) + 2 > max ? editorText.tooMany(max) : undefined;
}

function whyNotDelete(book: Book, index: number): string | undefined {
  if (index === 0 || index === book.spreads.length - 1) return editorText.firstLastKept;
  if (pageCount(book) - 2 < BLURB_12.minPages) return editorText.tooFew(BLURB_12.minPages);
  return undefined;
}

function whyNotMove(book: Book, index: number, dir: 1 | -1): string | undefined {
  const last = book.spreads.length - 1;
  if (index === 0 || index === last) return editorText.firstLastFixed;
  if (dir < 0 && index === 1) return editorText.alreadyFirst;
  if (dir > 0 && index === last - 1) return editorText.alreadyLast;
  return undefined;
}

/** Whether spread `index` may be dragged, and be dropped on. */
const movable = (book: Book, index: number) => index > 0 && index < book.spreads.length - 1;

/** Moves spread `from` to `to` in one undo step and follows it. */
function move(from: number, to: number) {
  const state = useBook.getState();
  if (state.book === null || from === to || !movable(state.book, from) || !movable(state.book, to)) return;
  state.change(editorText.movePages, (d) => moveSpread(d, from, to));
  useBook.getState().goToSpread(to);
}

/** The commands for spread `index`: the strip's menu and its context menu. */
function pageMenu(book: Book, index: number): MenuEntry[] {
  // The cover has no page commands.
  const spread = index === COVER_INDEX ? undefined : book.spreads[index];
  if (spread === undefined) return [];
  const room = noRoom(book);
  const addNew = (label: string, make: (d: Book) => string) => {
    let id = "";
    useBook.getState().change(label, (d) => void (id = make(d)));
    const at = useBook.getState().book?.spreads.findIndex((s) => s.id === id) ?? -1;
    if (at >= 0) useBook.getState().goToSpread(at);
  };
  return [
    {
      id: "page",
      label: editorText.pageSettings,
      icon: "settings",
      onSelect: () => {
        const { left } = spreadPages(book, index);
        useBook.getState().goToSpread(index);
        useBook.getState().selectPage(left !== null ? "left" : "right");
      },
    },
    "separator",
    {
      id: "add",
      label: editorText.addAfter,
      icon: "plus",
      disabledReason: index === book.spreads.length - 1 ? editorText.lastStaysLast : room,
      onSelect: () => addNew(editorText.addAfter, (d) => addSpread(d, index)),
    },
    {
      id: "duplicate",
      label: editorText.duplicate,
      icon: "copy",
      disabledReason: room,
      onSelect: () => addNew(editorText.duplicate, (d) => duplicateSpread(d, index)),
    },
    {
      id: "delete",
      label: editorText.deletePages,
      icon: "trash",
      danger: true,
      disabledReason: whyNotDelete(book, index),
      onSelect: () => {
        const name = pagesName(spreadPages(book, index).left, spreadPages(book, index).right);
        let freed = 0;
        useBook.getState().change(editorText.deletePages, (d) => void (freed = deleteSpread(d, index).freed.length));
        showToast({ kind: "success", message: editorText.deleted(name, freed) });
      },
    },
    "separator",
    {
      id: "earlier",
      label: editorText.moveEarlier,
      icon: "chevron-left",
      shortcut: "Ctrl+Left",
      disabledReason: whyNotMove(book, index, -1),
      onSelect: () => move(index, index - 1),
    },
    {
      id: "later",
      label: editorText.moveLater,
      icon: "chevron-right",
      shortcut: "Ctrl+Right",
      disabledReason: whyNotMove(book, index, 1),
      onSelect: () => move(index, index + 1),
    },
    "separator",
    {
      id: "lock",
      label: editorText.lockPages,
      checked: spread.locked,
      onSelect: () => useBook.getState().change(editorText.lockPages, (d) => setLocked(d, spread.id, !spread.locked)),
    },
  ];
}

interface Drag {
  from: number;
  pointerId: number;
  startX: number;
  dragging: boolean;
  over: number | null;
}

/**
 * The page strip: the cover's place first, then a small drawing of each
 * spread, the current one filled and in bold. Only the tiles in view are in
 * the page. A list box: the arrow keys, Home and End move between spreads,
 * Ctrl+Left and Ctrl+Right move the spread itself, Shift+F10 opens its
 * menu. A tile can be dragged to another place (not the first or last).
 */
export function PageStrip() {
  const book = useBook((s) => s.book);
  const index = useBook((s) => s.view.spreadIndex);
  const library = useBook((s) => s.library);
  const missing = useBook((s) => s.missing);
  const list = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scroll, setScroll] = useState(0);
  const [menu, setMenu] = useState<{ at: Point; index: number; from: HTMLElement | null } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragged = useRef(false);

  const byId = useMemo(() => new Map(library.map((p) => [p.id, p])), [library]);
  const missingSet = useMemo(() => new Set(missing), [missing]);
  const ctx = useMemo<DrawContext>(() => ({ photos: byId, missing: missingSet, measure: null }), [byId, missingSet]);

  useLayoutEffect(() => {
    const el = list.current;
    if (el === null) return;
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const bookId = book?.id ?? null;
  const shown = width > 0 ? width : FALLBACK_WIDTH;
  const items = (book?.spreads.length ?? 0) + 1;

  // The current tile is brought into view when the spread changes or another
  // book opens; the scroll event then redraws the tiles. A scroll by the
  // person is left alone.
  useEffect(() => {
    const el = list.current;
    if (el === null) return;
    const view = el.clientWidth > 0 ? el.clientWidth : FALLBACK_WIDTH;
    const left = STRIP_PAD + (index + 1) * STRIP_SLOT;
    if (left < el.scrollLeft) el.scrollLeft = Math.max(0, left - STRIP_PAD);
    else if (left + STRIP_SLOT > el.scrollLeft + view) el.scrollLeft = left + STRIP_SLOT - view + STRIP_PAD;
  }, [index, bookId]);

  if (book === null) return null;
  const lastSpread = book.spreads.length - 1;

  const first = Math.max(0, Math.floor((scroll - STRIP_PAD) / STRIP_SLOT) - OVERSCAN);
  const last = Math.min(items - 1, Math.ceil((scroll + shown) / STRIP_SLOT) + OVERSCAN);
  const drawn: number[] = [];
  for (let i = first; i <= last; i++) drawn.push(i);
  const currentItem = index + 1;
  if (!drawn.includes(currentItem)) drawn.push(currentItem);

  /** The spread under a pointer x, or null outside the spreads. */
  const spreadAt = (clientX: number): number | null => {
    const left = track.current?.getBoundingClientRect().left ?? 0;
    const i = Math.floor((clientX - left - STRIP_PAD) / STRIP_SLOT) - 1;
    return i >= 0 && i <= lastSpread ? i : null;
  };

  // The cover has no pages menu: it is never added, copied, moved or deleted.
  const openMenu = (at: Point, spread: number) => spread !== COVER_INDEX && setMenu({ at, index: spread, from: list.current });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const go = (to: number) => useBook.getState().goToSpread(to);
    if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
      const tile = document.getElementById(tileId(currentItem));
      const r = (tile ?? e.currentTarget).getBoundingClientRect();
      openMenu({ x: r.left, y: r.bottom }, index);
    } else if (mod && !e.altKey && e.key === "ArrowLeft") {
      if (whyNotMove(book, index, -1) === undefined) move(index, index - 1);
    } else if (mod && !e.altKey && e.key === "ArrowRight") {
      if (whyNotMove(book, index, 1) === undefined) move(index, index + 1);
    } else if (mod || e.altKey) {
      return;
    } else if (e.key === "ArrowLeft") go(index - 1);
    else if (e.key === "ArrowRight") go(index + 1);
    else if (e.key === "Home") go(COVER_INDEX);
    else if (e.key === "End") go(lastSpread);
    else return;
    e.preventDefault();
  };

  const onPointerDown = (spread: number) => (e: PointerEvent<HTMLDivElement>) => {
    // A drag that ended off the tiles had no click to clear this.
    dragged.current = false;
    if (e.button !== 0 || !movable(book, spread)) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag({ from: spread, pointerId: e.pointerId, startX: e.clientX, dragging: false, over: null });
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    const dragging = drag.dragging || Math.abs(e.clientX - drag.startX) >= DRAG_START;
    const at = spreadAt(e.clientX);
    const over = dragging && at !== null && movable(book, at) ? at : null;
    if (dragging !== drag.dragging || over !== drag.over) setDrag({ ...drag, dragging, over });
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (drag === null || e.pointerId !== drag.pointerId) return;
    setDrag(null);
    if (!drag.dragging) return;
    dragged.current = true;
    const at = spreadAt(e.clientX);
    if (at !== null && movable(book, at)) move(drag.from, at);
  };

  const tiles = drawn.map((item) => {
    const left = STRIP_PAD + item * STRIP_SLOT;
    if (item === 0) {
      const onCover = index === COVER_INDEX;
      return (
        <div
          key="cover"
          id={tileId(0)}
          role="option"
          aria-selected={onCover}
          aria-label={coverText.tile}
          aria-setsize={items}
          aria-posinset={1}
          className={onCover ? "td-strip__tile td-strip__tile--cover td-strip__tile--current" : "td-strip__tile td-strip__tile--cover"}
          style={{ left, width: TILE_W }}
          onClick={() => useBook.getState().goToSpread(COVER_INDEX)}
        >
          <div className="td-strip__cover" style={{ height: SPREAD_H * THUMB_ZOOM }} aria-hidden="true">
            <Icon name="image" size="sm" />
          </div>
          <span className="td-strip__label" aria-hidden="true">
            {editorText.cover}
          </span>
        </div>
      );
    }
    const spread = item - 1;
    const s = book.spreads[spread]!;
    const { left: l, right: r } = spreadPages(book, spread);
    const current = spread === index;
    const classes = [
      "td-strip__tile",
      current && "td-strip__tile--current",
      drag?.over === spread && drag.from !== spread && "td-strip__tile--drop",
      drag?.dragging === true && drag.from === spread && "td-strip__tile--dragging",
    ]
      .filter(Boolean)
      .join(" ");
    return (
      <div
        key={s.id}
        id={tileId(item)}
        role="option"
        aria-selected={current}
        aria-label={editorText.tileName(pagesName(l, r), s.locked)}
        aria-setsize={items}
        aria-posinset={item + 1}
        className={classes}
        style={{ left, width: TILE_W }}
        onClick={() => {
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          useBook.getState().goToSpread(spread);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          useBook.getState().goToSpread(spread);
          openMenu({ x: e.clientX, y: e.clientY }, spread);
        }}
        onPointerDown={onPointerDown(spread)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setDrag(null)}
        onLostPointerCapture={() => setDrag(null)}
      >
        <SpreadThumb book={book} index={spread} ctx={ctx} byId={byId} />
        <span className="td-strip__label td-num" aria-hidden="true">
          {s.locked && <Icon name="lock" size="sm" />}
          {pagesShort(l, r)}
        </span>
      </div>
    );
  });

  return (
    <div className="td-strip">
      <div
        ref={list}
        role="listbox"
        aria-label={editorText.stripList}
        aria-orientation="horizontal"
        aria-activedescendant={tileId(currentItem)}
        tabIndex={0}
        className="td-strip__list"
        onKeyDown={onKeyDown}
        onScroll={(e) => setScroll(e.currentTarget.scrollLeft)}
      >
        <div ref={track} className="td-strip__track" style={{ width: 2 * STRIP_PAD + items * STRIP_SLOT }}>
          {tiles}
        </div>
      </div>
      <div className="td-strip__tools">
        {index !== COVER_INDEX && <MenuButton label={editorText.stripMenu} icon="more" entries={pageMenu(book, index)} />}
      </div>
      {menu !== null && (
        <Menu
          label={editorText.stripMenu}
          at={menu.at}
          entries={pageMenu(book, menu.index)}
          returnFocus={menu.from}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
