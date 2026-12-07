import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { setBookTitle } from "../book/cover";
import { retrySave, useBook } from "../book/store";
import {
  Button,
  Dialog,
  IconButton,
  MenuButton,
  showToast,
  Splitter,
  TextField,
  type MenuEntry,
} from "../controls";
import { Icon } from "../icons";
import { BookSettingsDialog } from "../editor/BookSettingsDialog";
import { openBookSettings, useBookSettings } from "../editor/bookSettingsState";
import { ChecksButton } from "../editor/ChecksPanel";
import { useChecks, useChecksWatcher } from "../editor/checksState";
import { useDraftPanel } from "../editor/draftState";
import { ExportDialog } from "../editor/ExportDialog";
import { PageStrip } from "../editor/PageStrip";
import { PreviewButton } from "../editor/Preview";
import { SidePanel } from "../editor/SidePanel";
import { Stage } from "../editor/Stage";
import { Library } from "../library/Library";
import { pastePhotos } from "../library/adding";
import { MissingBanner } from "../library/MissingBanner";
import { watchMissingOnFocus } from "../library/missing";
import { appText } from "../text/app";
import { editorText } from "../text/editor";
import { exportDialogText } from "../text/export";
import { bookText, problemReason } from "../text/book";
import { editsText, overlayOpen, typing } from "./overlay";
import { closeBook, saveCopy } from "./session";
import { appMenuEntries, openSettings } from "./appMenu";
import { applyTheme, useThemeSetting, type ThemeSetting } from "./theme";
import { UpdateBanner } from "./UpdateBanner";
import "./BookWindow.css";

// At the 960 px narrowest window, both at their widest still leave the pages 188 px.
const LIBRARY = { initial: 280, min: 220, max: 400 };
const SIDE = { initial: 280, min: 220, max: 360 };

/** A saved width, kept inside the column's limits; the default when there is none. */
function within(saved: number | null, limits: { initial: number; min: number; max: number }): number {
  return saved === null ? limits.initial : Math.min(limits.max, Math.max(limits.min, saved));
}

/** "Saved", "Saving…", or why the last save failed with Try again. */
function SaveState() {
  const state = useBook((s) => s.saveState);
  const error = useBook((s) => s.saveError);
  const failed = state === "failed";
  return (
    <div className={failed ? "td-save td-save--failed" : "td-save"}>
      <span role="status" className="td-save__text">
        {failed && <Icon name="alert" size="sm" />}
        {failed ? bookText.couldNotSave(problemReason(error)) : state === "saved" ? bookText.saved : bookText.saving}
      </span>
      {failed && (
        <Button size="sm" onClick={() => void retrySave()}>
          {bookText.tryAgain}
        </Button>
      )}
    </div>
  );
}

function RenameDialog({ title, onClose }: { title: string; onClose: () => void }) {
  const [name, setName] = useState(title);
  const trimmed = name.trim();
  const rename = () => {
    if (trimmed === "") return;
    if (trimmed !== title) useBook.getState().change(bookText.renameButton, (d) => setBookTitle(d, "title", trimmed));
    onClose();
  };
  return (
    <Dialog
      open
      title={bookText.renameTitle}
      onClose={onClose}
      dirty={name !== title}
      actions={
        <>
          <Button onClick={onClose}>{bookText.cancel}</Button>
          <Button
            kind="primary"
            disabledReason={trimmed === "" ? bookText.needsName : undefined}
            onClick={rename}
          >
            {bookText.renameButton}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          rename();
        }}
      >
        <TextField label={bookText.renameField} value={name} onChange={setName} autoComplete="off" spellCheck={false} />
      </form>
    </Dialog>
  );
}

/** Remembered column widths, read once from the settings and saved after a move. */
function useColumns() {
  const [library, setLibrary] = useState(LIBRARY.initial);
  const [side, setSide] = useState(SIDE.initial);
  const widths = useRef({ library, side });
  useEffect(() => {
    let live = true;
    void api.settings
      .get()
      .then((s) => {
        if (!live) return;
        widths.current = { library: within(s.library_width, LIBRARY), side: within(s.side_width, SIDE) };
        setLibrary(widths.current.library);
        setSide(widths.current.side);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const save = (next: { library?: number; side?: number }) => {
    widths.current = { ...widths.current, ...next };
    void api.settings.setColumns(widths.current.library, widths.current.side).catch(() => {});
  };
  return { library, side, setLibrary, setSide, save };
}

/**
 * The open book: the top bar with its title, save state, undo and menu, and
 * three columns parted by splitters: the library, the pages, the side panel.
 */
export function BookWindow() {
  const title = useBook((s) => s.book?.title ?? "");
  const canUndo = useBook((s) => s.canUndo);
  const canRedo = useBook((s) => s.canRedo);
  const guides = useBook((s) => s.view.guides);
  const draftOpen = useDraftPanel((s) => s.open);
  const [renaming, setRenaming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const theme = useThemeSetting();
  const columns = useColumns();
  const regions = useRef<(HTMLElement | null)[]>([]);

  // Keys for the whole window: undo, redo, paste, G for the guides and F6 between the regions.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || overlayOpen()) return;
      if (e.key === "F6") {
        e.preventDefault();
        const list = regions.current.filter((r): r is HTMLElement => r !== null);
        const at = list.findIndex((r) => r.contains(document.activeElement));
        const step = e.shiftKey ? -1 : 1;
        const next = list[at < 0 ? (e.shiftKey ? list.length - 1 : 0) : (at + step + list.length) % list.length];
        if (next === undefined) return;
        // The library's grid takes the keys; elsewhere the region itself does.
        const target = next.querySelector<HTMLElement>("[role='listbox']") ?? next;
        target.focus();
        return;
      }
      // Ctrl+Z belongs to a text field, which undoes its own typing; a slider, checkbox or button has none.
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (typing(e.target) && !(mod && !editsText(e.target))) return;
      if ((e.key === "g" || e.key === "G") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        const state = useBook.getState();
        state.setGuides(!state.view.guides);
        return;
      }
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === "z" && !e.shiftKey) useBook.getState().undo();
      else if (key === "y" || (key === "z" && e.shiftKey)) useBook.getState().redo();
      else if (key === "v" && !e.shiftKey) void pastePhotos();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The files may have moved while another program had the focus.
  useEffect(() => watchMissingOnFocus(), []);
  // Another book opens on its Book panel.
  useEffect(() => () => useDraftPanel.getState().hide(), []);
  useEffect(() => () => useChecks.getState().hide(), []);
  useEffect(() => () => useBookSettings.setState({ open: false }), []);
  // The print checks, worked out again after each change.
  useChecksWatcher();

  const copy = async () => {
    const to = await api.pickNewBook(bookText.copySuggestion(title));
    if (to === null) return;
    // A failed check counts as taken: never write over a file unasked.
    const exists = await api.filesExist([to]).then(
      ([found]) => found === true,
      () => null,
    );
    if (exists !== false) {
      showToast({ kind: "error", message: exists === null ? bookText.couldNotCheck(to) : bookText.copyTaken(to) });
      return;
    }
    try {
      await saveCopy(to);
      showToast({ kind: "success", message: bookText.copied(to) });
    } catch (error) {
      showToast({ kind: "error", message: bookText.couldNotCopy(problemReason(error)) });
    }
  };

  const chooseTheme = (setting: ThemeSetting) => void applyTheme(setting, api);
  const themes: [ThemeSetting, string][] = [
    ["system", appText.themeSystem],
    ["dark", appText.themeDark],
    ["light", appText.themeLight],
  ];
  const menu: MenuEntry[] = [
    { id: "copy", label: bookText.saveCopy, icon: "copy", onSelect: () => void copy() },
    { id: "rename", label: bookText.rename, icon: "pencil", onSelect: () => setRenaming(true) },
    { id: "book-settings", label: editorText.bookSettingsButton, icon: "sliders", onSelect: openBookSettings },
    "separator",
    {
      id: "theme",
      label: bookText.theme,
      submenu: themes.map(([value, label]) => ({
        id: `theme-${value}`,
        label,
        checked: theme === value,
        onSelect: () => chooseTheme(value),
      })),
    },
    "separator",
    { id: "close", label: bookText.closeBook, icon: "close-album", onSelect: () => void closeBook() },
    "separator",
    ...appMenuEntries(),
  ];

  return (
    <div className="td-book">
      <header
        className="td-book__bar"
        tabIndex={-1}
        ref={(el) => {
          regions.current[4] = el;
        }}
      >
        <span className="td-book__app">{bookText.appName}</span>
        <h1 className="td-book__title">{title}</h1>
        <SaveState />
        <div className="td-book__tools">
          <IconButton
            icon="grid"
            label={editorText.guides}
            shortcut="G"
            pressed={guides}
            onClick={() => useBook.getState().setGuides(!guides)}
          />
          <IconButton
            icon="undo"
            label={bookText.undo}
            shortcut="Ctrl+Z"
            disabledReason={canUndo ? undefined : bookText.nothingToUndo}
            onClick={() => useBook.getState().undo()}
          />
          <IconButton
            icon="redo"
            label={bookText.redo}
            shortcut="Ctrl+Y"
            disabledReason={canRedo ? undefined : bookText.nothingToRedo}
            onClick={() => useBook.getState().redo()}
          />
          <Button size="sm" icon="sliders" onClick={openBookSettings}>
            {editorText.bookSettings}
          </Button>
          <Button
            size="sm"
            aria-pressed={draftOpen}
            onClick={() => {
              if (draftOpen) {
                useDraftPanel.getState().hide();
                return;
              }
              useBook.getState().selectItems([]);
              useChecks.getState().hide();
              useDraftPanel.getState().show();
            }}
          >
            {editorText.draftButton}
          </Button>
          <PreviewButton />
          <ChecksButton />
          <Button kind="primary" size="sm" onClick={() => setExporting(true)}>
            {exportDialogText.button}
          </Button>
          <IconButton icon="settings" label={appText.settings} onClick={openSettings} />
          <MenuButton label={bookText.menu} icon="more" entries={menu} />
        </div>
      </header>
      <UpdateBanner />
      <MissingBanner />
      <div className="td-book__columns">
        <section
          className="td-book__library"
          aria-label={bookText.library}
          tabIndex={-1}
          ref={(el) => {
            regions.current[0] = el;
          }}
        >
          <div className="td-book__column" style={{ width: columns.library }}>
            <Library width={columns.library} />
          </div>
          <Splitter
            label={bookText.resizeLibrary}
            value={columns.library}
            min={LIBRARY.min}
            max={LIBRARY.max}
            dir={1}
            reset={LIBRARY.initial}
            onMove={columns.setLibrary}
            onSave={(library) => columns.save({ library })}
          />
        </section>
        <div className="td-book__middle">
          <main
            className="td-book__stage"
            aria-label={bookText.stage}
            tabIndex={-1}
            ref={(el) => {
              regions.current[1] = el;
            }}
          >
            <Stage />
          </main>
          <nav
            className="td-book__strip"
            aria-label={editorText.strip}
            tabIndex={-1}
            ref={(el) => {
              regions.current[2] = el;
            }}
          >
            <PageStrip />
          </nav>
        </div>
        <aside
          className="td-book__side"
          aria-label={bookText.sidePanel}
          tabIndex={-1}
          ref={(el) => {
            regions.current[3] = el;
          }}
        >
          <Splitter
            label={bookText.resizeSide}
            value={columns.side}
            min={SIDE.min}
            max={SIDE.max}
            dir={-1}
            reset={SIDE.initial}
            onMove={columns.setSide}
            onSave={(side) => columns.save({ side })}
          />
          <div className="td-book__column" style={{ width: columns.side }}>
            <SidePanel />
          </div>
        </aside>
      </div>
      {renaming && <RenameDialog title={title} onClose={() => setRenaming(false)} />}
      <ExportDialog open={exporting} onClose={() => setExporting(false)} />
      <BookSettingsDialog />
    </div>
  );
}
