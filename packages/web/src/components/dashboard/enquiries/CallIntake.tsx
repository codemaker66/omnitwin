import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type ReactNode, type RefObject } from "react";
import { ArrowLeft, X } from "lucide-react";
import type { LoggedCall } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getCalendar } from "../../../api/diary.js";
import { findKnownCallers, logCall, readCallSentence } from "../../../api/enquiry-intake.js";
import { boardRange } from "../../../pages/diary/lib/board-time.js";
import { dayAnswer, freeRoomsSaid, type DayAnswerRoom } from "../../../pages/diary/lib/day-answer.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { answerUnknown } from "../answer-unknown.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import {
  callerHeldBy, callerOf, callFields, callProblems, callRequest, callTitle, choiceStanding, isCallWritten, newCall, noteDiffers,
  notInAField, OCCASION_CHOICES, readingSaid, sentenceToRead, whereItGoes, whyGuessed, withCaller, withField, withFieldFromNote,
  withReading, withSentence,
  type CallField, type CallProblem, type CallWords, type EarlierPress,
} from "./call-draft.js";
import { eventDateLong, venueCalendarDate } from "./enquiry-desk-format.js";
import { useSettledRead } from "./use-settled-read.js";
import "./CallIntake.css";

// ---------------------------------------------------------------------------
// "Log a call" (T-1024): somebody rings, and a member of the office writes
// one note, as on a pad. The note is read back as fields that can be put
// right, with whether the venue knows the caller and what the Diary says of
// the day, while the caller is still there to ask. "Log it" keeps it as an
// enquiry. Nothing is sent to the caller.
//
// The call is kept in desk-words.ts with a key made for it, and is sent under
// that key: closed, left for another desk or sent twice after a lost answer,
// it is one call. What an earlier press came to is kept with it, so that a
// call come back to never says more than is known of it.
// ---------------------------------------------------------------------------

/** Reads the note once the typing pauses. */
const READ_SETTLE_MS = 350;
const LOOKUP_SETTLE_MS = 200;
const LATEST_DAY = "9999-12-31";

const LOST = "No answer came, so nobody can tell yet whether the call was logged. When the connection is back, press Log it again: it is never logged twice.";

/** True too when it is a colleague who has changed the enquiry since. */
const IN_THE_LIST = "This call is already in the list. What stands there differs from what is written here.";

/** What came of a press, said beside the button. */
interface Outcome {
  /** "wait" is only a reason to press again in a moment. */
  readonly tone: "wait" | "look" | "failed";
  readonly says: string;
}

/** Venviewer looks for an earlier press before it refuses with one of these: there was none. */
const NEVER_LOGGED: ReadonlySet<string> = new Set(["PERSON_CHANGED", "SPACE_VENUE_MISMATCH", "VENUE_HAS_NO_ROOM"]);

function madeBefore(error: ApiError): string | undefined {
  const { body } = error;
  if (typeof body !== "object" || body === null || !("enquiryId" in body)) return undefined;
  return typeof body.enquiryId === "string" ? body.enquiryId : undefined;
}

/** What an earlier press came to, once this one has failed too. */
function earlierAfter(error: unknown, earlier: EarlierPress): EarlierPress {
  if (typeof earlier === "object" && earlier !== null) return earlier;
  if (answerUnknown(error) || !(error instanceof ApiError)) return "unanswered";
  if (error.code === "IDEMPOTENCY_KEY_REUSED") return { enquiryId: madeBefore(error) };
  return NEVER_LOGGED.has(error.code) ? null : earlier;
}

/** Why this press logged nothing, in words the person can act on, and no more than is known of an earlier one. */
function refusalSaid(error: ApiError, earlier: EarlierPress): string {
  switch (error.code) {
    case "PERSON_CHANGED":
      return "That person’s record was merged or removed a moment ago, so nothing was logged. Check who the caller is, then press Log it.";
    case "SPACE_VENUE_MISMATCH":
      return "That room is no longer in use, so nothing was logged. Choose another room, or none.";
    case "VENUE_HAS_NO_ROOM":
      return "Nothing was logged: the venue has no room in use yet, and an enquiry is kept with one. Add a room first.";
    default:
  }
  const so = earlier === null ? "nothing was logged" : "nobody can tell yet whether the call was logged";
  if (error.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab, then press Log it: what you wrote stays here.`;
  if (error.status === 403) return `Your account may not log calls for this venue, so ${so}.`;
  if (error.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press Log it.`;
  return `Venviewer could not take the call as it is, so ${so}. Check the fields, then press Log it.`;
}

interface FieldRowProps {
  readonly field: CallField;
  readonly label: string;
  readonly words: CallWords;
  readonly problem: string | null;
  readonly wide?: boolean;
  /** Something the person should know of what the field holds. */
  readonly aside?: ReactNode;
  readonly onTakeNote: (field: CallField) => void;
  readonly children: (control: { readonly id: string; readonly "aria-describedby": string | undefined; readonly "aria-invalid": true | undefined }) => ReactNode;
}

/** A field with what has to be said of it: what is wrong, why it is a guess, and what the note says instead. */
function FieldRow({ field, label, words, problem, wide = false, aside = null, onTakeNote, children }: FieldRowProps): ReactElement {
  const id = useId();
  const saidId = `${id}-said`;
  const guess = whyGuessed(words, field);
  const differs = noteDiffers(words, field);
  const says = problem !== null || guess !== null || differs !== null || aside !== null;
  return (
    <div className={`call-field${wide ? " call-field--wide" : ""}`} data-field={field} data-guess={guess === null ? undefined : true}>
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": says ? saidId : undefined, "aria-invalid": problem === null ? undefined : true })}
      {says && (
        <div className="call-field__said" id={saidId}>
          {problem !== null && <p className="call-field__problem">{problem}</p>}
          {guess !== null && <p><strong>Check this.</strong> {guess}</p>}
          {typeof aside === "string" ? <p>{aside}</p> : aside}
          {differs !== null && (
            <p>
              The note says {differs}.{" "}
              <button type="button" className="call-link" onClick={() => { onTakeNote(field); }}
                aria-label={`Use that, what the note says for ${label.toLowerCase()}: ${differs}`}>Use that</button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** The Diary's answer for the day in a line or two, the room they want first: it stands at the date, where the person is looking. */
function daySaid(iso: string, rooms: readonly DayAnswerRoom[], spaceId: string): string {
  const day = eventDateLong(iso) ?? iso;
  if (rooms.length === 0) return `${day}. The Diary has no rooms to show.`;
  const asked = rooms.length > 1 && rooms.some((room) => !room.free) ? rooms.find((room) => room.id === spaceId) : undefined;
  return `${asked === undefined ? "" : `${freeRoomsSaid([asked], true)}. `}${freeRoomsSaid(rooms, true)} on ${day}.`;
}

/** The day room by room: the room they want, then what is taken, then what is free. */
function DayInDiary({ rooms, spaceId }: { readonly rooms: readonly DayAnswerRoom[]; readonly spaceId: string }): ReactElement {
  const asked = rooms.find((room) => room.id === spaceId);
  const rest = rooms.filter((room) => room !== asked);
  const shown = [...(asked === undefined ? [] : [asked]), ...rest.filter((room) => !room.free)];
  const free = rest.filter((room) => room.free);
  return (
    <>
      <dl className="enq-diary__rooms">
        {shown.map((room) => (
          <div key={room.id} className="enq-diary__room">
            <dt>
              <span>{room.name}</span>
              {room === asked && <span className="enq-diary__tag">asked for</span>}
            </dt>
            {room.lines.map((line) => <dd key={line.key} data-kind={line.kind}>{line.text}</dd>)}
          </div>
        ))}
      </dl>
      {free.length > 0 && <p className="call-day__free">Free: {free.map((room) => room.name).join(", ")}.</p>}
    </>
  );
}

export interface CallIntakeProps {
  /** What the call is kept under on this page. */
  readonly record: string;
  readonly venueId: string;
  /** The venue whose Diary this person reads; null when they read none. */
  readonly diaryVenueId: string | null;
  /** The venue's rooms by id; undefined while they are read, null when they could not be. */
  readonly rooms: ReadonlyMap<string, { readonly name: string }> | null | undefined;
  readonly nowMs: number;
  readonly layout: "wide" | "single";
  readonly headingRef: RefObject<HTMLHeadingElement>;
  readonly onClose: () => void;
  /** The call is kept; `here` is whether the person is still looking at it. */
  readonly onLogged: (logged: LoggedCall, whom: string, here: boolean) => void;
  /** Opens the enquiry an earlier press of this call made. */
  readonly onOpenEnquiry: (enquiryId: string) => void;
  /** Keeps these words as a call of its own. */
  readonly onAnother: () => void;
}

export function CallIntake({ record, venueId, diaryVenueId, rooms, nowMs, layout, headingRef, onClose, onLogged, onOpenEnquiry, onAnother }: CallIntakeProps): ReactElement {
  const id = useId();
  const person = useAuthStore((store) => store.user?.id ?? "");
  const addToast = useToastStore((store) => store.addToast);
  const [kept] = useDeskWords("call", record);
  const words = kept ?? newCall(venueId);
  const fields = callFields(words);
  const formRef = useRef<HTMLFormElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const [tried, setTried] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Pressed while the caller was still being looked up: it goes once that is
  // done. A press is a thing of its own and is taken once: the box can be
  // drawn again, emptied by the call it sent, before React has let go of it.
  const [pressed, setPressed] = useState<symbol | null>(null);
  const takenPress = useRef<symbol | null>(null);
  const lookingUp = pressed !== null;
  const [letGo, setLetGo] = useState<CallWords | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    noteRef.current?.focus();
    return () => { here.current = false; };
  }, []);

  const change = useCallback((to: (current: CallWords) => CallWords): void => {
    const next = to(recallWords(person, "call", record) ?? newCall(venueId));
    keepWords(person, "call", record, isCallWritten(next) || !next.spoke ? next : null);
  }, [person, record, venueId]);
  const write = (to: (current: CallWords) => CallWords): void => {
    setOutcome(null);
    setPressed(null);
    setLetGo(null);
    change(to);
  };
  const setField = (field: CallField, value: string, unfinished = false): void => {
    write((current) => withField(current, field, value, unfinished));
  };
  // A date half typed changes nothing the page can hold, so it is looked for
  // when the box is left too; a box only passed through is left as it was.
  const readDate = (input: HTMLInputElement): void => {
    if (input.value !== fields.date || input.validity.badInput !== words.dateUnfinished) setField("date", input.value, input.validity.badInput);
  };
  const takeNote = (field: CallField): void => {
    write((current) => withFieldFromNote(current, field));
    formRef.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select)`)?.focus();
  };

  // The note, read once the typing pauses. A reading is kept with the words,
  // so a call come back to shows what it showed.
  const toRead = sentenceToRead(words);
  const reading = useSettledRead(toRead, (sentence, signal) => readCallSentence(venueId, sentence, signal), READ_SETTLE_MS);
  useEffect(() => {
    const read = reading.value;
    if (toRead === null || read === null) return;
    change((current) => withReading(current, toRead, read));
  }, [toRead, reading.value, change]);
  const stillReading = toRead !== null && reading.status !== "failed";

  // Whoever the venue knows at that number or address.
  const held = callerHeldBy(fields);
  const heldKey = held === null ? null : JSON.stringify([held.phone, held.email]);
  const lookup = useSettledRead(heldKey, (_key, signal) => findKnownCallers(venueId, held ?? { phone: null, email: null }, signal), LOOKUP_SETTLE_MS);
  const known = lookup.value;
  const caller = callerOf(words, known);
  // With no answer, a choice that stands is named from the people it was made among.
  const among = known ?? (caller === null ? null : words.caller?.known ?? null);

  // The day, as the Diary has it.
  const problems = callProblems(words);
  const day = fields.date !== "" && !problems.some((problem) => problem.at === "date") ? fields.date : null;
  const readsDiary = diaryVenueId === venueId;
  const diary = useSettledRead(readsDiary ? day : null, async (iso, signal) => {
    const range = boardRange(Date.parse(`${iso}T12:00:00.000Z`), "day");
    const calendar = await getCalendar(venueId, new Date(range.fromMs).toISOString(), new Date(range.toMs).toISOString(), signal);
    return dayAnswer(calendar.entries, calendar.rooms, { startMs: range.fromMs, endMs: range.toMs }, Date.now());
  }, LOOKUP_SETTLE_MS);
  const today = venueCalendarDate(new Date(nowMs).toISOString());
  const past = day !== null && today !== null && day < today;
  // The day in words, to be read back to the caller, with what the Diary has on it.
  const dayLine = day === null ? null : (
    <div className="call-day-line">
      <p aria-live="polite">
        {diary.value === null ? `${eventDateLong(day) ?? day}.` : daySaid(day, diary.value, fields.spaceId)}
        {past && " That day has passed."}
      </p>
      {diary.status === "waiting" && <p className="call-day-line__reading"><ActivityIndicator size={14} /> Reading the Diary…</p>}
      {diary.status === "failed" && (
        <p>
          The Diary could not be read for that day.{" "}
          <button type="button" className="call-link" onClick={diary.again}>Read it again</button>
        </p>
      )}
    </div>
  );

  const inTheList = words.earlier !== null && words.earlier !== "unanswered" ? words.earlier : null;
  const shown: Outcome | null = outcome
    ?? (words.earlier === null || words.sending ? null : { tone: "failed", says: inTheList === null ? LOST : IN_THE_LIST });

  const problemAt = (at: CallProblem["at"]): string | null => tried ? problems.find((problem) => problem.at === at)?.says ?? null : null;

  // "One moment" is over once the note has been read.
  useEffect(() => {
    if (!stillReading) setOutcome((current) => current?.tone === "wait" ? null : current);
  }, [stillReading]);

  const send = async (): Promise<void> => {
    const sent: CallWords = { ...words, sending: true };
    const whom = callTitle(words);
    keepWords(person, "call", record, sent);
    setOutcome(null);
    try {
      const logged = await logCall(venueId, callRequest(words, known), words.key);
      keepWords(person, "call", record, null);
      onLogged(logged, whom, here.current);
    } catch (error) {
      const earlier = earlierAfter(error, words.earlier);
      // Whoever was chosen has no record any more: the choice goes, or every press after it would be refused.
      const gone = error instanceof ApiError && error.code === "PERSON_CHANGED";
      amendWords(person, "call", record, (current) => ({ ...current, sending: false, earlier, ...(gone ? { caller: null } : {}) }));
      if (!here.current) {
        addToast(earlier === null
          ? `The call from ${whom} was not logged. It is kept on the Enquiries desk.`
          : earlier === "unanswered"
            ? `No answer came for the call from ${whom}, so nobody can tell yet whether it was logged. It is kept on the Enquiries desk: open it and press Log it again. It is never logged twice.`
            : `The call from ${whom} is already in the list. What stands there differs from what you wrote, which is kept on the Enquiries desk.`, "error", { person, stay: true });
        return;
      }
      // The call keeps these two, and the box says them from there.
      if (answerUnknown(error) || !(error instanceof ApiError) || error.code === "IDEMPOTENCY_KEY_REUSED") return;
      if (gone) lookup.again();
      setOutcome({ tone: "failed", says: refusalSaid(error, earlier) });
    }
  };

  // The venue knows somebody there whom the person has not said anything of. The press stops for them once:
  // whatever was said of other people is let go, so the next press sends whoever is chosen then.
  const stopForWhoRang = (): void => {
    change((current) => ({ ...current, caller: null }));
    setOutcome({ tone: "look", says: "The venue already knows somebody who can be reached there. Check who rang, then press Log it." });
    const choices = [...formRef.current?.querySelectorAll<HTMLInputElement>(".call-known input") ?? []];
    (choices.find((choice) => choice.checked) ?? choices[0])?.focus();
  };

  const press = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (words.sending || lookingUp) return;
    if (stillReading) {
      setOutcome({ tone: "wait", says: "One moment: your note is still being read. Check the fields, then press Log it." });
      return;
    }
    setTried(true);
    const first = problems[0];
    if (first !== undefined) {
      setOutcome(null);
      if (first.at === "sentence") noteRef.current?.focus();
      else formRef.current?.querySelector<HTMLElement>(`[data-field="${first.at}"] :is(input, select)`)?.focus();
      return;
    }
    setOutcome(null);
    if (lookup.status === "waiting") setPressed(Symbol("press"));
    // Said of the people at another number: it is no answer for those who are shown now.
    else if (known !== null && known.people.length > 0 && words.caller !== null && choiceStanding(words, known) === null) stopForWhoRang();
    else void send();
  };
  // The lookup landed after the press. Whoever it found has not been seen yet,
  // so the call goes only when it found nobody, or the person had chosen already.
  useEffect(() => {
    if (pressed === null || pressed === takenPress.current || words.sending || lookup.status === "waiting") return;
    takenPress.current = pressed;
    setPressed(null);
    if (known === null || known.people.length === 0 || choiceStanding(words, known) !== null) {
      void send();
      return;
    }
    stopForWhoRang();
  });

  const discard = (): void => {
    setLetGo(words);
    setTried(false);
    setOutcome(null);
    setPressed(null);
    keepWords(person, "call", record, null);
    noteRef.current?.focus();
  };

  const roomChoices = [...(rooms ?? new Map<string, { readonly name: string }>())].map(([key, room]) => ({ key, name: room.name }));
  const readRoom = words.read?.reading.room?.value;
  if (readRoom !== undefined && !roomChoices.some((room) => room.key === readRoom.spaceId)) roomChoices.push({ key: readRoom.spaceId, name: readRoom.name });
  const unplaced = notInAField(words);
  const sentenceProblem = problemAt("sentence");

  return (
    <section className="enq-panel call-intake" data-register="forest" aria-labelledby={`${id}-title`}>
      <form ref={formRef} className="enq-panel__body" onSubmit={press} noValidate>
        <div className="enq-panel__bar">
          {layout === "single"
            ? <button type="button" className="enq-back" onClick={onClose}><ArrowLeft size={16} aria-hidden="true" /> Back to enquiries</button>
            : <span className="enq-eyebrow call-intake__eyebrow">By phone</span>}
          {layout === "wide" && (
            <button type="button" className="enq-close" onClick={onClose} aria-label={isCallWritten(words) ? "Close, and keep what you wrote" : "Close"} aria-keyshortcuts="Escape">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        <h2 className="enq-panel__name" id={`${id}-title`} ref={headingRef} tabIndex={-1}>Log a call</h2>

        <fieldset className="call-intake__all" disabled={words.sending}>
          <legend className="vv-sr-only">The call</legend>
          <div className="call-note">
            <label htmlFor={`${id}-note`}>What they said</label>
            <textarea id={`${id}-note`} ref={noteRef} rows={3} value={words.sentence} aria-describedby={`${id}-hint`}
              aria-invalid={sentenceProblem === null ? undefined : true}
              onChange={(event) => { const { value } = event.target; write((current) => withSentence(current, value)); }} />
            <div className="call-note__under">
              <p className="call-note__hint" id={`${id}-hint`}>
                {sentenceProblem !== null ? <span className="call-field__problem">{sentenceProblem}</span>
                  : words.sentence.trim() === "" && "Write it as you would on a pad: who, their number, what for, when, how many, which room."}
              </p>
              <div className="call-note__state">
                {stillReading && <><ActivityIndicator size={16} /><span>Reading the note…</span></>}
                {reading.status === "failed" && (
                  <p role="alert">
                    The note could not be read just now. Fill in the fields yourself, or{" "}
                    <button type="button" className="call-link" onClick={reading.again}>read it again</button>.
                  </p>
                )}
                {!stillReading && words.read !== null && (
                  <p>
                    {unplaced.length > 0 && `Not in a field: ${unplaced.map((part) => `“${part}”`).join(", ")}. `}
                    The whole note is kept with the enquiry.
                  </p>
                )}
              </div>
            </div>
            <p className="vv-sr-only" role="status">{words.read === null || stillReading ? "" : readingSaid(words.read.reading)}</p>
          </div>

          <div className="call-fields">
            <FieldRow field="name" label="Name" words={words} problem={problemAt("name")} onTakeNote={takeNote}>
              {(control) => <input {...control} type="text" autoComplete="off" value={fields.name} onChange={(event) => { setField("name", event.target.value); }} />}
            </FieldRow>
            <FieldRow field="phone" label="Phone" words={words} problem={problemAt("phone")} onTakeNote={takeNote}>
              {(control) => <input {...control} type="tel" autoComplete="off" value={fields.phone} onChange={(event) => { setField("phone", event.target.value); }} />}
            </FieldRow>
            <FieldRow field="date" label="Date of the event" words={words} problem={problemAt("date")} aside={dayLine} onTakeNote={takeNote}>
              {(control) => <input {...control} type="date" max={LATEST_DAY} value={fields.date}
                onChange={(event) => { readDate(event.currentTarget); }} onBlur={(event) => { readDate(event.currentTarget); }} />}
            </FieldRow>
            <FieldRow field="guests" label="Guests" words={words} problem={problemAt("guests")} onTakeNote={takeNote}>
              {(control) => <input {...control} type="text" inputMode="numeric" autoComplete="off" value={fields.guests} onChange={(event) => { setField("guests", event.target.value); }} />}
            </FieldRow>
            <FieldRow field="occasion" label="Occasion" words={words} problem={problemAt("occasion")} onTakeNote={takeNote}>
              {(control) => (
                <select {...control} value={fields.occasion} onChange={(event) => { setField("occasion", event.target.value); }}>
                  <option value="">Not said</option>
                  {OCCASION_CHOICES.map((choice) => <option key={choice.key} value={choice.key}>{choice.label}</option>)}
                </select>
              )}
            </FieldRow>
            <FieldRow field="spaceId" label="Room" words={words} problem={problemAt("spaceId")} onTakeNote={takeNote}
              aside={rooms === null ? "The venue’s rooms could not be read, so only one named in the note can be chosen." : null}>
              {(control) => (
                <select {...control} value={fields.spaceId} onChange={(event) => { setField("spaceId", event.target.value); }}>
                  <option value="">None named</option>
                  {roomChoices.map((room) => <option key={room.key} value={room.key}>{room.name}</option>)}
                </select>
              )}
            </FieldRow>
            <FieldRow field="email" label="Email" wide words={words} problem={problemAt("email")} onTakeNote={takeNote}>
              {(control) => <input {...control} type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={fields.email}
                onChange={(event) => { setField("email", event.target.value); }} />}
            </FieldRow>
          </div>

          {known !== null && known.people.length > 0 && (
            <fieldset className="enq-section call-known">
              <legend>{known.people.length === 1 ? "Is this the caller?" : "Is the caller one of these?"}</legend>
              {known.people.map((one) => (
                <label key={one.contactId} className="call-choice">
                  <input type="radio" name={`${id}-caller`} checked={caller !== null && caller !== "new" && caller.contactId === one.contactId}
                    onChange={() => { write((current) => withCaller(current, { contactId: one.contactId }, known)); }} />
                  <span>
                    <strong>{one.name}</strong>{one.organisationName === null ? "" : `, ${one.organisationName}`}
                    <small>{one.matchedBy.length === 2 ? "Holds this number and this email" : one.matchedBy[0] === "email" ? "Holds this email" : "Holds this number"}</small>
                  </span>
                </label>
              ))}
              <label className="call-choice">
                <input type="radio" name={`${id}-caller`} checked={caller === "new"} onChange={() => { write((current) => withCaller(current, "new", known)); }} />
                <span><strong>Somebody else</strong><small>They get a record of their own</small></span>
              </label>
              {known.more && <p className="enq-next__hint">More people hold it than are listed here.</p>}
              {caller === null && <p className="enq-next__hint">Choose one if you can. If you choose nobody, the call is kept and joins no record.</p>}
            </fieldset>
          )}
          {lookup.status === "failed" && (
            <p className="call-aside">
              Whether the venue knows them could not be looked up. The call can still be logged:{" "}
              {caller === null
                ? "Venviewer looks once more as it is kept, and then says whose record it joined."
                : "what you said of the caller stands."}{" "}
              <button type="button" className="call-link" onClick={lookup.again}>Look again</button>
            </p>
          )}

          {diary.value?.some((room) => !room.free) === true && (
            <section className="enq-section call-day" aria-labelledby={`${id}-day`}>
              <h3 id={`${id}-day`}>That day in the Diary</h3>
              <DayInDiary rooms={diary.value} spaceId={fields.spaceId} />
            </section>
          )}

          <fieldset className="enq-section call-spoke">
            <legend>Did you speak to them?</legend>
            <label className="call-choice">
              <input type="radio" name={`${id}-spoke`} checked={words.spoke} onChange={() => { write((current) => ({ ...current, spoke: true })); }} />
              <span><strong>Yes</strong><small>The call is recorded as the first reply</small></span>
            </label>
            <label className="call-choice">
              <input type="radio" name={`${id}-spoke`} checked={!words.spoke} onChange={() => { write((current) => ({ ...current, spoke: false })); }} />
              <span><strong>No, they left a message</strong><small>It waits for a reply with the others</small></span>
            </label>
          </fieldset>
        </fieldset>

        <div className="call-intake__foot">
          <div role="alert">{shown !== null && shown.tone !== "wait" && <p className={shown.tone === "look" ? "call-intake__wait" : "enq-confirm__error"}>{shown.says}</p>}</div>
          <p className="call-intake__wait" role="status">{shown?.tone === "wait" ? shown.says : ""}</p>
          {inTheList !== null && !words.sending && (
            <div className="enq-actions">
              {inTheList.enquiryId !== undefined && (
                <button type="button" className="enq-quiet" onClick={() => { if (inTheList.enquiryId !== undefined) onOpenEnquiry(inTheList.enquiryId); }}>Open that enquiry</button>
              )}
              <button type="button" className="enq-quiet" onClick={() => { setOutcome(null); onAnother(); }}>Keep this as another call</button>
            </div>
          )}
          <div className="enq-actions">
            <button type="submit" className="enq-cta" aria-disabled={words.sending || lookingUp} aria-busy={words.sending || lookingUp}>
              {(words.sending || lookingUp) && <ActivityIndicator size={18} />}
              {words.sending ? "Logging the call…" : lookingUp ? "Looking them up…" : "Log it"}
            </button>
            {isCallWritten(words) && !words.sending && <button type="button" className="enq-quiet" onClick={discard}>Discard</button>}
            {letGo !== null && (
              <button type="button" className="enq-quiet" onClick={() => { keepWords(person, "call", record, letGo); setLetGo(null); }}>Undo discard</button>
            )}
          </div>
          {letGo?.earlier === "unanswered" && <p className="enq-next__hint">What you discarded may be in the list already: no answer came when it was logged.</p>}
          <p className="enq-next__hint">{whereItGoes(caller, among)}</p>
        </div>
      </form>
    </section>
  );
}
