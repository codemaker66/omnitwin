import { useEffect, useRef, type ReactElement } from "react";
import type { DetailsWaiting } from "../../lib/event-details-kept.js";
import { lookAgain, useSignInLook, type SignInLook } from "../../lib/sign-in-elsewhere.js";
import { BORDER, GOLD, TEXT_SEC } from "../../constants/ui-palette.js";
import { ActivityStatus } from "../shared/Activity.js";
import { useLongWait } from "../shared/PageOpening.js";
import { ERROR_INK } from "./EventDetailsFieldNotes.js";

/** How a look for a new sign-in goes (sign-in-elsewhere.ts), and what can be done where it takes long or had no answer. */
function LookingForSignIn({ look }: { readonly look: SignInLook }): ReactElement {
  const long = useLongWait();
  return (
    <div className="event-details__look">
      {look.failed
        ? <p role="alert" style={{ color: ERROR_INK }}>We could not check whether you have signed in again. Check your connection, then try again.</p>
        : <ActivityStatus>{long ? "This is taking longer than usual." : "Checking whether you are signed in…"}</ActivityStatus>}
      {(look.failed || long) && (
        <button type="button" onClick={() => { lookAgain(look.identity); }} className="event-details__quiet"
          style={{ background: "transparent", color: TEXT_SEC, border: `1px solid ${BORDER}`, borderRadius: 6, cursor: "pointer", fontFamily: "inherit" }}>
          Try again
        </button>
      )}
    </div>
  );
}

/**
 * The sheet's place while nobody is signed in and something typed in it waits
 * on this page: what became of it, and how to have it back. Not what it says,
 * nor whose it is: anybody may be at the screen by now.
 *
 * The way back is another tab, whichever way the person signs in: signing in
 * on this page loads it afresh, and what it holds goes (sign-in-elsewhere.ts).
 * Until the page has looked for a sign-in made there while this tab slept, it
 * does not say that they are signed out.
 */
export function EventDetailsSignedOut({ waiting }: { readonly waiting: DetailsWaiting }): ReactElement {
  const wayBack = useRef<HTMLAnchorElement>(null);
  const checking = useRef<HTMLDivElement>(null);
  const look = useSignInLook();
  // The field that had the keyboard has gone with the words, or the button that was pressed has.
  useEffect(() => {
    const at = document.activeElement;
    if (at === null || at === document.body || !at.isConnected) (wayBack.current ?? checking.current)?.focus();
  }, [look]);
  const became = waiting === "not saved"
    ? "What was typed here is not saved."
    : "The last save of what was typed here had no answer, so it may not be saved.";
  if (look !== null && look.first && !look.failed) {
    return (
      <div ref={checking} tabIndex={-1} className="event-details__signed-out">
        <LookingForSignIn key={look.since} look={look} />
        <p>{became} It is kept on this page, only while the page stays open.</p>
      </div>
    );
  }
  return (
    <>
      <div role="alert" className="event-details__signed-out" style={{ color: ERROR_INK, background: "rgba(239,68,68,0.1)" }}>
        <p><strong>You are signed out.</strong> {became}</p>
        <p>
          It is kept on this page, only while the page stays open. To get it back, sign in with the same account in another tab,
          then come back to this one.
        </p>
        <p>Signing in on this page, reloading it or closing it loses what was typed.</p>
        <a ref={wayBack} href="/login" target="_blank" rel="noopener" className="event-details__sign-in" style={{ background: GOLD, color: "#111" }}>
          Sign in <span className="event-details__new-tab">(opens a new tab)</span>
        </a>
      </div>
      {/* Below, so that nothing moves from under a finger. */}
      {look !== null && <LookingForSignIn key={look.since} look={look} />}
    </>
  );
}
