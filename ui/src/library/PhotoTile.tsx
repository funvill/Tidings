import { memo, useState, type MouseEvent, type PointerEvent } from "react";
import { thumbUrl, type PhotoRecord } from "../api";
import { Icon } from "../icons";
import { libraryText } from "../text/library";
import { noteThumbFailure, THUMB_TRIES, thumbFailures } from "./thumbnails";

/** The element id of a photo's tile, for the grid's active descendant. */
export function tileId(photoId: string): string {
  return `td-tile-${photoId}`;
}

interface PhotoTileProps {
  photo: PhotoRecord;
  index: number;
  total: number;
  x: number;
  y: number;
  side: number;
  selected: boolean;
  current: boolean;
  missing: boolean;
  /** How many frames hold it. */
  uses: number;
  onClick: (id: string, event: MouseEvent) => void;
  /** A press that may become a drag of the photo onto the pages. */
  onPointerDown?: (id: string, event: PointerEvent) => void;
}

/**
 * One square of the library: the thumbnail, a gold star for a favourite, a
 * count when it is used more than once, and Missing when its file is gone.
 * Selection is an even blue outline inside the tile.
 */
export const PhotoTile = memo(function PhotoTile({
  photo,
  index,
  total,
  x,
  y,
  side,
  selected,
  current,
  missing,
  uses,
  onClick,
  onPointerDown,
}: PhotoTileProps) {
  // The address that failed while this tile was drawn; drawn again, it asks once more.
  const [failedHere, setFailedHere] = useState<string | null>(null);
  const url = thumbUrl(photo.id, photo.modified);
  const broken = missing || failedHere === url || thumbFailures(url) >= THUMB_TRIES;
  const classes = ["td-tile", selected && "td-tile--selected", current && "td-tile--current"].filter(Boolean).join(" ");

  return (
    <div
      role="option"
      id={tileId(photo.id)}
      aria-selected={selected}
      aria-label={libraryText.tileName(photo.file_name, photo.favourite, missing, uses)}
      aria-setsize={total}
      aria-posinset={index + 1}
      className={classes}
      style={{ width: side, height: side, transform: `translate(${x}px, ${y}px)` }}
      onClick={(e) => onClick(photo.id, e)}
      onPointerDown={onPointerDown === undefined ? undefined : (e) => onPointerDown(photo.id, e)}
    >
      {broken ? (
        <div className="td-tile__placeholder" aria-hidden="true">
          <Icon name="image" />
          <span className="td-tile__name">{photo.file_name}</span>
        </div>
      ) : (
        <img
          className="td-tile__picture"
          src={url}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          onError={() => {
            noteThumbFailure(url);
            setFailedHere(url);
          }}
        />
      )}
      {missing && (
        <span className="td-tile__corner td-tile__corner--top-left" aria-hidden="true">
          <span className="td-tile__badge td-tile__badge--missing">
            <Icon name="alert" size="sm" />
            {libraryText.missing}
          </span>
        </span>
      )}
      {uses > 1 && (
        <span className="td-tile__corner td-tile__corner--top-right" aria-hidden="true">
          <span className="td-tile__badge td-num">{libraryText.usedTimes(uses)}</span>
        </span>
      )}
      {photo.favourite && (
        <span className="td-tile__corner td-tile__corner--bottom-right" aria-hidden="true">
          <span className="td-tile__badge td-tile__badge--star">
            <Icon name="star-filled" size="sm" />
          </span>
        </span>
      )}
      <span className="td-tile__outline" aria-hidden="true" />
    </div>
  );
});
