import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { REST_AS_APPROVED, changedSheetTitle, changesLeftBehindWords, listedChangeWords, type SheetLineChange, type SheetLineChanges } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import "./line-changes.css";

// ---------------------------------------------------------------------------
// What the venue has changed on this version of the sheet since it was
// approved, in one place: "Version 3, with 2 changes", and each of them with
// who and when. A newer version says what the one before it had and it has
// not, until somebody who may change a line has looked at it. The print has
// the same, always open.
//
// A reader from outside the venue is given no list: the lines say it.
// ---------------------------------------------------------------------------

function List({ made, timeZone, now }: { readonly made: readonly SheetLineChange[]; readonly timeZone: string; readonly now: string | null }): ReactElement {
  return <ol className="hk-changes__list">{made.map((change) => <li key={change.number}>{listedChangeWords(change, timeZone, now)}</li>)}</ol>;
}

/** The press that takes the section it stands in away. */
function LookedButton({ onLooked, onGone }: {
  readonly onLooked: () => Promise<string | null>;
  /** It went with the keyboard on it. */
  readonly onGone: () => void;
}): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  const [looked, setLooked] = useState<{ readonly kind: "no" | "saving" } | { readonly kind: "failed"; readonly words: string }>({ kind: "no" });
  useLayoutEffect(() => {
    const there = button.current;
    return () => { if (there !== null && document.activeElement === there) onGone(); };
  }, [onGone]);
  return <>
    <button ref={button} type="button" className="hkf-change__quiet" aria-disabled={looked.kind === "saving"} aria-busy={looked.kind === "saving"} onClick={() => {
      if (looked.kind === "saving") return;
      setLooked({ kind: "saving" });
      void onLooked().then((words) => { setLooked(words === null ? { kind: "no" } : { kind: "failed", words }); });
    }}>
      {looked.kind === "saving" && <ActivityIndicator size={16} />}
      {looked.kind === "saving" ? "Saving…" : "I have looked at these"}
    </button>
    {looked.kind === "failed" && <p role="alert">{looked.words}</p>}
  </>;
}

export function SheetChanges({ changes, timeZone, now, onLooked, above }: {
  readonly changes: SheetLineChanges | undefined;
  readonly timeZone: string;
  /** The moment it is read, which leaves today's date out; null on paper, which is read on any day. */
  readonly now: string | null;
  /** Says that somebody has looked at what the version before had; resolves what to say when that could not be saved. Left out on paper. */
  readonly onLooked?: () => Promise<string | null>;
  /** Where the keyboard goes once they were looked at and this version has no list of its own. */
  readonly above?: RefObject<HTMLElement | null>;
}): ReactElement | null {
  const summary = useRef<HTMLElement>(null);
  const keyboardLost = useRef(false);
  const onGone = useCallback((): void => { keyboardLost.current = true; }, []);
  useEffect(() => {
    if (!keyboardLost.current) return;
    keyboardLost.current = false;
    (summary.current ?? above?.current)?.focus({ preventScroll: true });
  });
  if (changes === undefined) return null;
  const title = changedSheetTitle(changes);
  const { earlier } = changes;
  if (title === null && earlier === null) return null;
  const list = <>
    <List made={changes.made} timeZone={timeZone} now={now} />
    <p className="hk-changes__rest">{REST_AS_APPROVED}</p>
  </>;
  return <div className="hk-changes">
    {title !== null && (onLooked === undefined
      ? <section><h3>{title}</h3>{list}</section>
      : <details><summary ref={summary}>{title}</summary>{list}</details>)}
    {earlier !== null && <section className="hk-changes__earlier">
      <p><strong>{changesLeftBehindWords(earlier.made.length, earlier.version, changes.version === null ? "this draft" : "this version")}</strong></p>
      <List made={earlier.made} timeZone={timeZone} now={now} />
      {onLooked !== undefined && changes.mayChange && <LookedButton onLooked={onLooked} onGone={onGone} />}
    </section>}
  </div>;
}
