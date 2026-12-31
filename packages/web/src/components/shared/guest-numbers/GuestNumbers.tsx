import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ArrowUpRight } from "lucide-react";
import type { EventNumberField, EventNumbers, EventNumbersReading, EventNumbersSeen } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getEventNumbers, numbersChangedSinceSeen, setEventNumbers } from "../../../api/events.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { EVENT_WRITE_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { fieldStanding } from "../../../lib/saved-or-yours.js";
import { focusInSight } from "../../../lib/stay-in-sight.js";
import { unsentWords, useUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { SavedOrYours } from "../../dashboard/SavedOrYours.js";
import { ActivityIndicator, ActivityStatus } from "../Activity.js";
import {
  NUMBERS_IN_ORDER, NUMBER_HINTS, NUMBER_LABELS, apartWords, askedWords, changeIn, consequencesOf, countRefusal, countTyped, saidByAll, sameCount, savedWords, sentWith,
  somebodyToTell, typedAs, unreadable,
  type TypedNumbers,
} from "./guest-number-words.js";
import { guestNumbersHref } from "./guest-numbers-link.js";
import "./guest-numbers.css";

// ---------------------------------------------------------------------------
// An event's guest numbers, changed where they are read (T-1081): on a deal,
// an enquiry, a booking and the event's own day. One Save gives them to the
// event, and the event gives the expected one to what holds a copy; the form
// says beforehand which records those are, what keeps its own, who is asked to
// acknowledge it and whom somebody tells (T-1160), with the way to the event's
// day, where they are marked as told. Where a copy says another number than the
// event does, the form says so, and Save brings it along.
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
  /** What a Save gave that had no answer, until the numbers have been read since: nobody can say whether it was saved. */
  readonly inDoubt: EventNumbersSeen | null;
  /** What to say of the last Save, or of what was found on coming back. */
  readonly said: string | null;
}

const isTyped = (draft: Draft): boolean =>
  NUMBERS_IN_ORDER.some((field) => unreadable(draft.typed[field]) || countTyped(draft.typed[field]) !== draft.reading.numbers[field]);

/** Something here is the person's to come back to: words not saved, or a Save that nobody can vouch for. */
const waits = (draft: Draft): boolean => draft.saving || draft.inDoubt !== null || isTyped(draft);

const drafts = unsentWords<Draft>(
  (draft) => (waits(draft) ? 1 : 0),
  (count) => (count === 1 ? "an event's guest numbers" : `the guest numbers of ${String(count)} events`),
);

const newDraft = (reading: EventNumbersReading): Draft => ({ reading, typed: typedAs(reading.numbers), asks: [], saving: false, inDoubt: null, said: null });

/** What is said beside a newer reading: when a box is asked about, when numbers moved and none is, and when they stand as they were. */
interface FoundWords { readonly clash: string; readonly moved: string | null; readonly else: string | null }

/**
 * The draft beside a newer reading: a box nobody typed in takes what is stored,
 * one typed in over a number that moved is asked about. So is one put back to
 * the old number after a Save in doubt: what is stored may be that Save's.
 */
function beside(draft: Draft, reading: EventNumbersReading, words: FoundWords): Draft {
  const typed = { ...draft.typed };
  const now = typedAs(reading.numbers);
  const { take: untouched, ask: typedOver } = fieldStanding<TypedNumbers, EventNumberField>(NUMBERS_IN_ORDER, (field, one, other) => sameCount(one[field], other[field]), {
    shown: typedAs(draft.reading.numbers), now, typed: draft.typed,
  });
  const take = untouched.filter((field) => draft.inDoubt?.[field] === undefined);
  const ask = NUMBERS_IN_ORDER.filter((field) => typedOver.includes(field) || (untouched.includes(field) && !take.includes(field)));
  for (const field of take) typed[field] = now[field];
  const moved = NUMBERS_IN_ORDER.some((field) => reading.numbers[field] !== draft.reading.numbers[field]);
  return { reading, typed, asks: ask, saving: false, inDoubt: null, said: ask.length > 0 ? words.clash : moved ? words.moved : words.else };
}

/** How long a reading of the numbers is waited for, and a Save, which the API may hold until a colleague's is through. */
const READ_LIMIT_MS = 15_000;
const SAVE_LIMIT_MS = 35_000;

const KEPT = "What you typed is kept here. It is not saved yet.";
const EARLIER_IN_DOUBT = "Nobody can say yet whether your earlier Save went through.";
const KEPT_IN_DOUBT = `What you typed is kept here. ${EARLIER_IN_DOUBT}`;
const LET_GO_IN_DOUBT = `${EARLIER_IN_DOUBT} Open the guest numbers again to see how they stand.`;
const UNREAD = "The guest numbers could not be read. Nothing has been changed.";
const UNREAD_IN_DOUBT = "The guest numbers could not be read, so nobody can say yet whether what you typed was saved.";
const IS_SAVED = "What you typed is what is saved now.";
const AS_THEY_STAND = "No answer came to your earlier Save. These are the numbers as they stand now.";
const FOUND_CHANGED = "These numbers have changed since you typed yours. Both are shown.";
const FOUND_MOVED = "These numbers have changed since you typed yours. What is not saved yet is still as you typed it.";
const CHANGED_SINCE = "These numbers were changed after you opened them";
const REFUSED = `${CHANGED_SINCE}, so nothing was saved.`;
const NO_ANSWER_CHANGED = "No answer came, and these numbers have changed since. What is saved now stands beside yours.";
const NO_ANSWER_MOVED = "No answer came, and these numbers have changed since. What is not saved yet is still as you typed it.";
const NO_ANSWER_UNCHANGED = "No answer came, and the numbers stand as they were. Save them again: unchanged, it goes once.";
const AFTER_NO_ANSWER: FoundWords = { clash: NO_ANSWER_CHANGED, moved: NO_ANSWER_MOVED, else: NO_ANSWER_UNCHANGED };
const NO_ANSWER = "No answer came, so nobody can say whether the numbers were saved. Save them again: unchanged, it goes once.";

function refusalWords(failure: unknown): string {
  if (failure instanceof ApiError && failure.status === 403) return "Your account may not change this event's numbers. Nothing was saved.";
  if (failure instanceof ApiError && failure.status === 404) return "This event is no longer there, so nothing was saved.";
  return `Nothing was saved. ${failure instanceof Error ? failure.message : "Try again in a moment."}`;
}

/** Why a second press was refused, and what is known of the one before it: a refusal says nothing of that one. */
function refusedInDoubt(failure: unknown, known: string): string {
  const why = failure instanceof ApiError && failure.status === 403 ? "Your account may not change this event's numbers"
    : failure instanceof Error ? failure.message.replace(/\.$/u, "") : "This Save was refused";
  return `${why}. ${known}`;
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

/** `over` a Save on its way or in doubt, a reading that failed may not say that nothing was changed. */
type Opening = { readonly at: "closed" } | { readonly at: "reading" } | { readonly at: "failed"; readonly over: boolean } | { readonly at: "open" };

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
  /** Said just before that of numbers that a Save made here gave: whoever pressed it has them before them. */
  readonly onSaved?: (numbers: EventNumbers) => void;
  /** What the open form is called, where the place around it is headed "Guest numbers" already. */
  readonly title?: string;
  /** It stands on the event's own page: whom somebody tells is shown right there, and nobody is led to it. */
  readonly onEventPage?: boolean;
}

export function GuestNumbers({ eventId, venueId, eventName, guests, onNumbers, onSaved = () => undefined, title = "Guest numbers", onEventPage = false }: GuestNumbersProps): ReactElement | null {
  const user = useAuthStore((state) => state.user);
  if (eventId === null || eventId === undefined || !mayChange(user, venueId)) return null;
  // Another event is another form, never this one's with its boxes.
  return <NumbersOf key={eventId} eventId={eventId} eventName={eventName} guests={guests} onNumbers={onNumbers} onSaved={onSaved} title={title} onEventPage={onEventPage} />;
}

function NumbersOf({ eventId, eventName, guests, onNumbers, onSaved, title, onEventPage }: Required<Omit<GuestNumbersProps, "eventId" | "venueId">> & { readonly eventId: string }): ReactElement {
  const person = useAuthStore((state) => state.user?.id ?? "");
  const draft = useUnsentWords(drafts, person, eventId);
  const [opening, setOpening] = useState<Opening>({ at: "closed" });
  const [saved, setSaved] = useState<string | null>(null);
  /** Somebody has to be told what was saved last. */
  const [toTell, setToTell] = useState(false);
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
    if (at === null || at === document.body || placeRef.current?.contains(at) === true) focusInSight(target);
  });

  const open = (): void => {
    const turn = asked.current + 1;
    asked.current = turn;
    setSaved(null);
    setToTell(false);
    setOpening({ at: "reading" });
    void readInTime(eventId).then((reading) => {
      if (asked.current !== turn) return;
      const before = drafts.recall(person, eventId);
      if (reading === null) {
        focusNext.current = "button";
        setOpening({ at: "failed", over: before !== null && (before.saving || before.inDoubt !== null) });
        return;
      }
      change((current) => {
        if (current === null) return newDraft(reading);
        if (current.saving) return current;
        const next = beside(current, reading, current.inDoubt !== null ? AFTER_NO_ANSWER : { clash: FOUND_CHANGED, moved: current.said, else: current.said });
        if (next.asks.length > 0 || isTyped(next)) return next;
        return isTyped(current) ? { ...next, said: IS_SAVED } : current.inDoubt !== null ? { ...next, said: AS_THEY_STAND } : next;
      });
      focusNext.current = "form";
      setOpening({ at: "open" });
      const expected = reading.numbers.headcountExpected;
      // An expected number that a Save in doubt gave is on the deal and the enquiry as well.
      if (expected !== guests) onNumbers(reading.numbers, before?.inDoubt?.headcountExpected === expected ? expected : null);
    });
  };
  /** Out of the way: what is typed is kept, or let go. */
  const putAway = (kept: boolean): void => {
    asked.current += 1;
    if (!kept) {
      change(() => null);
      setJudged(new Set());
    }
    const inDoubt = draft !== null && draft.inDoubt !== null;
    setSaved(inDoubt ? (kept ? KEPT_IN_DOUBT : LET_GO_IN_DOUBT) : kept ? KEPT : null);
    focusNext.current = "button";
    setOpening({ at: "closed" });
  };

  const landed = (words: string, { headcountGuaranteed, headcountExpected, headcountSetFor }: EventNumbers, followed: number | null, tells: boolean): void => {
    // The three and nothing else: the answer to a Save says more, and whoever is given them may send them on.
    const numbers: EventNumbers = { headcountGuaranteed, headcountExpected, headcountSetFor };
    change(() => null);
    onSaved(numbers);
    onNumbers(numbers, followed);
    if (!here.current) { useToastStore.getState().addToast(`${eventName}. ${words}`, "success", { person }); return; }
    setSaved(words);
    setToTell(tells);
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
    // An old number put back after a Save in doubt: how it stands is read first, for it may have moved with that Save.
    if (NUMBERS_IN_ORDER.some((field) => draft.inDoubt?.[field] !== undefined && countTyped(draft.typed[field]) === draft.reading.numbers[field])) {
      open();
      return;
    }
    const wanted = sentWith(draft.typed, draft.reading);
    if (wanted === null) { putAway(false); return; }
    const before = draft.reading.numbers;
    const moves = changeIn(draft.typed, before) !== null;
    // A number taken away is not taken from the deal or the enquiry.
    const followed = wanted.given.headcountExpected ?? null;
    change((current) => (current === null ? null : { ...current, saving: true, said: null }));
    const givenUp = new AbortController();
    try {
      const answer = await answeredWithin(setEventNumbers(eventId, wanted, givenUp.signal), SAVE_LIMIT_MS);
      if (!answer.answered) {
        // Called off before the numbers are read: a browser asks a change again on a new line when the old one is dead,
        // and it would be written after the reading that said it was not.
        givenUp.abort();
        throw new Error("No answer came in time.");
      }
      // The list may have changed since the form was opened: an API from before that was asked for answers without it.
      const departments = answer.value.departments ?? draft.reading.departments;
      landed(savedWords(answer.value, moves, departments), answer.value, followed, somebodyToTell(answer.value, moves, departments));
    } catch (failure) {
      const theirs = numbersChangedSinceSeen(failure);
      const refused = theirs === null && !saveMayHaveLanded(failure);
      if (refused && draft.inDoubt === null) {
        stays((current) => ({ ...current, said: refusalWords(failure) }));
        return;
      }
      // How they stand now decides what may be said: read again, with what
      // follows them. Unread, a refusal over a colleague's number still carries
      // the numbers themselves, and any other says nothing of a Save before it.
      const reading = await readInTime(eventId);
      const numbers = reading?.numbers ?? theirs?.numbers ?? null;
      if (numbers === null) {
        stays((current) => (refused ? { ...current, said: refusedInDoubt(failure, EARLIER_IN_DOUBT) }
          : theirs !== null ? { ...current, said: current.inDoubt === null ? `${REFUSED} They could not be read again: save them again in a moment.` : `${CHANGED_SINCE}. ${EARLIER_IN_DOUBT}` }
            : { ...current, inDoubt: { ...current.inDoubt, ...wanted.given }, said: NO_ANSWER }));
        return;
      }
      // The event's own number, sent to bring a copy along, stood there before: only the copy says whether the Save got through.
      const brought = reading === null || followed === null || followed !== before.headcountExpected || saidByAll(reading);
      if (theirs === null && brought && Object.entries(wanted.given).every(([field, count]) => numbers[field as EventNumberField] === count)) {
        const { departments } = reading ?? draft.reading;
        landed(savedWords({ ...numbers, carried: { deal: null, enquiries: [], phases: [] } }, moves, departments), numbers, followed, somebodyToTell(numbers, moves, departments));
        return;
      }
      onNumbers(numbers, null);
      // Over an earlier Save in doubt, the number that stands may be the person's own.
      const over: FoundWords = draft.inDoubt === null ? { clash: REFUSED, moved: REFUSED, else: REFUSED } : { clash: FOUND_CHANGED, moved: FOUND_MOVED, else: FOUND_MOVED };
      stays((current) => beside(current, reading ?? { ...current.reading, numbers }, theirs !== null ? over
        : refused ? { clash: refusedInDoubt(failure, FOUND_CHANGED), moved: refusedInDoubt(failure, FOUND_MOVED), else: refusalWords(failure) }
          : AFTER_NO_ANSWER));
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
    if (draft !== null && !draft.saving) putAway(waits(draft));
  };

  const form = ({ typed, reading, asks, saving, inDoubt, said }: Draft): ReactElement => {
    const readable = !NUMBERS_IN_ORDER.some((field) => unreadable(typed[field]));
    const changed = readable ? changeIn(typed, reading.numbers) : null, wanted = readable ? sentWith(typed, reading) : null;
    const consequences = wanted === null || asks.length > 0 ? null : consequencesOf(reading, wanted.given);
    // Said while the box stands as it was read; a new number is listed with what it changes.
    const apart = countTyped(typed.headcountExpected) === reading.numbers.headcountExpected ? apartWords(reading) : null;
    return (
      <form ref={formRef} className="guest-numbers" aria-labelledby={titleId} noValidate onKeyDown={onKeyDown}
        onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <h3 id={titleId} className="guest-numbers__title">{title}</h3>
        {asks.length > 0 && said !== null ? (
          <SavedOrYours words={said} disabled={saving} onChoose={choose} fields={asks.map((field) => ({
            field, label: NUMBER_LABELS[field],
            saved: typedAs(reading.numbers)[field] === "" ? "Not given" : typedAs(reading.numbers)[field],
            yours: typed[field].trim() === "" ? "Not given" : typed[field],
          }))} />
        ) : null}
        {apart !== null && <p className="guest-numbers__note">{apart}</p>}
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
            {changed !== null && <p className="guest-numbers__note">{askedWords(reading, changed.given)}</p>}
          </div>
        )}
        <div className="guest-numbers__actions">
          <button type="submit" aria-disabled={saving || asks.length > 0} aria-describedby={consequences === null ? undefined : whatId}>
            {saving && <ActivityIndicator size={18} />}
            {saving ? "Saving the numbers…" : "Save the numbers"}
          </button>
          <button type="button" aria-disabled={saving} onClick={() => { if (!saving) putAway(false); }}>
            {changed === null && inDoubt === null && readable ? "Close" : "Discard the change"}
          </button>
        </div>
        <p className="guest-numbers-place__said" role="alert">{asks.length === 0 ? said : null}</p>
      </form>
    );
  };

  // What a reading over a Save on its way could not tell, that Save's own answer has told since.
  const unread = opening.at !== "failed" ? null : !opening.over ? UNREAD : draft !== null && waits(draft) ? UNREAD_IN_DOUBT : null;

  // One place, form or no form, so the line that says what was saved is on the page before it has anything to say.
  return (
    <div ref={placeRef} className="guest-numbers-place">
      {opening.at === "open" && draft !== null ? form(draft) : (
        <>
          {opening.at === "reading" ? <ActivityStatus>Reading the guest numbers…</ActivityStatus> : (
            <button ref={openRef} type="button" className="guest-numbers__open" onClick={open}>
              {unread !== null ? "Try again" : draft !== null && waits(draft) ? "Go on with the guest numbers" : "Change the guest numbers"}
            </button>
          )}
          {unread !== null && <p className="guest-numbers-place__said" role="alert">{unread}</p>}
        </>
      )}
      <p className="guest-numbers-place__said" role="status">{saved ?? ""}</p>
      {/* In a new tab: what is written on this desk stays. */}
      {toTell && !onEventPage && (
        <a className="guest-numbers-place__way" href={guestNumbersHref(eventId)} target="_blank" rel="noreferrer">
          Open the event’s guest numbers <ArrowUpRight size={16} aria-hidden="true" />
          <span className="vv-sr-only"> (opens in a new tab)</span>
        </a>
      )}
    </div>
  );
}
