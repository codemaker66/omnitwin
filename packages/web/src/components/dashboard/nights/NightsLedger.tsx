import { useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { NightSummary } from "@omnitwin/types";
import { nightDate, standingWords, summaryWords } from "./nights-format.js";

// ---------------------------------------------------------------------------
// The nights, the newest first: each by its date, with how it was closed and
// what was written on it in one sentence, and how it stands with the office.
// One row is in the tab order; the arrow keys, or j and k, move between them.
// ---------------------------------------------------------------------------

const MOVES: Readonly<Record<string, (index: number, last: number) => number>> = {
  ArrowDown: (index, last) => Math.min(last, index + 1),
  j: (index, last) => Math.min(last, index + 1),
  ArrowUp: (index) => Math.max(0, index - 1),
  k: (index) => Math.max(0, index - 1),
  Home: () => 0,
  End: (_, last) => last,
};

export function NightsLedger({ nights, openDay, tonight, unsaved, nowMs, timeZone, onOpen }: {
  readonly nights: readonly NightSummary[];
  readonly openDay: string | null;
  /** The board day that is on now, or null while the hour it turns at is not known. */
  readonly tonight: string | null;
  /** The nights with something typed on them that is not saved. */
  readonly unsaved: ReadonlySet<string>;
  readonly nowMs: number;
  readonly timeZone: string;
  readonly onOpen: (day: string) => void;
}): ReactElement {
  const listRef = useRef<HTMLUListElement>(null);
  const headingId = useId();
  const [focusDay, setFocusDay] = useState<string | null>(null);
  const tabbable = [focusDay, openDay].find((day) => day !== null && nights.some((night) => night.day === day)) ?? nights[0]?.day;

  const moveFocus = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const move = MOVES[event.key];
    if (move === undefined) return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-night]") ?? [])];
    const index = rows.findIndex((row) => row === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    rows[move(index, rows.length - 1)]?.focus();
  };

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="enq-group">The nights</h2>
      <ul ref={listRef} className="enq-rows" onKeyDown={moveFocus}>
        {nights.map((night) => {
          const title = nightDate(night.day, nowMs, timeZone);
          const words = summaryWords(night, night.day === tonight, timeZone);
          const standing = standingWords(night);
          const typed = unsaved.has(night.day);
          return (
            <li key={night.day}>
              <button
                type="button"
                className="enq-row nights-row"
                data-night={night.day}
                data-tone={standing?.tone === "waits" ? "new" : undefined}
                aria-current={night.day === openDay ? "true" : undefined}
                aria-label={[`${title}.`, words, standing === null ? "" : `${standing.words}${standing.words.endsWith(".") ? "" : "."}`, typed ? "Typed and not saved." : ""].filter((part) => part !== "").join(" ")}
                tabIndex={night.day === tabbable ? 0 : -1}
                onClick={() => { onOpen(night.day); }}
                onFocus={() => { setFocusDay(night.day); }}
              >
                <span className="nights-row-date" aria-hidden="true">{title}</span>
                <span className="nights-row-words" aria-hidden="true">{words}</span>
                {standing !== null && <span className="nights-row-standing" data-tone={standing.tone} aria-hidden="true">{standing.words}</span>}
                {typed && <span className="nights-row-typed" aria-hidden="true">Typed and not saved</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
