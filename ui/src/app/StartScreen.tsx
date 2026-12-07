import { useEffect, useId, useState } from "react";
import { api } from "../api";
import { Button, EmptyState, IconButton, MenuButton, MiddleEllipsis, Segmented, type SegmentOption } from "../controls";
import { Icon } from "../icons";
import { appText } from "../text/app";
import { bookName, bookText, folderOf } from "../text/book";
import { exportText } from "../text/export";
import { NewBookDialog } from "./NewBookDialog";
import { openBook } from "./session";
import { applyTheme, useThemeSetting, type ThemeSetting } from "./theme";
import { TestBookDialog } from "./TestBookDialog";
import { appMenuEntries, openSettings, useSettingsOpen } from "./appMenu";
import { UpdateBanner } from "./UpdateBanner";
import "./StartScreen.css";

const themeOptions: SegmentOption[] = [
  { value: "system", label: appText.themeSystem },
  { value: "dark", label: appText.themeDark },
  { value: "light", label: appText.themeLight },
];

interface RecentBook {
  path: string;
  /** False when the file is not where it was; null until checked. */
  found: boolean | null;
}

/** The books in the settings' recent list, each checked for being there; read again when Settings closes. */
function useRecentBooks(): [RecentBook[] | null, (path: string) => void] {
  const [books, setBooks] = useState<RecentBook[] | null>(null);
  const settingsOpen = useSettingsOpen((s) => s.open);

  useEffect(() => {
    let live = true;
    void (async () => {
      let paths: string[] = [];
      try {
        paths = (await api.settings.get()).recent_books;
      } catch {
        // No list: the start screen shows none.
      }
      if (!live) return;
      setBooks(paths.map((path) => ({ path, found: null })));
      if (paths.length === 0) return;
      const found = await api.filesExist(paths).catch(() => paths.map(() => true));
      if (live) setBooks(paths.map((path, i) => ({ path, found: found[i] ?? true })));
    })();
    return () => {
      live = false;
    };
  }, [settingsOpen]);

  const forget = (path: string) => {
    setBooks((list) => list?.filter((b) => b.path !== path) ?? null);
    void api.settings.forgetRecent(path).catch(() => {});
  };
  return [books, forget];
}

/** What shows when no book is open: recent books, New book and Open…, and the theme. */
export function StartScreen() {
  const theme = useThemeSetting();
  const [testBookOpen, setTestBookOpen] = useState(false);
  const [newBookOpen, setNewBookOpen] = useState(false);
  const [recent, forget] = useRecentBooks();
  const listId = useId();

  const choose = (value: string) => void applyTheme(value as ThemeSetting, api);

  const pickAndOpen = async () => {
    const path = await api.pickBook();
    if (path !== null) await openBook(path);
  };

  return (
    <div className="td-start">
      <header className="td-start__bar">
        <h1 className="td-start__name">{appText.name}</h1>
        <div className="td-start__tools">
          <Segmented label={appText.themeLabel} value={theme} options={themeOptions} onChange={choose} />
          <IconButton icon="settings" label={appText.settings} onClick={openSettings} />
          <MenuButton
            label={bookText.more}
            icon="more"
            entries={[
              { id: "test-book", label: exportText.startButton, onSelect: () => setTestBookOpen(true) },
              "separator",
              ...appMenuEntries(),
            ]}
          />
        </div>
      </header>
      <UpdateBanner />
      <main className="td-start__body">
        <div className="td-start__column">
          <EmptyState
            heading={appText.startHeading}
            action={
              <div className="td-start__actions">
                <Button kind="primary" icon="plus" onClick={() => setNewBookOpen(true)}>
                  {bookText.newBook}
                </Button>
                <Button icon="folder" onClick={() => void pickAndOpen()}>
                  {bookText.open}
                </Button>
              </div>
            }
          >
            {recent !== null && recent.length === 0 ? appText.startHint : undefined}
          </EmptyState>
          {recent !== null && recent.length > 0 && (
            <section className="td-recent" aria-labelledby={listId}>
              <h2 id={listId} className="td-caps td-recent__heading">
                {bookText.recentHeading}
              </h2>
              <ul className="td-recent__list" aria-labelledby={listId}>
                {recent.map((book) => (
                  <RecentRow key={book.path} book={book} onForget={() => forget(book.path)} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </main>
      <NewBookDialog open={newBookOpen} onClose={() => setNewBookOpen(false)} />
      <TestBookDialog open={testBookOpen} api={api} onClose={() => setTestBookOpen(false)} />
    </div>
  );
}

function RecentRow({ book, onForget }: { book: RecentBook; onForget: () => void }) {
  const name = bookName(book.path);
  const folder = folderOf(book.path);
  if (book.found === false) {
    return (
      <li className="td-recent__item td-recent__item--gone">
        <span className="td-recent__text">
          <span className="td-recent__name">{name}</span>
          <span className="td-recent__folder">
            <MiddleEllipsis text={folder} />
          </span>
        </span>
        <span className="td-recent__missing">
          <Icon name="alert" size="sm" />
          {bookText.notFound}
        </span>
        <Button size="sm" onClick={onForget}>
          {bookText.removeFromList}
        </Button>
      </li>
    );
  }
  return (
    <li className="td-recent__item">
      <button
        type="button"
        className="td-recent__open"
        aria-label={bookText.openRecent(name, folder)}
        onClick={() => void openBook(book.path)}
      >
        <Icon name="image" />
        <span className="td-recent__text">
          <span className="td-recent__name">{name}</span>
          <span className="td-recent__folder">
            <MiddleEllipsis text={folder} />
          </span>
        </span>
      </button>
    </li>
  );
}
