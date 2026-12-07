// The characters each book font can draw, asked of the shell once and kept,
// so the editor can mark text the book cannot print as it is typed. If the
// shell can't say (an error or an empty list), coverage is unknown and
// nothing is marked.

import { useEffect, useState } from "react";
import { api } from "../api";
import { unsupportedChars } from "../book/textLayout";

export type Coverage = ReadonlyMap<string, Array<[number, number]>>;

let asking: Promise<Coverage | null> | null = null;
let known: Coverage | null = null;

/** The coverage by family, asked once; null when unknown. */
export function fontCoverage(): Promise<Coverage | null> {
  asking ??= api.fontCoverage().then(
    (list) => {
      known = list.length === 0 ? null : new Map(list.map((c) => [c.family, c.ranges]));
      return known;
    },
    () => null,
  );
  return asking;
}

/** Forgets the coverage; for tests. */
export function resetCoverage(): void {
  asking = null;
  known = null;
}

/** The coverage once the shell has said, else null. */
export function useCoverage(): Coverage | null {
  const [coverage, setCoverage] = useState<Coverage | null>(known);
  useEffect(() => {
    let live = true;
    void fontCoverage().then((c) => {
      if (live) setCoverage(c);
    });
    return () => {
      live = false;
    };
  }, []);
  return coverage;
}

/** The characters of `text` the family can't draw; none when coverage is unknown. */
export function missingChars(text: string, family: string, coverage: Coverage | null): string[] {
  const ranges = coverage?.get(family);
  return ranges === undefined ? [] : unsupportedChars(text, ranges);
}
