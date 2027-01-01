import type { ReactElement } from "react";
import { Link } from "react-router-dom";

// ---------------------------------------------------------------------------
// What waits elsewhere, on the first screen after signing in: one line of
// links, each a number and what it counts, each leading to the desk where the
// work is done. Nothing is said of what does not wait, or is not known.
//
// The line keeps its place from the start, so that nothing beneath it moves
// when a number has been read.
// ---------------------------------------------------------------------------

export interface WaitingItem {
  /** Its own name, for its key and `data-testid`. */
  readonly key: string;
  /** "3 deposits not on record": the number first, then what it counts. */
  readonly words: string;
  /** What the press does, said to a screen reader after the words: "show them on the Proposals desk". */
  readonly leads: string;
  readonly href: string;
  /** The words quote somebody, and may be long: they give way to the others on
   *  the line, on two lines at the most, and are said whole to a screen reader. */
  readonly quotes?: boolean;
}

/** `null` stands for one that does not wait, or is not known. */
export function WhatWaits({ items }: { readonly items: readonly (WaitingItem | null)[] }): ReactElement {
  const waiting = items.filter((item): item is WaitingItem => item !== null);
  return (
    <div className="enq-waits" data-testid="what-waits">
      {waiting.length > 0 && (
        <ul aria-label="Waiting on other desks">
          {waiting.map(({ key, words, leads, href, quotes = false }) => (
            <li key={key} data-quotes={quotes ? "true" : undefined}>
              <Link to={href} data-testid={key} aria-label={`${words}: ${leads}`}>{quotes ? <span>{words}</span> : words}</Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
