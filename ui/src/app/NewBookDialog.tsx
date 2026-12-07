import { useState } from "react";
import { api } from "../api";
import type { Paper } from "../book/blurb";
import { Banner, Button, Dialog, MiddleEllipsis, SelectField, TextField, type SelectOption } from "../controls";
import { Icon } from "../icons";
import { bookText, fileName, paperLabels, problemReason } from "../text/book";
import { openBookSettings } from "../editor/bookSettingsState";
import { createBook } from "./session";
import "./NewBookDialog.css";

const paperOptions: SelectOption[] = (Object.keys(paperLabels) as Paper[]).map((value) => ({
  value,
  label: paperLabels[value],
}));

interface NewBookDialogProps {
  open: boolean;
  onClose: () => void;
}

/** Asks for the book's name, its paper and where to save it, then makes it. */
export function NewBookDialog(props: NewBookDialogProps) {
  // Mounted only while open, so each opening starts fresh.
  if (!props.open) return null;
  return <OpenNewBookDialog {...props} />;
}

function OpenNewBookDialog({ onClose }: NewBookDialogProps) {
  const [name, setName] = useState("");
  const [paper, setPaper] = useState<Paper>("premium-matte");
  const [path, setPath] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const title = name.trim();
  const reason = title === "" ? bookText.needsName : path === null ? bookText.needsPlace : undefined;

  const choosePlace = async () => {
    const picked = await api.pickNewBook(title === "" ? bookText.untitled : title);
    if (picked === null) return;
    // A book is never made over another file: that name is refused here, and
    // so is any name that could not be checked. The shell refuses it too.
    const exists = await api.filesExist([picked]).then(
      ([found]) => found === true,
      () => null,
    );
    if (exists !== false) {
      setTaken(exists === null ? bookText.couldNotCheck(picked) : bookText.taken(fileName(picked)));
      setPath(null);
      return;
    }
    setTaken(null);
    setPath(picked);
  };

  const make = async () => {
    if (reason !== undefined || path === null) return;
    setBusy(true);
    setProblem(null);
    try {
      // False after Keep open: the open book's last changes would not save,
      // and the person chose to keep it. This dialog stays as it was.
      // The new book opens Book settings once, for the rest of its setting up.
      if (await createBook(path, title, paper)) {
        onClose();
        openBookSettings();
      } else setBusy(false);
    } catch (error) {
      setProblem(bookText.couldNotMake(path, problemReason(error)));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={bookText.newTitle}
      onClose={onClose}
      dirty={name !== "" || path !== null}
      actions={
        <>
          <Button onClick={onClose}>{bookText.cancel}</Button>
          <Button kind="primary" busy={busy} disabledReason={reason} onClick={() => void make()}>
            {bookText.create}
          </Button>
        </>
      }
    >
      <form
        className="td-new-book"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <TextField label={bookText.nameLabel} value={name} onChange={setName} autoComplete="off" spellCheck={false} />
        <SelectField
          label={bookText.paperLabel}
          value={paper}
          options={paperOptions}
          onChange={(value) => setPaper(value as Paper)}
        />
        <div className="td-new-book__place">
          <span className="td-field__label">{bookText.placeLabel}</span>
          <div className="td-new-book__place-row">
            <span className={path === null ? "td-new-book__path td-new-book__path--none" : "td-new-book__path"}>
              {path === null ? bookText.noPlace : <MiddleEllipsis text={path} />}
            </span>
            <Button size="sm" icon="folder" onClick={() => void choosePlace()}>
              {bookText.choosePlace}
            </Button>
          </div>
          {taken !== null && (
            <p className="td-field__error" role="alert">
              <Icon name="alert" size="sm" />
              <span>{taken}</span>
            </p>
          )}
        </div>
        {problem !== null && <Banner tone="error">{problem}</Banner>}
      </form>
    </Dialog>
  );
}
