import { visibleMissing } from "../book/library";
import { useBook } from "../book/store";
import { Banner, Button } from "../controls";
import { libraryText } from "../text/library";
import { findMissingPhotos } from "./missing";

/** A warning above the columns while any photo's file can't be found, with the way to look for them. */
export function MissingBanner() {
  const library = useBook((s) => s.library);
  const book = useBook((s) => s.book);
  const missing = useBook((s) => s.missing);
  const count = visibleMissing({ library, book, missing }).length;
  if (count === 0) return null;
  return (
    <Banner
      tone="warn"
      actions={
        <Button size="sm" onClick={() => void findMissingPhotos()}>
          {libraryText.findPhotos}
        </Button>
      }
    >
      {libraryText.cantFind(count)}
    </Banner>
  );
}
