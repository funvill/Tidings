import type { ReactNode } from "react";
import "./EmptyState.css";

interface EmptyStateProps {
  heading: string;
  /** One sentence under the heading. */
  children?: ReactNode;
  /** At most one button. */
  action?: ReactNode;
}

/** A centred block for a place with nothing to show. docs/09-visual-design.md, "Empty states". */
export function EmptyState({ heading, children, action }: EmptyStateProps) {
  return (
    <div className="td-empty">
      <h2 className="td-empty__heading">{heading}</h2>
      {children !== undefined && <p className="td-empty__text">{children}</p>}
      {action}
    </div>
  );
}
