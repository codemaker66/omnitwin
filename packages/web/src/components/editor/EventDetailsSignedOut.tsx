import { useEffect, useRef, type ReactElement } from "react";
import type { DetailsWaiting } from "../../lib/event-details-kept.js";
import { GOLD } from "../../constants/ui-palette.js";
import { ERROR_INK } from "./EventDetailsFieldNotes.js";

/**
 * The sheet's place while nobody is signed in and something typed in it waits
 * on this page: what became of it, and how to have it back. Not what it says,
 * nor whose it is: anybody may be at the screen by now.
 *
 * The way back is another tab, whichever way the person signs in: signing in
 * on this page loads it afresh, and what it holds goes (sign-in-elsewhere.ts).
 */
export function EventDetailsSignedOut({ waiting }: { readonly waiting: DetailsWaiting }): ReactElement {
  const wayBack = useRef<HTMLAnchorElement>(null);
  // The field that had the keyboard has gone with the words.
  useEffect(() => {
    const at = document.activeElement;
    if (at === null || at === document.body || !at.isConnected) wayBack.current?.focus();
  }, []);
  return (
    <div role="alert" className="event-details__signed-out" style={{ color: ERROR_INK, background: "rgba(239,68,68,0.1)" }}>
      <p>
        <strong>You are signed out.</strong>{" "}
        {waiting === "not saved"
          ? "What was typed here is not saved."
          : "The last save of what was typed here had no answer, so it may not be saved."}
      </p>
      <p>
        It is kept on this page, only while the page stays open. To get it back, sign in with the same account in another tab,
        then come back to this one.
      </p>
      <p>Signing in on this page, reloading it or closing it loses what was typed.</p>
      <a ref={wayBack} href="/login" target="_blank" rel="noopener" className="event-details__sign-in" style={{ background: GOLD, color: "#111" }}>
        Sign in <span className="event-details__new-tab">(opens a new tab)</span>
      </a>
    </div>
  );
}
