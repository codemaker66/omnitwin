import { useId, useRef, useState, type ReactElement } from "react";
import { nightAccount, wordsUnderHeading } from "../../../lib/night-account.js";
import type { NightRead } from "../../../pages/hallkeeper/night/use-nights.js";
import { useKeptFocus } from "../../requests/use-kept-focus.js";
import { ActivityIndicator, ActivityStatus } from "../../shared/Activity.js";
import { nightsCounted } from "./nights-format.js";
import type { NightVenueFacts } from "./use-night-venue.js";

// ---------------------------------------------------------------------------
// "About the building": what the floor noted on every night that has not been
// looked through, first on the sheet, because the morning needs it before the
// first guest does. Each in its own words, with the night it is from; a press
// opens that night.
// ---------------------------------------------------------------------------

/** The notes of more nights than this are read when they are asked for. */
export const NOTED_NIGHTS_SHOWN = 6;

export interface NotedNight {
  readonly day: string;
  readonly title: string;
  readonly read: NightRead;
}

export function BuildingNotes({ nights, more, facts, onOpen, onMore, onReadAgain }: {
  /** The nights with notes, the newest first. */
  readonly nights: readonly NotedNight[];
  /** How many more nights have notes that are not read yet. */
  readonly more: number;
  readonly facts: NightVenueFacts;
  readonly onOpen: (day: string) => void;
  readonly onMore: () => void;
  readonly onReadAgain: (day: string) => void;
}): ReactElement | null {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** The night whose notes were last asked for: this one, or with `further` the one that comes after it. */
  const asked = useRef<{ readonly day: string; readonly further: boolean } | null>(null);
  // The press that asked goes away once they are read: the keyboard goes on to them.
  const keptFocus = useKeptFocus(() => {
    const at = nights.findIndex((night) => night.day === asked.current?.day);
    const day = at < 0 ? undefined : nights[asked.current?.further === true ? at + 1 : at]?.day;
    const noted = day === undefined ? undefined : [...(listRef.current?.querySelectorAll<HTMLElement>("li[data-noted]") ?? [])].find((one) => one.dataset.noted === day);
    return noted?.querySelector<HTMLElement>("button") ?? noted ?? headingRef.current;
  });
  if (nights.length === 0) return null;
  return (
    <section className="nights-building" aria-labelledby={headingId} {...keptFocus}>
      <h2 id={headingId} ref={headingRef} className="enq-group" tabIndex={-1}>About the building</h2>
      <ul ref={listRef}>
        {nights.map(({ day, title, read }) => {
          if (read.night === null) {
            return (
              <li key={day} className="nights-building-wait" data-noted={day} tabIndex={-1}>
                {read.status === "failed" ? (
                  <>
                    <p role="alert">What was noted on {title} could not be read.</p>
                    <button type="button" className="enq-link" aria-label={read.reading ? undefined : `Try again: ${title}`} aria-disabled={read.reading} onClick={() => {
                      if (read.reading) return;
                      asked.current = { day, further: false };
                      onReadAgain(day);
                    }}>
                      {read.reading ? <><ActivityIndicator size={16} /> Reading it again…</> : "Try again"}
                    </button>
                  </>
                ) : <ActivityStatus>Reading what was noted on {title}…</ActivityStatus>}
              </li>
            );
          }
          return nightAccount({ night: read.night, timeZone: facts.timeZone, roomNames: facts.roomNames })
            .filter((line) => line.kind === "building")
            .map((line) => (
              <li key={line.key} data-noted={day}>
                <button type="button" className="nights-building-note" onClick={() => { onOpen(day); }}>
                  <span className="nights-building-words">{wordsUnderHeading(line)}</span>{" "}
                  <span className="nights-building-night">{title}</span>
                </button>
              </li>
            ));
        })}
      </ul>
      {more > 0 && <button type="button" className="enq-link" onClick={() => {
        const last = nights[nights.length - 1];
        asked.current = last === undefined ? null : { day: last.day, further: true };
        onMore();
      }}>What was noted on {nightsCounted(more)} before these</button>}
    </section>
  );
}

/** How many nights' notes are shown, and the press that shows the others. */
export function useNotedNights(days: readonly string[]): { readonly shown: readonly string[]; readonly more: number; readonly showMore: () => void } {
  const [limit, setLimit] = useState(NOTED_NIGHTS_SHOWN);
  const shown = days.slice(0, limit);
  return { shown, more: days.length - shown.length, showMore: () => { setLimit((known) => known + NOTED_NIGHTS_SHOWN); } };
}
