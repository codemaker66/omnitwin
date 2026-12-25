import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import "./WaitingWorkLines.css";

// ---------------------------------------------------------------------------
// WaitingWorkLines — work that waits on this device and is not the reader's
//
// One line for each: whose it is, when it was done, what it says and when it
// goes, with what the reader can do about it. The words are the page's
// (lib/kept-work.ts keeps the ones every page shares). A press that takes
// something off the device for good is asked about in the line's own place.
// What a press came to is said in a status line that stands here from the
// start, empty, so that it is heard; the keyboard's place stays in the list
// when the line it was on has gone.
// ---------------------------------------------------------------------------

export interface WaitingAction {
  readonly label: string;
  /** Does it, and resolves what is then said here (null for nothing). */
  readonly onPress: () => Promise<string | null>;
  /** Asked in place first. */
  readonly ask?: string;
  /** The answer that leaves it, where that is not "Keep it". */
  readonly keep?: string;
}

export interface WaitingLine {
  readonly key: string;
  readonly words: string;
  /** What it is, for the names of its buttons: "Issue “Lift unavailable”". */
  readonly item: string;
  /** The line's own name, where nothing of it waits any more. */
  readonly name?: string;
  readonly actions: readonly WaitingAction[];
}

interface WaitingWorkLinesProps {
  readonly lines: readonly WaitingLine[];
  /** The page's own notice and button looks. */
  readonly lineClassName: string;
  readonly buttonClassName: string;
  /** What was said here last is over: it spoke of something on the page that
   *  has changed since. */
  readonly saidIsOver?: boolean;
}

export function WaitingWorkLines({ lines, lineClassName, buttonClassName, saidIsOver = false }: WaitingWorkLinesProps): ReactElement {
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  // The line of the last press, until the keyboard has a place again: the
  // press took away the button it was on, now or once the line has gone.
  const owed = useRef<string | null>(null);
  const [pressed, setPressed] = useState(0);
  const askedLine = lines.some((line) => line.actions.some((action) => `${line.key} ${action.label}` === asking));

  useEffect(() => {
    if (saidIsOver) setSaid("");
  }, [saidIsOver]);

  // The question takes the keyboard to its safe answer.
  useEffect(() => {
    if (askedLine) keepRef.current?.focus({ preventScroll: true });
  }, [askedLine]);
  useEffect(() => {
    if (owed.current === null) return;
    const active = document.activeElement;
    const lost = active === null || active === document.body;
    if (lost) listRef.current?.focus({ preventScroll: true });
    if (lost || !lines.some((line) => line.key === owed.current)) owed.current = null;
  }, [pressed, lines]);

  const press = (key: string, lineKey: string, action: WaitingAction): void => {
    if (busy !== null) return;
    setBusy(key);
    setSaid("");
    void action.onPress()
      .then((words) => { setSaid(words ?? ""); })
      .catch(() => { setSaid("That did not work on this tablet. Try again."); })
      .finally(() => {
        setBusy(null);
        setAsking(null);
        owed.current = lineKey;
        setPressed((count) => count + 1);
      });
  };

  return <div ref={listRef} className={`vv-waiting-work-list${lines.length === 0 && said === "" ? " is-empty" : ""}`} tabIndex={-1}>
    {lines.map((line) => {
      const asked = line.actions.find((action) => `${line.key} ${action.label}` === asking);
      return <div key={line.key} role="group" aria-label={line.name ?? `${line.item} waits on this tablet`} className={`${lineClassName} vv-waiting-work`}>
        <p className="vv-waiting-work-words">{line.words}</p>
        {asked !== undefined
          ? <>
            <p id={`${id}-question`} className="vv-waiting-work-question">{asked.ask}</p>
            <div className="vv-waiting-work-actions">
              <button type="button" className={buttonClassName} aria-describedby={`${id}-question`} aria-busy={busy === asking} onClick={() => { press(`${line.key} ${asked.label}`, line.key, asked); }}>{asked.label}</button>
              <button ref={keepRef} type="button" className={buttonClassName} aria-describedby={`${id}-question`} onClick={() => { setAsking(null); owed.current = line.key; setPressed((count) => count + 1); }}>{asked.keep ?? "Keep it"}</button>
            </div>
          </>
          : line.actions.length > 0 && <div className="vv-waiting-work-actions">
            {line.actions.map((action) => {
              const key = `${line.key} ${action.label}`;
              return <button
                key={action.label}
                type="button"
                className={buttonClassName}
                aria-label={`${action.label}: ${line.item}`}
                aria-busy={busy === key}
                onClick={() => {
                  if (action.ask === undefined) press(key, line.key, action);
                  else {
                    setSaid("");
                    setAsking(key);
                  }
                }}
              >{action.label}</button>;
            })}
          </div>}
      </div>;
    })}
    <p role="status" className="vv-waiting-work-said">{said}</p>
  </div>;
}
