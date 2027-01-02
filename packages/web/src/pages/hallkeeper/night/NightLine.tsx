import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { loadNightCloseAhead } from "./night-panel-code.js";
import type { BoardNight } from "./use-board-nights.js";
import "./night-line.css";

// ---------------------------------------------------------------------------
// The night's line on the board's sheet, after the building and before the
// rooms: "Close the night", and how far it is. Quiet all day; once the night
// is the next step, it carries the board's copper mark and says "Next".
//
// On a wide desk a press opens the night on the forest panel; elsewhere it
// unfolds under its own line, which is what `children` is.
//
// In the morning whoever administers the venue also has, under last night's
// line, how much of it is to look through: the way to the office's own page.
// ---------------------------------------------------------------------------

const CALLS = { next: "Next", look: "Look at it" } as const;

export function NightLines({ lines, unplaced, left, openDay, panelId, onPress, focusTheDay, children }: {
  readonly lines: readonly BoardNight[];
  /** Nobody can say yet which night it is: said, where its line would stand. */
  readonly unplaced: boolean;
  /** Something they pressed on a night is still here, and they are not on the floor: said, as no line does. */
  readonly left: boolean;
  readonly openDay: string | null;
  /** The id of what is open, for whoever reads the page by its parts. */
  readonly panelId: string;
  readonly onPress: (day: string) => void;
  /** Where the keyboard goes when a night is put away that has no line any more. */
  readonly focusTheDay: () => void;
  readonly children: ReactNode;
}): ReactElement | null {
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const before = useRef(openDay);
  // The night was put away with the keyboard in it: back to its own line, before the paint.
  useLayoutEffect(() => {
    const was = before.current;
    before.current = openDay;
    if (was === null || openDay !== null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const line = buttons.current.get(was);
    if (line === undefined) focusTheDay();
    else line.focus();
  }, [openDay, focusTheDay]);

  if (lines.length === 0 && !unplaced && !left) return null;
  return (
    <section className="night-lines" aria-label="The night">
      {unplaced && (
        <p className="night-line-unplaced">
          Which night it is could not be read from the venue yet. It is tried again every half minute. What you pressed before stays on this device.
        </p>
      )}
      {left && (
        <p className="night-line-unplaced">
          What you pressed on a night is still on this device. This sign-in is not on this venue’s floor team now, so the board does not send it. Ask the office.
        </p>
      )}
      {lines.map(({ day, title, words, calls, closed, toLookThrough }) => {
        const open = day === openDay;
        return (
          <div key={day} className="night-line-item" data-night={day}>
            <button
              ref={(button) => {
                if (button === null) buttons.current.delete(day);
                else buttons.current.set(day, button);
              }}
              type="button"
              className="night-line"
              data-closed={closed ? "true" : undefined}
              aria-expanded={open}
              aria-controls={open ? panelId : undefined}
              onPointerEnter={loadNightCloseAhead}
              onFocus={loadNightCloseAhead}
              onClick={() => { onPress(day); }}
            >
              <span className="night-line-title">{title}</span>
              {/* A space for whoever hears the line: the parts are set apart by the layout alone. */}
              {" "}
              <span className="night-line-words">{words}</span>
              {calls !== null && <>{" "}<span className="night-line-call"><span className="night-line-dot" aria-hidden="true" />{CALLS[calls]}</span></>}
            </button>
            {toLookThrough !== null && (
              <Link className="night-line-office" to={`/dashboard?view=nights&night=${day}`} aria-label={`${toLookThrough}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`}>
                {toLookThrough}
              </Link>
            )}
            {open && children}
          </div>
        );
      })}
    </section>
  );
}
