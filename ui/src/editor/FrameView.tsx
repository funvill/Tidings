import { memo, useState } from "react";
import { previewUrl, type PhotoRecord } from "../api";
import { LOW_DPI_WARN } from "../book/dpi";
import { Icon } from "../icons";
import { editorText } from "../text/editor";
import type { FrameDrawing } from "./drawing";
import { placeAt, px } from "./space";

interface FramePictureProps {
  drawing: FrameDrawing;
  photo: PhotoRecord | undefined;
  zoom: number;
  /** The address of the picture; the stage's preview unless given (the strip passes thumbnails). */
  url?: (photo: PhotoRecord) => string;
}

const preview = (p: PhotoRecord) => previewUrl(p.id, p.modified);

/**
 * What a frame prints: its border fill, then its photo in a window cut to
 * the printed rect, the whole picture placed behind it by the crop. Drawn in
 * spread space; no interaction here.
 */
export const FramePicture = memo(function FramePicture({ drawing, photo, zoom, url = preview }: FramePictureProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = drawing.photo;
  const src = photo === undefined ? null : url(photo);
  return (
    <>
      {drawing.border !== null && (
        <div className="td-frame-border" style={{ ...placeAt(drawing.border.rect, zoom), background: drawing.border.color }} />
      )}
      {shown !== null && src !== null && failed !== src && (
        <div className="td-frame-photo" style={placeAt(shown.rect, zoom)}>
          <img
            src={src}
            alt=""
            draggable={false}
            decoding="async"
            style={{
              left: px(-shown.crop.x * (shown.rect.w / shown.crop.w), zoom),
              top: px(-shown.crop.y * (shown.rect.h / shown.crop.h), zoom),
              width: px(shown.rect.w / shown.crop.w, zoom),
              height: px(shown.rect.h / shown.crop.h, zoom),
            }}
            onError={() => setFailed(src)}
          />
        </div>
      )}
    </>
  );
});

interface FrameViewProps {
  drawing: FrameDrawing;
  photo: PhotoRecord | undefined;
  zoom: number;
}

/** The frame's name for a screen reader: its photo and its marks. */
function frameName(drawing: FrameDrawing, photo: PhotoRecord | undefined, dpi: number | null): string {
  if (drawing.state === "empty" || photo === undefined) return editorText.emptyFrame;
  if (drawing.state === "missing") return editorText.missingFrame(photo.file_name);
  const name = editorText.photoFrame(photo.file_name);
  return dpi === null ? name : `${name}, ${editorText.lowFrame(dpi)}`;
}

/**
 * A frame on the spread: one element at the frame's rect carrying its id
 * (`data-frame-id`) and state (`data-state`: photo, empty or missing), for
 * the pointer to find. An empty or missing frame is a filled box with an
 * icon and a word; a photo printed under 150 DPI gets a Low resolution badge
 * with its DPI. The picture itself is FramePicture, drawn underneath.
 */
export const FrameView = memo(function FrameView({ drawing, photo, zoom }: FrameViewProps) {
  const low = drawing.dpi !== null && drawing.dpi < LOW_DPI_WARN ? Math.round(drawing.dpi) : null;
  return (
    <div
      className={`td-frame td-frame--${drawing.state}`}
      data-frame-id={drawing.id}
      data-state={drawing.state}
      role="img"
      aria-label={frameName(drawing, photo, low)}
      style={placeAt(drawing.rect, zoom)}
    >
      {drawing.state === "empty" && (
        <span className="td-frame__mark">
          <Icon name="image" />
          <span>{editorText.empty}</span>
        </span>
      )}
      {drawing.state === "missing" && (
        <span className="td-frame__mark">
          <Icon name="alert" />
          <span>{editorText.missing}</span>
          <span className="td-frame__file">{photo?.file_name}</span>
        </span>
      )}
      {low !== null && (
        <span className="td-badge td-frame__badge">
          <Icon name="warning" size="sm" />
          <span>{editorText.lowResolution}</span>
          <span className="td-num">{editorText.dpi(low)}</span>
        </span>
      )}
    </div>
  );
});
