// Where things are on the spread, for the pointer. No React or DOM here: the
// stage passes in the client rect it measured. Spread space is points with
// the origin at the left page's trim corner (see space.ts).

import { BLEED } from "./space";

export interface Point {
  x: number;
  y: number;
}

/**
 * A client (viewport) position as a point in spread space. `spreadBox` is
 * the client rect of the `.td-spread` element: it already moves as the stage
 * scrolls, and the element draws the bleed margin before the trim corner, so
 * the point is the distance from it over the zoom, less the bleed.
 */
export function clientToSpread(client: Point, spreadBox: { left: number; top: number }, zoom: number): Point {
  const z = zoom > 0 ? zoom : 1;
  return { x: (client.x - spreadBox.left) / z - BLEED, y: (client.y - spreadBox.top) / z - BLEED };
}

/** A spread point as a client position: the inverse of clientToSpread. */
export function spreadToClient(pt: Point, spreadBox: { left: number; top: number }, zoom: number): Point {
  return { x: spreadBox.left + (pt.x + BLEED) * zoom, y: spreadBox.top + (pt.y + BLEED) * zoom };
}
