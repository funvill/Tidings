import type { Check, CheckLevel } from "../book/checks";
import { Button } from "../controls";
import { Icon, type IconName } from "../icons";
import { checksText, levelCount } from "../text/checks";
import { goToCheck, reviewChecks, useChecks } from "./checksState";
import "./ChecksPanel.css";

const LEVELS: CheckLevel[] = ["error", "warning", "note"];
export const LEVEL_ICONS: Record<CheckLevel, IconName> = { error: "alert", warning: "warning", note: "info" };

/** The checks by level, in the order found. */
export function byLevel(checks: readonly Check[]): Record<CheckLevel, Check[]> {
  const out: Record<CheckLevel, Check[]> = { error: [], warning: [], note: [] };
  for (const c of checks) out[c.level].push(c);
  return out;
}

/**
 * The print checks in the side panel: errors, warnings and notes, each group
 * under its icon, word and count; each row goes to its spread (or the cover)
 * and selects its item. With no errors or warnings it says there is nothing
 * to fix. Levels differ by icon and word, with a tint and an even border.
 */
export function ChecksPanel() {
  const checks = useChecks((s) => s.checks);
  const waiting = useChecks((s) => s.waiting);
  if (checks === null) return <p className="td-panel__hint">{checksText.waiting}</p>;
  const groups = byLevel(checks);
  const clean = groups.error.length === 0 && groups.warning.length === 0;
  return (
    <div className="td-checks">
      {clean ? (
        <div className="td-checks__clean" role="status">
          <Icon name="check" size="lg" className="td-checks__clean-icon" />
          <h3 className="td-checks__clean-heading">{checksText.nothingToFix}</h3>
          {!waiting.fonts && !waiting.coverage && <p className="td-panel__hint">{checksText.nothingToFixHint}</p>}
          {waiting.fonts && <p className="td-panel__hint">{checksText.fontsWaiting}</p>}
          {waiting.coverage && <p className="td-panel__hint">{checksText.coverageWaiting}</p>}
        </div>
      ) : (
        <p className="td-panel__hint">{checksText.intro}</p>
      )}
      {LEVELS.map((level) =>
        groups[level].length === 0 ? null : (
          <section key={level} className="td-checks__group" aria-label={checksText.groupName(level, groups[level].length)}>
            <h3 className="td-checks__heading">
              <Icon name={LEVEL_ICONS[level]} size="sm" className={`td-checks__icon td-checks__icon--${level}`} />
              {checksText.groupName(level, groups[level].length)}
            </h3>
            <ul className="td-checks__list">
              {groups[level].map((check, i) => (
                <li key={`${check.code}-${check.itemId ?? ""}-${i}`}>
                  <CheckRow check={check} />
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
    </div>
  );
}

/** One check: a button that goes to it, or plain text for one about the whole book. */
function CheckRow({ check }: { check: Check }) {
  const { level } = check;
  const body = (
    <>
      <Icon name={LEVEL_ICONS[level]} size="sm" className={`td-checks__icon td-checks__icon--${level}`} />
      <span className="td-visually-hidden">{`${checksText.levelWord[level]}:`}</span>{" "}
      <span className="td-checks__text">{check.text}</span>
    </>
  );
  const className = `td-checks__row td-checks__row--${level}`;
  if (check.spreadIndex === null) return <div className={className}>{body}</div>;
  return (
    <button type="button" className={className} onClick={() => goToCheck(check)}>
      {body}
    </button>
  );
}

/**
 * The top bar's Checks button: the errors and warnings counted, each with
 * its icon and word. It opens the Checks panel in the side panel, in place
 * of the Draft, and closes it again.
 */
export function ChecksButton() {
  const checks = useChecks((s) => s.checks);
  const open = useChecks((s) => s.open);
  const groups = byLevel(checks ?? []);
  const errors = groups.error.length;
  const warnings = groups.warning.length;
  return (
    <Button
      size="sm"
      aria-pressed={open}
      aria-label={checksText.buttonName(errors, warnings)}
      onClick={() => {
        if (open) {
          useChecks.getState().hide();
          return;
        }
        reviewChecks();
      }}
    >
      <span className="td-checks__button">
        {checksText.button}
        {errors > 0 && (
          <span className="td-checks__count">
            <Icon name={LEVEL_ICONS.error} size="sm" className="td-checks__icon--error" />
            {levelCount("error", errors)}
          </span>
        )}
        {warnings > 0 && (
          <span className="td-checks__count">
            <Icon name={LEVEL_ICONS.warning} size="sm" className="td-checks__icon--warning" />
            {levelCount("warning", warnings)}
          </span>
        )}
      </span>
    </Button>
  );
}
