import { memo, useState } from "react";
import { previewUrl, thumbUrl, type PhotoRecord } from "../api";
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
  /** Whether a picture that fails to load says so in words (the strip's tiles are too small). */
  sayFailure?: boolean;
}

const preview = (p: PhotoRecord) => previewUrl(p.id, p.modified);

/**
 * What a frame prints: its border fill, then its photo in a window cut to
 * the printed rect, the whole picture placed behind it by the crop. Drawn in
 * spread space; no interaction here.
 *
 * A preview shows the small thumbnail, usually made already, as its
 * background until the preview itself has loaded and covers it. A picture
 * given by `url` (the strip's thumbnails) loads only when it comes near the
 * view.
 */
export const FramePicture = memo(function FramePicture({ drawing, photo, zoom, url, sayFailure = true }: FramePictureProps) {
  const [failed, setFailed] = useState<string | null>(null);
  const shown = drawing.photo;
  const src = photo === undefined ? null : (url ?? preview)(photo);
  const behind = url === undefined && photo !== undefined ? `url("${thumbUrl(photo.id, photo.modified)}")` : undefined;
  return (
    <>
      {drawing.border !== null && (
        <div className="td-frame-border" style={{ ...placeAt(drawing.border.rect, zoom), background: drawing.border.color }} />
      )}
      {shown !== null && src !== null && failed !== src && (
        <div className="td-frame-photo" style={placeAt(shown.rect, zoom)}>
          <img
            // A new photo gets a new element, so its thumbnail shows at once
            // instead of the old photo staying until the new preview loads.
            key={src}
            src={src}
            alt=""
            draggable={false}
            decoding="async"
            loading={url === undefined ? undefined : "lazy"}
            style={{
              left: px(-shown.crop.x * (shown.rect.w / shown.crop.w), zoom),
              top: px(-shown.crop.y * (shown.rect.h / shown.crop.h), zoom),
              width: px(shown.rect.w / shown.crop.w, zoom),
              height: px(shown.rect.h / shown.crop.h, zoom),
              ...(behind === undefined ? {} : { backgroundImage: behind, backgroundSize: "100% 100%" }),
            }}
            onError={() => setFailed(src)}
          />
        </div>
      )}
      {shown !== null && src !== null && failed === src && sayFailure && (
        <div className="td-frame-photo td-frame-photo--failed" style={placeAt(shown.rect, zoom)}>
          <span className="td-frame__mark">
            <Icon name="image" />
            <span>{editorText.cantShow}</span>
          </span>
        </div>
      )}
    </>
  );
});

interface FrameViewProps {
  drawing: FrameDrawing;
  photo: PhotoRecord | undefined;
  zoom: number;
  /** Clipped away (over the inside cover): kept out of the accessibility tree. */
  hidden?: boolean;
  /** Selected: an even ring inside it. */
  selected?: boolean;
}

/** Under this width on screen, the Low resolution badge shows only its icon. */
const BADGE_WORDS_MIN_PX = 140;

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
 * with its DPI. The picture itself is FramePicture, drawn underneath. A
 * photo frame has a small handle (`data-photo-handle`) in its corner to drag
 * the photo to another frame or to the paper.
 */
export const FrameView = memo(function FrameView({ drawing, photo, zoom, hidden = false, selected = false }: FrameViewProps) {
  // Rounded down, so a photo just under the line never reads "150 DPI".
  const low = drawing.dpi !== null && drawing.dpi < LOW_DPI_WARN ? Math.floor(drawing.dpi) : null;
  const words = drawing.rect.w * zoom >= BADGE_WORDS_MIN_PX;
  const r = drawing.rect;
  const body = drawing.body;
  return (
    <div
      className={`td-frame td-frame--${drawing.state}${selected ? " td-frame--selected" : ""}`}
      data-frame-id={drawing.id}
      data-state={drawing.state}
      role={hidden ? undefined : "img"}
      aria-label={hidden ? undefined : frameName(drawing, photo, low)}
      aria-hidden={hidden || undefined}
      style={placeAt(r, zoom)}
    >
      {drawing.state !== "photo" && (
        <div className="td-frame__fill" style={placeAt(body, zoom, r)}>
          {drawing.state === "empty" ? (
            <span className="td-frame__mark">
              <Icon name="image" />
              <span>{editorText.empty}</span>
            </span>
          ) : (
            <span className="td-frame__mark">
              <Icon name="alert" />
              <span>{editorText.missing}</span>
              <span className="td-frame__file">{photo?.file_name}</span>
            </span>
          )}
        </div>
      )}
      {low !== null && (
        <span className="td-badge td-frame__badge" title={`${editorText.lowResolution}, ${editorText.dpi(low)}`}>
          <Icon name="warning" size="sm" />
          {words && <span>{editorText.lowResolution}</span>}
          {words && <span className="td-num">{editorText.dpi(low)}</span>}
        </span>
      )}
      {drawing.state === "photo" && (
        // The handle to drag the photo by, in the frame's corner inside the trim.
        <span
          className="td-frame__grip"
          data-photo-handle=""
          title={editorText.movePhotoHandle}
          style={{ left: px(Math.max(0, -r.x), zoom), top: px(Math.max(0, -r.y), zoom) }}
        >
          <Icon name="swap" size="sm" />
        </span>
      )}
    </div>
  );
});
