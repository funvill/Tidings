import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { controlsText } from "../text/controls";
import { IconButton } from "./Button";
import { focusableIn } from "./focus";
import { layerRoot } from "./layers";
import { keepTabInside, useModalFocus } from "./modal";
import "./Dialog.css";

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** The row of buttons at the bottom right, primary last. */
  actions?: ReactNode;
  size?: "sm" | "wide" | "xl";
  /** Only asks to confirm a deletion: an alert dialog. */
  alert?: boolean;
  /** Holds unsaved input: a click on the backdrop does not close it. */
  dirty?: boolean;
}

/**
 * A modal dialog in the layer root. Focus starts on the button marked
 * `data-autofocus` (the safest one), else on its first control. It keeps focus inside, makes the rest
 * of the page inert, closes on Escape, its x, or a click on the backdrop
 * (unless it holds unsaved input), and returns focus to what opened it.
 * the visual design guide, "Dialogs" and "Accessibility baseline".
 */
export function Dialog(props: DialogProps) {
  if (!props.open) return null;
  return createPortal(<OpenDialog {...props} />, layerRoot());
}

function OpenDialog({ title, onClose, children, actions, size = "sm", alert = false, dirty = false }: DialogProps) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const pressedOnBackdrop = useRef(false);

  // The safest button, when the dialog marks one with `data-autofocus`;
  // else the first control of the body, else of the box.
  useModalFocus(
    box,
    (el) => el.querySelector<HTMLElement>("[data-autofocus]") ?? (body.current && focusableIn(body.current)[0]) ?? focusableIn(el)[0],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
      return;
    }
    keepTabInside(e, box.current);
  };

  return (
    <div className="td-dialog-layer">
      <div
        className="td-dialog-backdrop"
        onPointerDown={(e) => {
          pressedOnBackdrop.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          const onBackdrop = e.target === e.currentTarget && pressedOnBackdrop.current;
          pressedOnBackdrop.current = false;
          if (!onBackdrop) return;
          // With unsaved input it stays open, and keeps focus for Escape.
          if (dirty) box.current?.focus();
          else onClose();
        }}
      />
      <div
        ref={box}
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`td-dialog td-dialog--${size}`}
        onKeyDown={onKeyDown}
      >
        <header className="td-dialog__header">
          <h2 id={titleId} className="td-dialog__title">
            {title}
          </h2>
          <IconButton icon="x" label={controlsText.close} onClick={onClose} />
        </header>
        <div ref={body} className="td-dialog__body">
          {children}
        </div>
        {actions !== undefined && <footer className="td-dialog__actions">{actions}</footer>}
      </div>
    </div>
  );
}
