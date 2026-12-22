import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import type { FloorChange } from "@omnitwin/types";
import { formatWallDay, formatWallTime } from "../diary/lib/board-time.js";
import { ActivityIndicator } from "../../components/shared/Activity.js";

// ---------------------------------------------------------------------------
// What changed, in the floor's words, wherever the board shows it: the open
// slot's panel (DayBoardSlotDetail.tsx) and the notice for a function seen on
// this day that has left it. One rule for both, so a change reads the same
// in either place.
// ---------------------------------------------------------------------------

/** When a change was made: the time today, the day and time before that. */
export function changeWhen(atMs: number, nowMs: number, timeZone: string): string {
  const time = formatWallTime(atMs, timeZone);
  return formatWallDay(atMs, timeZone) === formatWallDay(nowMs, timeZone) ? time : `${formatWallDay(atMs, timeZone)}, ${time}`;
}

/** Got it, for one change or several. */
export function gotItLabel(count: number): string {
  return count === 1 ? "Got it" : `Got all ${String(count)}`;
}

/** Said with an event's changes when more of them wait than one read holds
 *  (the newest come first; the rest follow as these are acknowledged). */
export const MORE_WAITING = "More changes to this event are waiting than the board shows at once. The rest appear once the floor has these.";

/** The same, on a slot that lists none of them: those it would list may be
 *  among the rest, and they follow as those on the event's other bookings are read. */
export const MORE_WAITING_ELSEWHERE = "More changes to this event are waiting than the board shows at once. Any for this booking appear once the floor has read those on the event's other bookings.";

/**
 * Each change with its title and time, its sentence, and where it stood and
 * stands (Was and Now) when those differ. A Diary move's Was and Now carry
 * its room and exact hours, so it is said once, by them; every other change
 * keeps its sentence, whatever its Was and Now happen to hold (an older
 * event edit's carry only the guests).
 */
export function ChangeList({ changes, timeZone, nowMs }: {
  readonly changes: readonly FloorChange[];
  readonly timeZone: string;
  readonly nowMs: number;
}): ReactElement {
  return (
    <ol className="dayboard-changes-list">
      {changes.map((change) => {
        const fromTo = change.beforeSummary !== null && change.afterSummary !== null && change.beforeSummary !== change.afterSummary;
        const saysMore = !fromTo || change.movedTo === null;
        return (
          <li key={change.id} className="dayboard-change">
            <p className="dayboard-change-title">
              {change.title}<span className="dayboard-change-when"> · {changeWhen(Date.parse(change.createdAt), nowMs, timeZone)}</span>
            </p>
            {saysMore && <p className="dayboard-change-summary">{change.summary}</p>}
            {fromTo && (
              <dl className="dayboard-change-fromto">
                <div><dt>Was</dt><dd>{change.beforeSummary}</dd></div>
                <div><dt>Now</dt><dd>{change.afterSummary}</dd></div>
              </dl>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** How a notice says a function left the day. */
export function leftWords(movedOff: boolean): string {
  return movedOff ? "has moved off this day." : "is no longer on this day.";
}

/**
 * A function seen on this day that has left it, with the changes that
 * concern the day still waiting. Said as a move off the day only when a Diary
 * move put one of its bookings elsewhere; otherwise (cancelled, released, its
 * room taken away) it is no longer on the day, and its changes say the rest.
 * One Got it for all of them, as on the panel.
 */
export function LeftTheDay({ title, movedOff, changes, truncated, timeZone, nowMs, onAcknowledge, sending, note }: {
  readonly title: string;
  /** A waiting Diary move put the function on another day. */
  readonly movedOff: boolean;
  readonly changes: readonly FloorChange[];
  /** More of the event's changes wait than the read holds. */
  readonly truncated: boolean;
  readonly timeZone: string;
  readonly nowMs: number;
  /** Null where nothing may be acknowledged (the wall, a role that only reads). */
  readonly onAcknowledge: (() => void) | null;
  readonly sending: boolean;
  /** What the last Got it here came to, when that needs saying. */
  readonly note: string | null;
}): ReactElement {
  // The list's one live region says that it left; the notice itself is not
  // one, so its changes are read, not announced in one breath.
  const headId = useId();
  return (
    <div className="dayboard-notice dayboard-moved-off">
      <p className="dayboard-moved-off-head" id={headId}>
        <strong>{title}</strong> {leftWords(movedOff)}
      </p>
      <ChangeList changes={changes} timeZone={timeZone} nowMs={nowMs} />
      {truncated && <p className="dayboard-changes-more">{MORE_WAITING}</p>}
      {onAcknowledge !== null && (
        // Never disabled: a disabled button drops the keyboard's place to the
        // page, and on a failed send nothing would bring it back.
        <button
          type="button"
          className="dayboard-button dayboard-moved-off-ack"
          aria-busy={sending}
          aria-disabled={sending}
          aria-describedby={headId}
          onClick={() => { if (!sending) onAcknowledge(); }}
        >
          {sending && <ActivityIndicator size={14} />}
          {gotItLabel(changes.length)}
        </button>
      )}
      {note !== null && <p className="dayboard-moved-off-note">{note}</p>}
    </div>
  );
}

/** How long the left-the-day region holds what it said before it is emptied. */
export const SAID_FOR_MS = 5_000;

/**
 * The notices of functions that have left the day. When one leaves under the
 * keyboard (its Got it went through), the keyboard's place goes to the day's
 * sentence, a stable place near the top, not to the document.
 */
export function LeftTheDayList({ children, count, focusAfter, spoken }: {
  readonly children: ReactElement[];
  readonly count: number;
  /** Each notice's one sentence, keyed by its event, said by the list's live region as it arrives. */
  readonly spoken: readonly { readonly key: string; readonly sentence: string }[];
  /** Where the keyboard goes once a notice it was in has gone. */
  readonly focusAfter: () => void;
}): ReactElement | null {
  const listRef = useRef<HTMLDivElement>(null);
  const hadFocus = useRef(false);
  const previous = useRef(count);
  // The region says what has just arrived, keyed by event, so a notice that
  // comes back (a move undone, then made again) or two functions of one name
  // are each said. It is emptied when a notice leaves and a moment after it
  // has spoken, so no gone notice's words stay in the reading order; and new
  // words go in only after an empty region has been committed, so the change
  // is announced even when they are the words it held before.
  const heard = useRef<ReadonlySet<string>>(new Set());
  const [said, setSaid] = useState("");
  const [next, setNext] = useState<string | null>(null);
  // By value, as the page passes a fresh list on every render.
  const entries = JSON.stringify(spoken.map((entry) => [entry.key, entry.sentence]));
  useEffect(() => {
    const now = JSON.parse(entries) as [string, string][];
    const keys = new Set(now.map(([key]) => key));
    const arrived = now.filter(([key]) => !heard.current.has(key)).map(([, sentence]) => sentence);
    const left = [...heard.current].some((key) => !keys.has(key));
    heard.current = keys;
    if (arrived.length > 0 || left) setSaid("");
    setNext(arrived.length > 0 ? arrived.join(" ") : null);
  }, [entries]);
  // The empty region is committed first; the new words follow on the next tick.
  useEffect(() => {
    if (next === null) return;
    const timer = window.setTimeout(() => { setSaid(next); setNext(null); }, 0);
    return () => { window.clearTimeout(timer); };
  }, [next]);
  useEffect(() => {
    if (said === "") return;
    const timer = window.setTimeout(() => { setSaid(""); }, SAID_FOR_MS);
    return () => { window.clearTimeout(timer); };
  }, [said]);
  useEffect(() => {
    // The notice holding the keyboard has gone: focus fell to the document.
    if (count < previous.current && hadFocus.current && (document.activeElement === null || document.activeElement === document.body)) {
      focusAfter();
    }
    previous.current = count;
  }, [count, focusAfter]);
  // Mounted whatever the count, so what it says is announced.
  const live = <span className="dayboard-sr dayboard-left-said" role="status">{said}</span>;
  if (count === 0) return live;
  return (
    <>
      {live}
      <div
        ref={listRef}
        className="dayboard-moved-off-list"
        onFocus={() => { hadFocus.current = true; }}
        onBlur={(event) => { hadFocus.current = listRef.current?.contains(event.relatedTarget) === true; }}
      >
        {children}
      </div>
    </>
  );
}
