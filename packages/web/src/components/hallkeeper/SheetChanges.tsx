import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from "react";
import { REST_AS_APPROVED, changedOnOtherPlanWords, changedSheetTitle, listedChangeWords, type OtherPlanChanges, type SheetLineChange, type SheetLineChanges } from "@omnitwin/types";
import { ActivityIndicator } from "../shared/Activity.js";
import "./line-changes.css";

// ---------------------------------------------------------------------------
// What the venue has changed on this version of the sheet since it was
// approved, in one place: "Version 3, with 2 changes", and each of them with
// who and when. The print has the same, always open.
//
// An approved plan is never approved again: one that has to change is kept as
// another plan of the room, and that is approved for the event in its place.
// So a sheet also says which lines had been changed on another plan and are
// not on this one, until somebody who may change a line has looked at them. It
// is a question for them alone, and is not printed.
//
// A reader from outside the venue is given no list: the lines say it.
// ---------------------------------------------------------------------------

function List({ made, timeZone, now }: { readonly made: readonly SheetLineChange[]; readonly timeZone: string; readonly now: string | null }): ReactElement {
  return <ol className="hk-changes__list">{made.map((change) => <li key={change.number}>{listedChangeWords(change, timeZone, now)}</li>)}</ol>;
}

/** The press that takes the section it stands in away. */
function LookedButton({ describedBy, onLooked, onGone }: {
  /** What was looked at: a sheet can have more than one of these. */
  readonly describedBy: string;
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
    <button ref={button} type="button" className="hkf-change__quiet" aria-describedby={describedBy} aria-disabled={looked.kind === "saving"} aria-busy={looked.kind === "saving"} onClick={() => {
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
  /** Says that somebody has looked at what another plan has; resolves what to say when that could not be saved. Left out on paper. */
  readonly onLooked?: (plan: OtherPlanChanges) => Promise<string | null>;
  /** Where the keyboard goes once they were looked at and this version has no list of its own. */
  readonly above?: RefObject<HTMLElement | null>;
}): ReactElement | null {
  const summary = useRef<HTMLElement>(null);
  const id = useId();
  const keyboardLost = useRef(false);
  const onGone = useCallback((): void => { keyboardLost.current = true; }, []);
  useEffect(() => {
    if (!keyboardLost.current) return;
    keyboardLost.current = false;
    (summary.current ?? above?.current)?.focus({ preventScroll: true });
  });
  if (changes === undefined) return null;
  const title = changedSheetTitle(changes);
  const missing = onLooked === undefined || !changes.mayChange ? [] : changes.otherPlans.map((plan) => ({ plan, onLooked }));
  if (title === null && missing.length === 0) return null;
  const list = <>
    <List made={changes.made} timeZone={timeZone} now={now} />
    <p className="hk-changes__rest">{REST_AS_APPROVED}</p>
  </>;
  return <div className="hk-changes">
    {title !== null && (onLooked === undefined
      ? <section><h3>{title}</h3>{list}</section>
      : <details><summary ref={summary}>{title}</summary>{list}</details>)}
    {missing.map(({ plan, onLooked: looked }) => <section key={plan.snapshotId} className="hk-changes__other">
      <p id={`${id}-${plan.snapshotId}`}><strong>{changedOnOtherPlanWords(plan, changes.version !== null)}</strong></p>
      <List made={plan.made} timeZone={timeZone} now={now} />
      <LookedButton describedBy={`${id}-${plan.snapshotId}`} onLooked={() => looked(plan)} onGone={onGone} />
    </section>)}
  </div>;
}
