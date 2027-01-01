import { useEffect, useRef, useState, type HTMLAttributes, type ReactElement } from "react";
import { WifiOff } from "lucide-react";
import { ActivityIndicator } from "../../components/shared/Activity.js";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { formatWallTime } from "../diary/lib/board-time.js";
import type { BoardNotice } from "./lib/board-notice.js";

// ---------------------------------------------------------------------------
// Where the board says that something on it could not be read. It comes by
// itself and goes by itself, every few minutes in a building of thick stone,
// and it stood above the rooms: each time they moved under the finger, on a
// phone by 129 pixels for the lost line alone. In the office it stands at the
// foot of the screen, wherever on the board somebody is, and moves nothing.
// On the wall, which nobody touches, it stays above what it is about. So does
// a day that could not be read at all: there is nothing under it to move.
// ---------------------------------------------------------------------------

/** For a button that goes by itself: the keyboard that was on it is handed on. */
function useKeyboardHandedOn(gone: boolean, focusAfter: () => void): Pick<HTMLAttributes<HTMLButtonElement>, "onFocus" | "onBlur"> {
  const held = useRef(false);
  useEffect(() => {
    // The button holding the keyboard has gone: focus fell to the document.
    if (!held.current || !gone) return;
    held.current = false;
    if (document.activeElement === null || document.activeElement === document.body) focusAfter();
  });
  return { onFocus: () => { held.current = true; }, onBlur: () => { held.current = false; } };
}

/** The day could not be read at all: why, where it would stand, until it is. */
export function DayUnread({ words, triedAt, reading, onPress, focusAfter }: {
  readonly words: string | null;
  /** When somebody last pressed, on the venue's clock, if that try failed too. */
  readonly triedAt: string | null;
  /** It is being asked for again; the words stay, and with them the button. */
  readonly reading: boolean;
  readonly onPress: () => void;
  readonly focusAfter: () => void;
}): ReactElement | null {
  const keyboard = useKeyboardHandedOn(words === null, focusAfter);
  if (words === null) return null;
  return (
    <div className="dayboard-notice" role="alert">
      <p>{words}</p>
      <button type="button" className="dayboard-button dayboard-strip-press" aria-busy={reading} {...keyboard} onClick={onPress}>
        {reading && <ActivityIndicator size={14} />}
        Try again
      </button>
      {/* After the button: before it, the answer would push it from under the finger that pressed. */}
      {triedAt !== null && <p>Tried again at {triedAt}.</p>}
    </div>
  );
}

/** The one press that reads it now. */
export interface NoticePress {
  readonly says: "Refresh" | "Try again";
  /** The button's name where its words alone do not say what is read. */
  readonly name?: string;
  readonly reading: boolean;
  /** Called while it is reading too: the press is then for the read on its way. */
  readonly onPress: () => void;
}

/** A press in vain: its try has ended, and the words are the very same as
 *  before it, so nothing would tell whoever pressed that anything was tried.
 *  Other words have told them. Nothing is said of a try nobody pressed for. */
function useInVain(words: string | null, reading: boolean): { readonly atMs: number | null; readonly press: () => void } {
  const [asked, setAsked] = useState<{ readonly words: string; readonly atMs: number; readonly begun: boolean } | null>(null);
  const [ended, setEnded] = useState<{ readonly words: string; readonly atMs: number } | null>(null);
  if (words === null) {
    if (asked !== null) setAsked(null);
    if (ended !== null) setEnded(null);
  } else if (asked !== null && asked.begun !== reading) {
    // The read begins a moment after the press, and is over once it has stopped.
    setAsked(reading ? { ...asked, begun: true } : null);
    if (!reading) setEnded(asked);
  }
  return {
    atMs: ended !== null && ended.words === words ? ended.atMs : null,
    press: () => { if (words !== null) setAsked({ words, atMs: Date.now(), begun: reading }); },
  };
}

export interface BoardStripProps {
  readonly notice: BoardNotice | null;
  /** Null where the board tries again by itself and says so. */
  readonly press: NoticePress | null;
  readonly timeZone: string;
  /** Where the keyboard goes once the button it was on has gone. */
  readonly focusAfter: () => void;
}

/** The notice itself. Drawn also while there is nothing to say: a screen
 *  reader hears words that come into a place it knows, and may miss a place
 *  that comes with its words. */
export function BoardStrip({ notice, press, timeZone, focusAfter }: BoardStripProps): ReactElement {
  const keyboard = useKeyboardHandedOn(press === null, focusAfter);
  const inVain = useInVain(notice?.failed === true ? notice.words : null, press?.reading === true);
  return (
    <div className={notice === null ? "dayboard-strip" : `dayboard-strip ${notice.band ? "dayboard-stale" : "dayboard-notice"}`}>
      {notice?.band === true && <WifiOff size={16} aria-hidden="true" />}
      <p role="status">{notice?.words}{inVain.atMs !== null && ` Tried again at ${formatWallTime(correctedNowMs(inVain.atMs), timeZone)}.`}</p>
      {/* Never disabled: a disabled button drops the keyboard's place to the page. */}
      {press !== null && (
        <button
          type="button"
          className="dayboard-button dayboard-strip-press"
          aria-label={press.name}
          aria-busy={press.reading}
          aria-disabled={press.reading}
          {...keyboard}
          onClick={() => { inVain.press(); press.onPress(); }}
        >
          {press.reading && <ActivityIndicator size={14} />}
          {press.says}
        </button>
      )}
    </div>
  );
}

/** The foot of the office's board. Once it has said something it keeps its
 *  place at the end of the page, so that the last lines do not slide down
 *  under somebody who has read that far when it goes. */
export function BoardFoot(props: BoardStripProps): ReactElement {
  const speaks = props.notice !== null;
  const [hasSpoken, setHasSpoken] = useState(speaks);
  if (speaks && !hasSpoken) setHasSpoken(true);
  return (
    <div className="dayboard-foot" data-says={speaks ? "something" : hasSpoken ? "nothing now" : "nothing"}>
      <BoardStrip {...props} />
    </div>
  );
}
