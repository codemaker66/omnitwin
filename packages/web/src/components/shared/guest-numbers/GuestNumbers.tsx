import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import type { EventNumberField, EventNumbers, EventNumbersReading } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getEventNumbers, numbersChangedSinceSeen, setEventNumbers } from "../../../api/events.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { EVENT_WRITE_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { fieldStanding } from "../../../lib/saved-or-yours.js";
import { unsentWords, useUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { SavedOrYours } from "../../dashboard/SavedOrYours.js";
import { ActivityIndicator, ActivityStatus } from "../Activity.js";
import {
  NUMBERS_IN_ORDER, NUMBER_HINTS, NUMBER_LABELS, changeIn, consequencesOf, countRefusal, countTyped, sameCount, savedWords, typedAs, unreadable,
  type TypedNumbers,
} from "./guest-number-words.js";
import "./guest-numbers.css";

// ---------------------------------------------------------------------------
// An event's guest numbers, changed where they are read (T-1081): on a deal,
// an enquiry, a booking and the event's own day. One Save gives them to the
// event, and the event gives the expected one to what holds a copy; the form
// says beforehand which records those are, what keeps its own, and who is asked
// to acknowledge it.
//
// What is typed is kept for the person while the page is open, wherever they
// go, and stands beside a number that a colleague has saved meanwhile. A Save
// says what was shown, so sent twice it is one change.
// ---------------------------------------------------------------------------

interface Draft {
  /** The numbers and everything beside them as last read. */
  readonly reading: EventNumbersReading;
  readonly typed: TypedNumbers;
  /** Changed by a colleague under what is typed: the person says which it is to be. */
  readonly asks: readonly EventNumberField[];
  readonly saving: boolean;
  /** What to say of the last Save, or of what was found on coming back. */
  readonly said: string | null;
}

const isTyped = (draft: Draft): boolean =>
  NUMBERS_IN_ORDER.some((field) => unreadable(draft.typed[field]) || countTyped(draft.typed[field]) !== draft.reading.numbers[field]);

const drafts = unsentWords<Draft>(
  (draft) => (draft.saving || isTyped(draft) ? 1 : 0),
  (count) => (count === 1 ? "an event's guest numbers" : `the guest numbers of ${String(count)} events`),
);

const newDraft = (reading: EventNumbersReading): Draft => ({ reading, typed: typedAs(reading.numbers), asks: [], saving: false, said: null });

/** The draft beside a newer reading: a box nobody typed in takes what is stored, one typed in over a number that moved is asked about. */
function beside(draft: Draft, reading: EventNumbersReading, words: { readonly clash: string; readonly else: string | null }): Draft {
  const typed = { ...draft.typed };
  const now = typedAs(reading.numbers);
  const { take, ask } = fieldStanding<TypedNumbers, EventNumberField>(NUMBERS_IN_ORDER, (field, one, other) => sameCount(one[field], other[field]), {
    shown: typedAs(draft.reading.numbers), now, typed: draft.typed,
  });
  for (const field of take) typed[field] = now[field];
  return { reading, typed, asks: ask, saving: false, said: ask.length > 0 ? words.clash : words.else };
}

/** How long a reading of the numbers is waited for, and a Save, which the API may hold until a colleague's is through. */
const READ_LIMIT_MS = 15_000;
const SAVE_LIMIT_MS = 35_000;

const KEPT = "What you typed is kept here. It is not saved yet.";
const IS_SAVED = "What you typed is what is saved now.";
const FOUND_CHANGED = "These numbers have changed since you typed yours. Both are shown.";
const REFUSED = "These numbers were changed after you opened them, so nothing was saved.";
const NO_ANSWER_CHANGED = "No answer came, and these numbers have changed since. What is saved now stands beside yours.";
const NO_ANSWER_UNCHANGED = "No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.";
const NO_ANSWER = "No answer came, so nobody can say whether the numbers were saved. Save them again: unchanged, it goes once.";

function refusalWords(failure: unknown): string {
  if (failure instanceof ApiError && failure.status === 403) return "Your account may not change this event's numbers. Nothing was saved.";
  if (failure instanceof ApiError && failure.status === 404) return "This event is no longer there, so nothing was saved.";
  return `Nothing was saved. ${failure instanceof Error ? failure.message : "Try again in a moment."}`;
}

/** The numbers as they stand, or null when they cannot be read in time. */
async function readInTime(eventId: string): Promise<EventNumbersReading | null> {
  const read = await answeredWithin(getEventNumbers(eventId).catch(() => null), READ_LIMIT_MS);
  return read.answered ? read.value : null;
}

/** Whom the API lets change an event's numbers: the venue's administrators, managers and staff, and a Venviewer administrator. */
function mayChange(user: AuthUser | null, venueId: string): boolean {
  if (user === null) return false;
  return user.platformRole === "admin" || (user.venueId === venueId && hasRole(EVENT_WRITE_ROLES, user.role));
}

type Opening = { readonly at: "closed" } | { readonly at: "reading" } | { readonly at: "failed" } | { readonly at: "open" };

export interface GuestNumbersProps {
  /** The event the record belongs to. Without one there is nothing to change here. */
  readonly eventId: string | null | undefined;
  readonly venueId: string;
  /** What the event is called, for a page that shows more than one and for words said after the person has gone on. */
  readonly eventName: string;
  /** The guests the page shows beside this: when the event says another number, the page is told. */
  readonly guests: number | null;
  /**
   * The event's numbers as they stand after a Save, or as found when the page
   * shows others. `followed` is the number that the open deal and enquiry took
   * with this Save, null when they kept their own.
   */
  readonly onNumbers: (numbers: EventNumbers, followed: number | null) => void;
}

export function GuestNumbers({ eventId, venueId, eventName, guests, onNumbers }: GuestNumbersProps): ReactElement | null {
  const user = useAuthStore((state) => state.user);
  if (eventId === null || eventId === undefined || !mayChange(user, venueId)) return null;
  // Another event is another form, never this one's with its boxes.
  return <NumbersOf key={eventId} eventId={eventId} eventName={eventName} guests={guests} onNumbers={onNumbers} />;
}

function NumbersOf({ eventId, eventName, guests, onNumbers }: Omit<GuestNumbersProps, "eventId" | "venueId"> & { readonly eventId: string }): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  const draft = useUnsentWords(drafts, person, eventId);
  const [opening, setOpening] = useState<Opening>({ at: "closed" });
  const [saved, setSaved] = useState<string | null>(null);
  const [judged, setJudged] = useState<ReadonlySet<EventNumberField>>(new Set());
  const titleId = useId(), whatId = useId();
  const placeRef = useRef<HTMLDivElement>(null), openRef = useRef<HTMLButtonElement>(null), formRef = useRef<HTMLFormElement>(null);
  const here = useRef(true), focusNext = useRef<"form" | "button" | EventNumberField | null>(null), asked = useRef(0);
  const change = (next: (current: Draft | null) => Draft | null): void => { drafts.change(person, eventId, next); };

  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  useLayoutEffect(() => {
    const next = focusNext.current;
    if (next === null) return;
    const boxes = formRef.current;
    const target = next === "button" ? openRef.current
      : boxes?.querySelector<HTMLInputElement>(next === "form" ? "input" : `input[name="${next}"]`) ?? null;
    if (target === null) return;
    focusNext.current = null;
    // What held the keyboard here is gone from the page. Somebody who has gone on to something else keeps their place.
    const at = document.activeElement;
    if (at === null || at === document.body || placeRef.current?.contains(at) === true) target.focus();
  });

  const open = (): void => {
    const turn = asked.current + 1;
    asked.current = turn;
    setSaved(null);
    setOpening({ at: "reading" });
    void readInTime(eventId).then((reading) => {
      if (asked.current !== turn) return;
      if (reading === null) {
        setOpening({ at: "failed" });
        return;
      }
      change((current) => {
        if (current === null) return newDraft(reading);
        if (current.saving) return current;
        const next = beside(current, reading, { clash: FOUND_CHANGED, else: current.said });
        return next.asks.length === 0 && isTyped(current) && !isTyped(next) ? { ...next, said: IS_SAVED } : next;
      });
      focusNext.current = "form";
      setOpening({ at: "open" });
      if (reading.numbers.headcountExpected !== guests) onNumbers(reading.numbers, null);
    });
  };
  /** Out of the way: what is typed is kept, or let go. */
  const putAway = (kept: boolean): void => {
    asked.current += 1;
    if (!kept) {
      change(() => null);
      setJudged(new Set());
    }
    setSaved(kept ? KEPT : null);
    focusNext.current = "button";
    setOpening({ at: "closed" });
  };

  const landed = (words: string, numbers: EventNumbers, followed: number | null): void => {
    change(() => null);
    onNumbers(numbers, followed);
    if (!here.current) { useToastStore.getState().addToast(`${eventName}. ${words}`, "success", { person }); return; }
    setSaved(words);
    setJudged(new Set());
    focusNext.current = "button";
    setOpening({ at: "closed" });
  };
  /** Not saved, or nobody can say: the draft stays with the words, and is said aloud where the person has gone on. */
  const stays = (next: (current: Draft) => Draft): void => {
    let words = "";
    change((current) => {
      if (current === null) return null;
      const kept = next({ ...current, saving: false });
      words = kept.said ?? "";
      return kept;
    });
    if (!here.current && words !== "") useToastStore.getState().addToast(`${eventName}. ${words}`, "error", { stay: true, person });
  };

  const save = async (): Promise<void> => {
    if (draft === null || draft.saving || draft.asks.length > 0) return;
    const wrong = NUMBERS_IN_ORDER.find((field) => unreadable(draft.typed[field]));
    if (wrong !== undefined) {
      setJudged(new Set(NUMBERS_IN_ORDER));
      formRef.current?.querySelector<HTMLInputElement>(`input[name="${wrong}"]`)?.focus();
      return;
    }
    const wanted = changeIn(draft.typed, draft.reading.numbers);
    if (wanted === null) { putAway(false); return; }
    // A number taken away is not taken from the deal or the enquiry.
    const followed = wanted.given.headcountExpected ?? null;
    change((current) => (current === null ? null : { ...current, saving: true, said: null }));
    try {
      const answer = await answeredWithin(setEventNumbers(eventId, wanted), SAVE_LIMIT_MS);
      if (!answer.answered) throw new Error("No answer came in time.");
      landed(savedWords(answer.value), answer.value, followed);
    } catch (failure) {
      const theirs = numbersChangedSinceSeen(failure);
      const unheard = theirs === null && saveMayHaveLanded(failure);
      if (theirs === null && !unheard) {
        stays((current) => ({ ...current, said: refusalWords(failure) }));
        return;
      }
      // How they stand now decides what may be said: read again, with what
      // follows them. Unread, a refusal still carries the numbers themselves.
      const reading = await readInTime(eventId);
      const numbers = reading?.numbers ?? theirs?.numbers ?? null;
      if (numbers === null) {
        stays((current) => ({ ...current, said: NO_ANSWER }));
        return;
      }
      if (unheard && Object.entries(wanted.given).every(([field, count]) => numbers[field as EventNumberField] === count)) {
        landed(savedWords({ ...numbers, carried: { deal: null, enquiries: [], phases: [] } }), numbers, followed);
        return;
      }
      onNumbers(numbers, null);
      stays((current) => beside(current, reading ?? { ...current.reading, numbers }, theirs === null
        ? { clash: NO_ANSWER_CHANGED, else: NO_ANSWER_UNCHANGED } : { clash: REFUSED, else: REFUSED }));
    }
  };

  const type = (field: EventNumberField, text: string): void => {
    change((current) => (current === null || current.saving ? current : { ...current, typed: { ...current.typed, [field]: text } }));
  };
  const choose = (field: EventNumberField, choice: "saved" | "yours"): void => {
    if (draft?.asks.length === 1) focusNext.current = field;
    change((current) => (current === null ? null : {
      ...current,
      asks: current.asks.filter((one) => one !== field),
      typed: choice === "yours" ? current.typed : { ...current.typed, [field]: typedAs(current.reading.numbers)[field] },
      said: current.asks.length === 1 ? null : current.said,
    }));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    // Escape puts this form away, and not the drawer or the panel it stands in. What is typed stays.
    if (event.key !== "Escape") return;
    event.stopPropagation();
    if (draft !== null && !draft.saving) putAway(isTyped(draft));
  };

  const form = ({ typed, reading, asks, saving, said }: Draft): ReactElement => {
    const wanted = NUMBERS_IN_ORDER.some((field) => unreadable(typed[field])) ? null : changeIn(typed, reading.numbers);
    const consequences = wanted === null || asks.length > 0 ? null : consequencesOf(reading, wanted.given);
    return (
      <form ref={formRef} className="guest-numbers" aria-labelledby={titleId} noValidate onKeyDown={onKeyDown}
        onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <h3 id={titleId} className="guest-numbers__title">Guest numbers</h3>
        {asks.length > 0 && said !== null ? (
          <SavedOrYours words={said} disabled={saving} onChoose={choose} fields={asks.map((field) => ({
            field, label: NUMBER_LABELS[field],
            saved: typedAs(reading.numbers)[field] === "" ? "Not given" : typedAs(reading.numbers)[field],
            yours: typed[field].trim() === "" ? "Not given" : typed[field],
          }))} />
        ) : null}
        <div className="guest-numbers__boxes">
          {NUMBERS_IN_ORDER.map((field) => {
            const fault = judged.has(field) && unreadable(typed[field]) ? countRefusal(typed[field]) : null;
            const hintId = `${titleId}-${field}-hint`, faultId = `${titleId}-${field}-fault`;
            return (
              <div key={field} className="guest-numbers__box">
                <label htmlFor={`${titleId}-${field}`}>{NUMBER_LABELS[field]}</label>
                <input id={`${titleId}-${field}`} name={field} inputMode="numeric" autoComplete="off" value={typed[field]} readOnly={saving}
                  placeholder="Not given" aria-invalid={fault !== null} aria-describedby={fault === null ? hintId : `${faultId} ${hintId}`}
                  onChange={(event) => { type(field, event.target.value); }}
                  onBlur={() => { setJudged((current) => new Set([...current, field])); }} />
                {fault !== null && <p id={faultId} className="guest-numbers__fault">{fault}</p>}
                <p id={hintId} className="guest-numbers__hint">{NUMBER_HINTS[field]}</p>
              </div>
            );
          })}
        </div>
        {consequences !== null && (
          <div id={whatId} className="guest-numbers__what">
            {consequences.short !== null && <p className="guest-numbers__note">{consequences.short}</p>}
            {consequences.follow.length > 0 && (
              <div>
                <h4 className="guest-numbers__heading">Changes with it</h4>
                <dl className="guest-numbers__follow">
                  {consequences.follow.map((record) => (
                    <div key={record.id}>
                      <dt>{record.name}</dt>
                      <dd>{record.was ?? "None"} to <strong>{record.now ?? "none"}</strong></dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            {consequences.keep.length > 0 && (
              <div>
                <h4 className="guest-numbers__heading">Stays as it is</h4>
                <ul className="guest-numbers__keep">{consequences.keep.map((record) => <li key={record.id}>{record.words}</li>)}</ul>
              </div>
            )}
            <p className="guest-numbers__note">The floor will be asked to acknowledge it.</p>
          </div>
        )}
        <div className="guest-numbers__actions">
          <button type="submit" aria-disabled={saving || asks.length > 0} aria-describedby={consequences === null ? undefined : whatId}>
            {saving && <ActivityIndicator size={18} />}
            {saving ? "Saving the numbers…" : "Save the numbers"}
          </button>
          <button type="button" aria-disabled={saving} onClick={() => { if (!saving) putAway(false); }}>
            {wanted === null && !NUMBERS_IN_ORDER.some((field) => unreadable(typed[field])) ? "Close" : "Discard the change"}
          </button>
        </div>
        <p className="guest-numbers-place__said" role="alert">{asks.length === 0 ? said : null}</p>
      </form>
    );
  };

  // One place, form or no form, so the line that says what was saved is on the page before it has anything to say.
  return (
    <div ref={placeRef} className="guest-numbers-place">
      {opening.at === "open" && draft !== null ? form(draft) : (
        <>
          {opening.at === "reading" ? <ActivityStatus>Reading the guest numbers…</ActivityStatus> : (
            <button ref={openRef} type="button" className="guest-numbers__open" onClick={open}>
              {opening.at === "failed" ? "Try again" : draft !== null && (draft.saving || isTyped(draft)) ? "Go on with the guest numbers" : "Change the guest numbers"}
            </button>
          )}
          {opening.at === "failed" && <p className="guest-numbers-place__said" role="alert">The guest numbers could not be read. Nothing has been changed.</p>}
        </>
      )}
      <p className="guest-numbers-place__said" role="status">{saved ?? ""}</p>
    </div>
  );
}
