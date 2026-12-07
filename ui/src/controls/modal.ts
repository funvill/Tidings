// What every modal layer does with the focus: the rest of the page inert
// while it is open, the focus put inside it, kept inside it by Tab, and
// given back when it goes. Dialog and Preview share it.

import { useEffect, type KeyboardEvent, type RefObject } from "react";
import { focusableIn } from "./focus";
import { layerRoot } from "./layers";

/**
 * While mounted: everything but the layer root is inert, the focus goes to
 * what `first` picks (else the box itself), and on unmount the inert marks
 * come off and the focus goes to what `returnTo` gives, else back to what
 * had it before.
 */
export function useModalFocus(
  box: RefObject<HTMLElement | null>,
  first: (box: HTMLElement) => HTMLElement | null | undefined = (el) => focusableIn(el)[0],
  returnTo?: () => HTMLElement | null | undefined,
): void {
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = layerRoot();
    const madeInert = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== root && !el.hasAttribute("inert"),
    );
    for (const el of madeInert) el.setAttribute("inert", "");
    const el = box.current;
    ((el && first(el)) ?? el)?.focus();
    return () => {
      for (const el of madeInert) el.removeAttribute("inert");
      (returnTo?.() ?? opener)?.focus();
    };
    // Once, when the layer opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/** Tab and Shift+Tab go round the controls inside `box` and never leave it. */
export function keepTabInside(e: KeyboardEvent<HTMLElement>, box: HTMLElement | null): void {
  if (e.key !== "Tab" || box === null) return;
  const items = focusableIn(box);
  const first = items[0];
  const last = items[items.length - 1];
  if (first === undefined || last === undefined) return;
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}
