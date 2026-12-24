import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { DIETARY_MEMORY_CONSENT, DIETARY_NOTE_RETENTION, type RememberedDietaryNote } from "@omnitwin/types";
import { ActivityIndicator, ActivityStatus } from "../components/shared/Activity.js";
import { ApiError, plainFailureWords, reachedButUnread, withoutAnotherGo } from "../api/client.js";
import { saveMayHaveLanded } from "../lib/may-have-landed.js";
import { listRememberedDietaryNotes, removeRememberedDietaryNote } from "../api/dietary-memory.js";
import { longDate } from "../lib/dietary-memory.js";
import "./RememberedNotesPage.css";

// ---------------------------------------------------------------------------
// The client's remembered allergy notes ("ask once, then remember", Blake,
// 17 October 2026): what is kept with their account, from which layout,
// what they agreed to and when, and a way to remove it at any time. The API
// answers for the signed-in account only.
// ---------------------------------------------------------------------------

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly notes: readonly RememberedDietaryNote[] };

/** A note taken off the account: on the day this page removed it, or (`on` null) found already gone when it asked. */
interface Removed { readonly id: string; readonly venueName: string; readonly on: string | null }

/** How a removal ended for the note's own card. */
interface RemovalEnd {
  /** The API said the note is not on the account: it was gone before this removal reached it. */
  readonly alreadyGone: boolean;
  /** The card had the keyboard, which goes to the page's heading when the card leaves. */
  readonly hadKeyboard: boolean;
}

export function RememberedNotesPage(): React.ReactElement {
  const [load, setLoad] = useState<LoadState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [removed, setRemoved] = useState<readonly Removed[]>([]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** Asks for the keyboard to go to the heading once the card that had it has left. */
  const [headingAsks, setHeadingAsks] = useState(0);
  useEffect(() => { if (headingAsks > 0) headingRef.current?.focus(); }, [headingAsks]);

  useEffect(() => {
    const previous = document.title;
    document.title = "Remembered allergy notes · Venviewer";
    return () => { document.title = previous; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ kind: "loading" });
    listRememberedDietaryNotes(controller.signal).then(
      (notes) => { if (!controller.signal.aborted) setLoad({ kind: "ready", notes }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const words = plainFailureWords(error).trim();
        setLoad({ kind: "error", message: words === "" ? "The request did not finish." : words });
      },
    );
    return () => { controller.abort(); };
  }, [attempt]);

  const onRemoved = useCallback((note: RememberedDietaryNote, end: RemovalEnd) => {
    setLoad((current) => current.kind === "ready"
      ? { kind: "ready", notes: current.notes.filter((candidate) => candidate.id !== note.id) }
      : current);
    setRemoved((current) => [...current, { id: note.id, venueName: note.venueName, on: end.alreadyGone ? null : longDate(new Date().toISOString(), note.venueTimeZone) }]);
    // The card and its button leave the page: whoever pressed it from the keyboard
    // is put at the top of the page, not on nothing. The line below says what
    // happened, once.
    if (end.hadKeyboard) setHeadingAsks((count) => count + 1);
  }, []);

  return (
    <main className="rn-page">
      <section className="rn-sheet" aria-labelledby="rn-title">
        <Link to="/" className="rn-back">Venviewer home</Link>
        <p className="rn-kicker">Your account</p>
        <h1 id="rn-title" ref={headingRef} tabIndex={-1}>Remembered allergy notes</h1>
        <p className="rn-lede">
          Notes you asked us to keep for your next event, by ticking &ldquo;{DIETARY_MEMORY_CONSENT.question}&rdquo; beside them.
          Each one fills in your next layout at that venue. They are shown to you alone.
        </p>

        {removed.map((entry) => (
          <p key={entry.id} className="rn-removed" role="status">
            {entry.on === null ? "No longer remembered with your account." : `Removed from your account on ${entry.on}.`}
            {" "}Your next layout at {entry.venueName} will not be filled in.
          </p>
        ))}

        {load.kind === "loading" && <ActivityStatus variant="panel">Loading your remembered notes…</ActivityStatus>}

        {load.kind === "error" && (
          <div className="rn-problem" role="alert">
            <p>Your remembered notes could not be loaded. {load.message}</p>
            <button type="button" className="rn-button" onClick={() => { setAttempt((n) => n + 1); }}>Try again</button>
          </div>
        )}

        {load.kind === "ready" && load.notes.length === 0 && removed.length === 0 && (
          <div className="rn-empty">
            <p>No allergy notes are remembered with your account.</p>
            <p>
              When you add an allergy note to a layout, the box beside it asks whether to keep it for your next event.
              It starts unticked, and nothing is kept unless you tick it.
            </p>
            <Link className="rn-button" to="/plan">Open the planner</Link>
          </div>
        )}

        {load.kind === "ready" && load.notes.length > 0 && (
          <ul className="rn-notes">
            {load.notes.map((note) => <NoteCard key={note.id} note={note} onRemoved={onRemoved} />)}
          </ul>
        )}
      </section>
    </main>
  );
}

/** The page's own next step after a removal that did not go. */
const REMOVE_AGAIN = "Try again, or ask the venue's events team to remove it.";

/** What is said of a removal that failed: that the note was not removed, or,
 *  where no clear answer came, that it may not have been; why, as a sentence
 *  of its own, in plain words where the API gave only its catch-all and closed
 *  with a full stop where the words brought none; then one next step. The
 *  page's own, without the client's "Try again in a moment." before it; or,
 *  when the sign-in has run out, the client's own "please sign in again"
 *  alone, as another go would meet the same. A removal the API took, whose
 *  answer could not be read, is said in the client's words alone. */
function removalFailure(error: unknown): string {
  if (reachedButUnread(error)) return error.message;
  const verdict = saveMayHaveLanded(error) ? "The note may not have been removed." : "The note was not removed.";
  const words = withoutAnotherGo(plainFailureWords(error).trim());
  const why = words === "" ? "The request did not finish." : /[.!?]$/u.test(words) ? words : `${words}.`;
  const signInAgain = error instanceof ApiError && error.status === 401;
  return signInAgain ? `${verdict} ${why}` : `${verdict} ${why} ${REMOVE_AGAIN}`;
}

function NoteCard({ note, onRemoved }: {
  readonly note: RememberedDietaryNote;
  readonly onRemoved: (note: RememberedDietaryNote, end: RemovalEnd) => void;
}): React.ReactElement {
  const [removing, setRemoving] = useState(false);
  /** One removal at a time, whatever the button shows: it is never switched off while it works. */
  const removingRef = useRef(false);
  const cardRef = useRef<HTMLLIElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const consequenceId = `rn-consequence-${note.id}`;

  const remove = async (): Promise<void> => {
    if (removingRef.current) return;
    removingRef.current = true;
    setRemoving(true);
    setProblem(null);
    const leave = (alreadyGone: boolean): void => {
      const at = document.activeElement;
      onRemoved(note, { alreadyGone, hadKeyboard: at === null || at === document.body || cardRef.current?.contains(at) === true });
    };
    try {
      await removeRememberedDietaryNote(note.id);
      leave(false);
    } catch (error) {
      // The API's own answer that the note is not on the account: what the
      // guest asked for is so, whether a removal before this one went through
      // unanswered or the events team took it off.
      if (error instanceof ApiError && error.status === 404 && error.code === "NOT_FOUND") {
        leave(true);
        return;
      }
      removingRef.current = false;
      setProblem(removalFailure(error));
      setRemoving(false);
    }
  };

  return (
    <li className="rn-note" ref={cardRef}>
      <p className="rn-venue">{note.venueName}</p>
      <blockquote className="rn-text">{note.otherAllergies}</blockquote>
      <p className="rn-meta">
        Remembered on {longDate(note.consentedAt, note.venueTimeZone)}
        {note.updatedAt !== note.consentedAt && <> · last saved {longDate(note.updatedAt, note.venueTimeZone)}</>}
        {note.sourceLayout !== null && <> · from your layout &ldquo;{note.sourceLayout.name}&rdquo;</>}
      </p>
      <details className="rn-agreed">
        <summary>What you agreed to</summary>
        <p>{note.consentWording}</p>
        <p>Agreed on {longDate(note.consentedAt, note.venueTimeZone)}.</p>
      </details>
      <div className="rn-actions">
        <button
          type="button"
          className="rn-button"
          aria-disabled={removing || undefined}
          aria-busy={removing}
          aria-describedby={consequenceId}
          onClick={() => { void remove(); }}
        >
          {removing && <ActivityIndicator size={16} />}
          {removing ? "Removing…" : "Remove this note"}
        </button>
        <p id={consequenceId} className="rn-consequence">
          Takes the note off your account now. A layout that already carries it keeps it until {DIETARY_NOTE_RETENTION.daysAfterEvent} days
          after its event; the venue&apos;s events team can take it off sooner if you ask.
        </p>
      </div>
      {problem !== null && (
        <p className="rn-problem" role="alert">{problem}</p>
      )}
    </li>
  );
}
