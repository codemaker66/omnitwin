import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ClerkLoaded, useClerk } from "@clerk/react";
import { ActivityStatus } from "../shared/Activity.js";
import { loadWhole, useSignInWait } from "../shared/PageOpening.js";
import "./SignInPlace.css";

// ---------------------------------------------------------------------------
// The place of one of Clerk's forms, and what stands there until the form has
// been drawn. Clerk's loader fetches two scripts, one after the other, and says
// that it failed when one has not come within 15 seconds (30 for one that
// lib/clerk-scripts.ts asked for ahead). What the script goes on to ask, who is
// signed in and how the form is set, and the form's own code are given up by
// nobody: the page said "Loading secure sign-in.", or nothing at all, for as
// long as somebody stayed. After a long wait it says so and offers to begin
// again. A form that comes meanwhile takes the place of all this.
// ---------------------------------------------------------------------------

/** Whether a form, or words in its stead, stands in the place. Clerk first
 *  lays an empty host and an empty root there: those are not a form. */
function holdsForm(place: HTMLElement): boolean {
  return [...place.querySelectorAll("*")].some((element) => !element.matches("[data-clerk-component], .cl-rootBox"));
}

export function SignInPlace({ loading, unavailable, children }: {
  /** While the form is on its way: "Loading secure sign-in." */
  readonly loading: string;
  /** Once Clerk has said that it cannot start: "Secure sign-in is unavailable." */
  readonly unavailable: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  const failed = useClerk().status === "error";
  const long = useSignInWait(!drawn);

  useLayoutEffect(() => {
    if (drawn || place.current === null) return undefined;
    const element = place.current;
    if (holdsForm(element)) {
      setDrawn(true);
      return undefined;
    }
    const observer = new MutationObserver(() => {
      // Before the form is painted: the words never stand behind it.
      if (holdsForm(element)) flushSync(() => { setDrawn(true); });
    });
    observer.observe(element, { childList: true, subtree: true });
    return () => { observer.disconnect(); };
  }, [drawn]);

  return (
    <>
      {!drawn && (
        // One button for as long as the wait lasts: only the words above it change.
        <div className="sign-in-wait">
          <div className={`sign-in-wait__words${failed ? " sign-in-wait__words--failed" : ""}`}>
            {failed ? <div role="alert">{unavailable}</div>
              : <ActivityStatus>{long ? "This is taking longer than usual." : loading}</ActivityStatus>}
          </div>
          {(failed || long) && <button type="button" className="vv-button primary" onClick={loadWhole}>Try again</button>}
        </div>
      )}
      <div ref={place} className="sign-in-place"><ClerkLoaded>{children}</ClerkLoaded></div>
    </>
  );
}
