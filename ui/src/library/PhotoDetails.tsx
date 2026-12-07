import type { PhotoRecord } from "../api";
import { Button, MiddleEllipsis } from "../controls";
import { libraryText, takenText } from "../text/library";

interface PhotoDetailsProps {
  photo: PhotoRecord;
  places: { pages: number[]; cover: boolean };
  missing: boolean;
  onToggleFavourite(): void;
  onRemove(): void;
  onReadAgain(): void;
}

/** One row of the details: a label and a value people may copy. */
function Row({ label, children }: { label: string; children: string }) {
  return (
    <div className="td-details__row">
      <dt className="td-details__label">{label}</dt>
      <dd className="td-details__value td-selectable">{children}</dd>
    </div>
  );
}

/** What is known about the one selected photo, where it is used, and what can be done to it. */
export function PhotoDetails({ photo, places, missing, onToggleFavourite, onRemove, onReadAgain }: PhotoDetailsProps) {
  const { info } = photo;
  const placed = places.pages.length > 0 || places.cover;
  const optional: [string, string][] = [
    [libraryText.title, info.title],
    [libraryText.notes, info.notes],
    [libraryText.keywords, info.keywords.join(", ")],
    [libraryText.people, info.people.join(", ")],
    [libraryText.place, info.place],
    [libraryText.altText, info.alt_text],
  ];
  return (
    <section className="td-details" aria-label={libraryText.details}>
      <h2 className="td-details__name">
        <MiddleEllipsis text={photo.file_name} />
      </h2>
      {missing && <p className="td-details__missing">{libraryText.missing}</p>}
      <dl className="td-details__list">
        <Row label={libraryText.date}>{takenText(photo.taken) ?? libraryText.noDate}</Row>
        <Row label={libraryText.size}>{libraryText.pixels(photo.width, photo.height)}</Row>
        {optional
          .filter(([, value]) => value.trim() !== "")
          .map(([label, value]) => (
            <Row key={label} label={label}>
              {value}
            </Row>
          ))}
        <Row label={libraryText.used}>
          {placed ? libraryText.usedOn(places.pages, places.cover) : libraryText.notPlacedYet}
        </Row>
      </dl>
      <div className="td-details__actions">
        <Button
          size="sm"
          icon={photo.favourite ? "star-filled" : "star"}
          aria-pressed={photo.favourite}
          aria-keyshortcuts="S"
          onClick={onToggleFavourite}
        >
          {libraryText.favourite}
        </Button>
        <Button size="sm" icon="rescan" onClick={onReadAgain}>
          {libraryText.readAgain}
        </Button>
        <Button size="sm" icon="trash" danger aria-keyshortcuts="Delete" onClick={onRemove}>
          {libraryText.remove}
        </Button>
      </div>
    </section>
  );
}
