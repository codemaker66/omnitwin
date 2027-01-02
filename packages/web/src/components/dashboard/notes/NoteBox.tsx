import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { X } from "lucide-react";
import { NOTE_SEARCH_MAX, NOTE_TAKE_BACK_MINUTES, type NoteAbout, type NoteSubject } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { findNoteAbout, keepNote, type NoteThing } from "../../../api/notes.js";
import { useEscapeToClose, useFocusTrap } from "../../../lib/use-focus-trap.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ActivityIndicator } from "../../shared/Activity.js";
import { answerUnknown } from "../answer-unknown.js";
import { amendWords, keepWords, recallWords, useDeskWords } from "../desk-words.js";
import { newCall, withSentence } from "../enquiries/call-draft.js";
import { useSettledRead } from "../enquiries/use-settled-read.js";
import {
  asAnotherNote, choicesOf, enoughToFind, inTouchSaid, isNoteWritten, namedInstead, newNote, noteRequest, noteSort, openedOn, openedSince,
  placeWords, sameSubject, severalSaid, subjectDetail, subjectOf, tooLongBy, withAbout, withOpened, withSubject, withWords, wordsToLookUp,
  type EarlierNotePress, type NamedInstead as Named, type NoteSort, type NoteWords,
} from "./note-draft.js";
import { noteKept, takeBack, useJustKept, useOnWayBack, type JustKept, type TakeBackEnd } from "./note-records.js";
import "./NoteBox.css";

// ---------------------------------------------------------------------------
// "Write down" (T-1103), opened from the staff header on any page: one field,
// as on the pad by the phone. Who or what the words are about is looked up
// from the record that is open and from the names in them, and stands on the
// screen before anything is kept, because the button names it. Two that fit
// alike are both shown and neither is taken. With a record open, its words are
// waited for all the same, and somebody else they name is shown beside it: the
// phone rings about one client while another's file is on the screen.
//
// The words are kept in desk-words.ts under the person and the venue, with
// the key they are sent under: closed, left for another page or sent twice
// after a lost answer, it is one note. They are only ever sent in the body of
// a request, and never stand in an address.
// ---------------------------------------------------------------------------

/** Looks the words up once the typing pauses. */
const WORDS_SETTLE_MS = 350;
const SEARCH_SETTLE_MS = 200;

/** The record that is open, following somebody merged to the record they are on now; nothing where it has gone or is not theirs to write on. */
async function lookAtOpen(venueId: string, thing: NoteThing, signal: AbortSignal, steps = 5): Promise<readonly NoteSubject[]> {
  try {
    return (await findNoteAbout(venueId, { on: { kind: thing.kind, id: thing.id } }, signal)).found;
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    const into = error.code === "MERGED" ? mergedInto(error) : null;
    if (into !== null && steps > 0) return lookAtOpen(venueId, { kind: "contact", id: into }, signal, steps - 1);
    if (error.status === 404 || error.status === 403) return [];
    throw error;
  }
}

const LOST = "No answer came, so nobody can tell yet whether the note was kept. When the connection is back, press Keep again: it is never kept twice.";
const DIFFERS = "An earlier press sent this note, and what it sent is not what is written here now. Look on the record for what stands there, or keep this as another note.";
const WHO_FIRST = "Say who or what it is about, then press Keep.";

/** What came of a press, said above the button. "look" is something to put right first. */
interface Outcome {
  readonly tone: "look" | "failed";
  readonly says: string;
}

/** The record the note was for is not there, or not as it was: Venviewer looks for an earlier press before it says so. */
function hasGone(error: unknown): error is ApiError {
  return error instanceof ApiError && (error.status === 404 || error.code === "MERGED" || error.code === "NOT_THEIRS_NOW");
}

function mergedInto(error: ApiError): string | null {
  const { body } = error;
  if (typeof body !== "object" || body === null || !("mergedIntoId" in body)) return null;
  return typeof body.mergedIntoId === "string" ? body.mergedIntoId : null;
}

/** What an earlier press came to, once this one has failed too. */
function earlierAfter(error: unknown, earlier: EarlierNotePress): EarlierNotePress {
  if (earlier === "differs") return earlier;
  if (answerUnknown(error) || !(error instanceof ApiError)) return "unanswered";
  if (error.code === "IDEMPOTENCY_KEY_REUSED") return "differs";
  return hasGone(error) ? null : earlier;
}

/** Why this press kept nothing, in words the person can act on, and no more than is known of an earlier one. */
function refusalSaid(error: ApiError, earlier: EarlierNotePress, subject: NoteSubject): string {
  if (error.code === "MERGED") return `${subject.name} was joined to another record a moment ago, so the note is not kept yet. Check who it is on now, then press Keep.`;
  if (error.code === "NOT_THEIRS_NOW") return `The ${subject.links.deal === undefined ? "enquiry" : "deal"} is not ${subject.name}’s any more, so the note is not kept yet. Check who it is on now, then press Keep.`;
  if (error.status === 404) return `${subject.name} is no longer there to write on, so the note is not kept. Choose who or what it is about, then press Keep.`;
  const so = earlier === null ? "the note is not kept" : "nobody can tell yet whether the note was kept";
  if (error.status === 401) return `Your sign-in has expired, so ${so}. Sign in again in another tab, then press Keep: what you wrote stays here.`;
  if (error.status === 403) return `Your account may not write on ${subject.name}, so ${so}. Choose something else, or ask a colleague.`;
  if (error.status === 429) return `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press Keep.`;
  if (error.status === 409) return `Somebody was changing the same record, so ${so}. Press Keep again.`;
  return `Venviewer could not take the note as it is, so ${so}. Check the words, then press Keep.`;
}

const tooLongSaid = (by: number): string => `${String(by)} character${by === 1 ? "" : "s"} more than one note holds`;

interface ChoiceProps {
  readonly name: string;
  readonly says: string | null;
  readonly onChoose: () => void;
}

/** One of those it could be on. A press takes it. */
function Choice({ name, says, onChoose }: ChoiceProps): ReactElement {
  return (
    <li>
      <button type="button" className="note-choice" onClick={onChoose}>
        <strong>{name}</strong>
        {says !== null && <small>{says}</small>}
      </button>
    </li>
  );
}

function foundSaid(about: NoteAbout): string {
  const count = about.found.length;
  if (count === 0) return "No match for that.";
  return `${count === 1 ? "One found." : `${String(count)} found.`}${about.more ? " More fit than are listed: type more of the name." : ""}`;
}

/** The search for whoever or whatever the words do not name. */
function NoteFinder({ venueId, label, onChoose }: {
  readonly venueId: string;
  readonly label: string;
  readonly onChoose: (subject: NoteSubject) => void;
}): ReactElement {
  const id = useId();
  const [text, setText] = useState("");
  const asked = text.trim();
  const read = useSettledRead(enoughToFind(asked) ? asked : null, (search, signal) => findNoteAbout(venueId, { search }, signal), SEARCH_SETTLE_MS);
  const found = read.value?.found ?? [];
  return (
    <div className="note-find">
      <label htmlFor={`${id}-search`}>{label}</label>
      <input id={`${id}-search`} type="search" autoComplete="off" spellCheck={false} maxLength={NOTE_SEARCH_MAX} value={text}
        aria-describedby={`${id}-said`}
        onChange={(event) => { setText(event.target.value); }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          // It is a search, never a press of the note.
          event.preventDefault();
          if (event.ctrlKey || event.metaKey) return;
          const [only, another] = found;
          if (only !== undefined && another === undefined) onChoose(only);
        }} />
      <p className="note-find__said" id={`${id}-said`} role="status">
        {read.status === "waiting" && <><ActivityIndicator size={16} /> Looking…</>}
        {read.value !== null && foundSaid(read.value)}
      </p>
      {read.status === "failed" && (
        <p role="alert">It could not be looked up just now.{" "}<button type="button" className="note-link" onClick={read.again}>Look again</button></p>
      )}
      {found.length > 0 && (
        <ul className="note-choices" aria-label="Found">
          {found.map((subject) => (
            <Choice key={`${subject.kind}:${subject.id}`} name={subject.name} says={subjectDetail(subject)} onChoose={() => { onChoose(subject); }} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The words name somebody else than the record that is open: whom, and that it can stay where it is. */
function NamedInstead({ instead, open, onChoose }: {
  readonly instead: Named;
  readonly open: NoteSubject;
  readonly onChoose: (subject: NoteSubject) => void;
}): ReactElement {
  const id = useId();
  const [first, another] = instead.found;
  const keepIt = <button type="button" className="note-link" onClick={() => { onChoose(open); }}>Keep it on {open.name}</button>;
  if (first !== undefined && another === undefined) {
    const detail = subjectDetail(first);
    return (
      <p className="note-about__instead">
        The words {instead.whole ? "name" : "could be about"} {first.name}{detail === null ? "" : `, ${detail}`}.{" "}
        <button type="button" className="note-link" onClick={() => { onChoose(first); }}>Put it on {first.name}</button>{" "}
        {keepIt}
      </p>
    );
  }
  return (
    <div className="note-about__instead">
      <p id={`${id}-named`}>{instead.whole ? `The words name somebody else than ${open.name}. Which one is it about?` : "The words could be about one of these."}</p>
      <ul className="note-choices" aria-labelledby={`${id}-named`}>
        {instead.found.map((one) => <Choice key={`${one.kind}:${one.id}`} name={one.name} says={subjectDetail(one)} onChoose={() => { onChoose(one); }} />)}
      </ul>
      {instead.more && <p className="note-hint">More fit than are listed here.</p>}
      <p>{keepIt}</p>
    </div>
  );
}

/** What this person kept in the last ten minutes, to be taken back where it was put wrongly. */
function KeptJustNow({ kept, taking, onEnd }: {
  readonly kept: readonly JustKept[];
  /** The one that is on its way back; null for none. */
  readonly taking: string | null;
  readonly onEnd: (end: TakeBackEnd) => void;
}): ReactElement {
  const id = useId();
  const take = async (one: JustKept): Promise<void> => {
    if (taking !== null) return;
    onEnd(await takeBack(one));
  };
  return (
    <section className="note-kept" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>You kept these just now</h3>
      <ul>
        {kept.map((one) => (
          <li key={one.note.id}>
            <p className="note-kept__on" id={`${id}-${one.note.id}`}>On {one.place}</p>
            <q>{one.note.words}</q>
            {one.untilMs === null && <p className="note-hint">It may have gone already: no answer came when it was taken back.</p>}
            <button type="button" className="note-quiet" aria-disabled={taking !== null} aria-busy={taking === one.note.id}
              aria-describedby={`${id}-${one.note.id}`} onClick={() => { void take(one); }}>
              {taking === one.note.id && <ActivityIndicator size={16} />}
              {taking === one.note.id ? "Taking it back…" : "Take it back"}
            </button>
          </li>
        ))}
      </ul>
      <p className="note-hint">A note can be taken back for {NOTE_TAKE_BACK_MINUTES} minutes. After that it stays.</p>
    </section>
  );
}

const SORTS: readonly { readonly sort: NoteSort; readonly label: string }[] = [
  { sort: "note", label: "No, a note" },
  { sort: "in", label: "They rang us" },
  { sort: "out", label: "We rang them" },
];

export interface NoteBoxProps {
  readonly venueId: string;
  /** The record that was open on the page when this was opened; null for none. */
  readonly open: NoteThing | null;
  /** Whether this person logs calls at the venue: a new enquiry can go to that box. */
  readonly logsCalls: boolean;
  readonly onClose: () => void;
  /** The words have gone to a call being logged, kept under this record. */
  readonly onNewEnquiry: (record: string) => void;
}

export function NoteBox({ venueId, open, logsCalls, onClose, onNewEnquiry }: NoteBoxProps): ReactElement {
  const id = useId();
  const person = useAuthStore((store) => store.user?.id ?? "");
  const addToast = useToastStore((store) => store.addToast);
  const [kept] = useDeskWords("note", venueId);
  // The note as it stands while nothing is written in it.
  const [blank, setBlank] = useState<NoteWords>(() => newNote(venueId, open));
  const note = kept ?? blank;
  const blankRef = useRef(blank);
  const wordsRef = useRef<HTMLTextAreaElement>(null);
  const aboutRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [said, setSaid] = useState("");
  const [changing, setChanging] = useState(false);
  const [letGo, setLetGo] = useState<NoteWords | null>(null);
  // Pressed while the names were still being looked up, with what was shown
  // then. A press is a thing of its own and is taken once.
  const [held, setHeld] = useState<{ readonly subject: NoteSubject | null } | null>(null);
  const takenPress = useRef<object | null>(null);
  const justKept = useJustKept(person, venueId);
  // The words of a note being taken back come to this field: until then nothing is written in it.
  const wayBack = useOnWayBack(person, venueId);

  const change = useCallback((to: (current: NoteWords) => NoteWords): void => {
    const next = to(recallWords(person, "note", venueId) ?? blankRef.current);
    const written = isNoteWritten(next) || next.earlier !== null || next.sending;
    if (!written) {
      blankRef.current = next;
      setBlank(next);
    }
    keepWords(person, "note", venueId, written ? next : null);
  }, [person, venueId]);
  const write = (to: (current: NoteWords) => NoteWords): void => {
    setOutcome(null);
    setSaid("");
    setHeld(null);
    setLetGo(null);
    change(to);
  };

  // An input method's composition owns Escape and Enter, as in Find.
  const composing = useRef(false);
  const dialogRef = useFocusTrap<HTMLDivElement>();
  useEscapeToClose(() => { if (!composing.current) onClose(); });
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    wordsRef.current?.focus();
    return () => { here.current = false; };
  }, []);
  // A note come back to that is still on nothing is on the record open now.
  useEffect(() => { change((current) => openedOn(current, open)); }, [change, open]);

  // The record that was open on the page comes first.
  const openThing = note.open;
  const opening = useSettledRead(
    openThing === null ? null : `${openThing.kind} ${openThing.id}`,
    async (_key, signal) => (openThing === null ? [] : lookAtOpen(venueId, openThing, signal)), 0,
  );
  const openAnswer = opening.value;
  useEffect(() => {
    if (openAnswer === null) return;
    change((current) => (current.open === null ? current : withOpened(current, openAnswer[0] ?? null)));
  }, [openAnswer, change]);

  // A note that waited was begun on another record than the one that is open now.
  const since = openedSince(note, open);
  const openNow = useSettledRead(
    since === null ? null : `${since.kind} ${since.id}`,
    async (_key, signal) => (since === null ? [] : lookAtOpen(venueId, since, signal)), 0,
  ).value?.[0] ?? null;

  // Then the names in the words, once the typing pauses.
  const toLookUp = wordsToLookUp(note);
  const reading = useSettledRead(toLookUp, (words, signal) => findNoteAbout(venueId, { words }, signal), WORDS_SETTLE_MS);
  useEffect(() => {
    const about = reading.value;
    if (toLookUp === null || about === null) return;
    change((current) => withAbout(current, toLookUp, about));
  }, [toLookUp, reading.value, change]);

  const subject = subjectOf(note);
  const lookingAtOpen = openThing !== null && opening.status !== "failed";
  const looking = lookingAtOpen || (openThing === null && toLookUp !== null && reading.status !== "failed");
  // The names in the words as they stand now were not answered for. A note that is on somebody by
  // earlier words alone is then on whoever those named, and one on the open record may be about another.
  const byOpen = note.on?.by === "open";
  const unread = reading.status === "failed" && (subject === null ? !looking : note.on === null || byOpen);
  const about = note.on === null && openThing === null ? note.read?.about ?? null : null;
  const instead = namedInstead(note);
  const stillOn = subject === null ? "" : byOpen ? `It is on ${subject.name}, whose record is open` : `It is still on ${subject.name}, by what you wrote before`;
  const sort = noteSort(note);
  const inTouch = subject === null ? null : inTouchSaid(subject, sort);
  const several = subject === null ? null : severalSaid(subject);
  const written = isNoteWritten(note);
  const tooLong = tooLongBy(note);
  const differs = note.earlier === "differs";
  const choices = subject === null ? [] : choicesOf(note).filter((choice) => instead === null || !instead.found.includes(choice.subject));
  // Also beside the record that is open and beside whoever could be meant: a caller nobody knows is on none of them.
  const newEnquiry = logsCalls && (note.on === null || byOpen) && note.read?.about.newEnquiry === true && note.read.words === note.words.trim();
  const shown: Outcome | null = outcome
    ?? (note.earlier === null || note.sending ? null : { tone: "failed", says: differs ? DIFFERS : LOST });

  const choose = (chosen: NoteSubject): void => {
    write((current) => withSubject(current, chosen));
    setChanging(false);
    (written ? keepRef : wordsRef).current?.focus();
  };

  const send = async (from: NoteWords, on: NoteSubject): Promise<void> => {
    const place = placeWords(on);
    keepWords(person, "note", venueId, { ...from, open: null, on: { subject: on, by: "sent" }, sending: true });
    setOutcome(null);
    setSaid("");
    setChanging(false);
    // The fields are switched off while it goes; the button is not, and says how it went.
    if (here.current) keepRef.current?.focus();
    try {
      const answer = await keepNote(venueId, noteRequest(from, on), from.key);
      noteKept(person, venueId, answer, on, noteSort(from));
      keepWords(person, "note", venueId, null);
      addToast(`Kept on ${place}. You can take it back for ${String(NOTE_TAKE_BACK_MINUTES)} minutes, from Write down.`, "success", { person });
      if (here.current) onClose();
    } catch (error) {
      const earlier = earlierAfter(error, from.earlier);
      const gone = hasGone(error);
      const nowIn = gone ? mergedInto(error) : null;
      amendWords(person, "note", venueId, (current) => ({
        ...current, sending: false, earlier,
        // Whoever it was for has gone: whoever holds their record now is looked up, or it is chosen again.
        ...(gone ? { on: null, read: null, open: nowIn === null ? null : { kind: "contact" as const, id: nowIn } }
          : earlier === null ? { on: from.on } : {}),
      }));
      if (!here.current) {
        addToast(earlier === null
          ? `The note on ${place} was not kept. Its words are in Write down.`
          : earlier === "unanswered"
            ? `No answer came for the note on ${place}, so nobody can tell yet whether it was kept. Open Write down and press Keep again. It is never kept twice.`
            : `The note on ${place} was sent before, in other words. What you wrote since is in Write down.`, "error", { person, stay: true });
        return;
      }
      // The note keeps these two, and the box says them from there.
      if (answerUnknown(error) || !(error instanceof ApiError) || error.code === "IDEMPOTENCY_KEY_REUSED") return;
      setOutcome({ tone: "failed", says: refusalSaid(error, earlier, on) });
    }
  };

  const lookFirst = (says: string, at = "button, input"): void => {
    setOutcome({ tone: "look", says });
    aboutRef.current?.querySelector<HTMLElement>(at)?.focus();
  };
  /** Sends it, unless the words name somebody whole who is not the open record: whoever writes says first which of them it is on. */
  const sendUnlessNamed = (on: NoteSubject): void => {
    if (instead?.whole === true) {
      lookFirst(`The words name somebody else than ${on.name}. Say which of them it is on, then press Keep.`, ".note-about__instead button");
    } else void send(note, on);
  };

  const press = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (note.sending || held !== null) return;
    setOutcome(null);
    if (!written || tooLong > 0) {
      setOutcome({ tone: "look", says: written ? `That is ${tooLongSaid(tooLong)}. Make it shorter, or keep it as two.` : "Write something down first." });
      wordsRef.current?.focus();
      return;
    }
    if (differs && subject !== null) void send(asAnotherNote(note), subject);
    else if (looking) setHeld({ subject });
    else if (subject === null) lookFirst(WHO_FIRST);
    else sendUnlessNamed(subject);
  };
  // The lookup landed after the press. The note goes only to whoever the
  // button named when it was pressed; anybody else has not been seen yet.
  useEffect(() => {
    if (held === null || held === takenPress.current || note.sending || looking) return;
    takenPress.current = held;
    setHeld(null);
    if (subject === null) lookFirst(WHO_FIRST);
    else if (unread) setOutcome({ tone: "look", says: `The names in it could not be looked up, so it is ${byOpen ? `on ${subject.name}, whose record is open` : `still on ${subject.name} by what you wrote before`}. Check that, then press Keep.` });
    else if (sameSubject(subject, held.subject)) {
      // Part of a name never stops a press that saw whom it could be. This press was made before that stood here.
      if (instead === null || instead.whole) sendUnlessNamed(subject);
      else setOutcome({ tone: "look", says: `The words could be about ${[...new Set(instead.found.map((one) => one.name))].join(", or ")}. If it is on ${subject.name}, press Keep.` });
    } else setOutcome({ tone: "look", says: `It is about ${subject.name}, as far as can be told. Check that, then press Keep.` });
  });

  const discard = (): void => {
    setLetGo(note);
    setOutcome(null);
    setSaid("");
    setHeld(null);
    setChanging(false);
    blankRef.current = newNote(venueId, open);
    setBlank(blankRef.current);
    keepWords(person, "note", venueId, null);
    wordsRef.current?.focus();
  };

  const toNewEnquiry = (): void => {
    const record = crypto.randomUUID();
    keepWords(person, "call", record, withSentence(newCall(venueId), note.words));
    keepWords(person, "note", venueId, null);
    onNewEnquiry(record);
  };

  const onWordsKey = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
    event.preventDefault();
    formRef.current?.requestSubmit();
  };

  // Only a press that begins and ends on what is behind the box puts it away.
  const pressedBehind = useRef(false);
  const releasedBehind = useRef(false);

  const detail = subject === null ? null : subjectDetail(subject);
  const others = instead === null ? [] : instead.found.map((one) => one.name);
  const aboutSaid = subject !== null ? `On ${subject.name}${detail === null ? "" : `, ${detail}`}.${others.length === 0 ? "" : ` The words ${instead?.whole === true ? "name" : "could be about"} ${others.join(", or ")}.`}`
    : about === null ? "" : about.found.length > 1 ? "More than one could be meant. Choose one."
      : about.found.length === 1 ? `${about.found[0]?.name ?? ""} could be meant. Choose, or find somebody else.` : "No match for a name in it.";
  const busy = note.sending || held !== null;

  return (
    <div
      className="note-backdrop"
      onPointerDown={(event) => { pressedBehind.current = event.target === event.currentTarget; }}
      onPointerUp={(event) => { releasedBehind.current = event.target === event.currentTarget; }}
      onClick={(event) => {
        const behind = pressedBehind.current && releasedBehind.current && event.target === event.currentTarget;
        pressedBehind.current = false;
        releasedBehind.current = false;
        if (behind) onClose();
      }}
    >
      <div ref={dialogRef} className="note-box" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} data-register="forest"
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { window.setTimeout(() => { composing.current = false; }, 0); }}>
        <div className="note-box__bar">
          <h2 id={`${id}-title`}>Write down</h2>
          <button type="button" className="note-box__close" onClick={onClose} aria-keyshortcuts="Escape"
            aria-label={written ? "Close, and keep what you wrote" : "Close"}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <form ref={formRef} className="note-box__form" onSubmit={press} noValidate>
          <div className="note-box__scroll">
            <fieldset className="note-box__all" disabled={note.sending}>
              <legend className="vv-sr-only">The note</legend>
              <div className="note-words">
                <label htmlFor={`${id}-words`}>A call or a note</label>
                <textarea id={`${id}-words`} ref={wordsRef} rows={3} value={note.words} readOnly={wayBack !== null} aria-describedby={`${id}-hint`}
                  aria-invalid={tooLong > 0 ? true : undefined} onKeyDown={onWordsKey}
                  onChange={(event) => { const { value } = event.target; write((current) => withWords(current, value, open)); }} />
                <p className={wayBack === null ? "note-hint" : "note-find__said"} id={`${id}-hint`}>
                  {tooLong > 0 ? `This is ${tooLongSaid(tooLong)}.`
                    : written ? "" : wayBack !== null ? <><ActivityIndicator size={16} /> A note is being taken back. Its words come here.</>
                      : "Write it as you would on a pad: who it was, and what there is to remember."}
                </p>
              </div>

              <div className="note-about" ref={aboutRef}>
                {subject !== null && (
                  <div className="note-about__on">
                    <p>
                      <span className="note-eyebrow">On</span>{" "}
                      <strong>{subject.name}</strong>{detail !== null && <span className="note-about__detail">{detail}</span>}
                    </p>
                    <button type="button" className="note-quiet" aria-expanded={changing} onClick={() => { setChanging((now) => !now); }}>Change</button>
                  </div>
                )}
                {several !== null && <p className="note-hint">{several}</p>}
                {openNow !== null && !changing && (
                  <p className="note-about__since">
                    {openNow.name} is open now, and this note was begun before.{" "}
                    <button type="button" className="note-link" onClick={() => { choose(openNow); }}>Put it on {openNow.name}</button>
                  </p>
                )}
                {subject !== null && instead !== null && (
                  <NamedInstead instead={instead} open={subject} onChoose={choose} />
                )}
                {subject !== null && changing && (
                  <>
                    {choices.length > 0 && (
                      <ul className="note-choices" aria-label="It could also be on">
                        {choices.map(({ subject: one, says }) => (
                          <Choice key={`${one.kind}:${one.id}:${String(one.others)}:${says ?? ""}`} name={one.name} says={says} onChoose={() => { choose(one); }} />
                        ))}
                      </ul>
                    )}
                    <NoteFinder venueId={venueId} label="Find who or what it is about" onChoose={choose} />
                  </>
                )}

                {subject === null && looking && (
                  <p className="note-about__looking"><ActivityIndicator size={16} /> {lookingAtOpen ? "Looking at the record that is open…" : "Looking up who it is about…"}</p>
                )}
                {openThing !== null && opening.status === "failed" && (
                  <p role="alert">
                    The record that is open here could not be looked up.{" "}
                    <button type="button" className="note-link" onClick={opening.again}>Look again</button>
                  </p>
                )}
                {unread && (
                  <p role="alert">
                    The names in it could not be looked up just now.{stillOn === "" ? "" : ` ${stillOn}.`}{" "}
                    <button type="button" className="note-link" onClick={() => { setOutcome(null); reading.again(); }}>Look again</button>
                  </p>
                )}
                {subject === null && about !== null && about.found.length > 0 && (
                  <>
                    <h3 id={`${id}-which`}>Which one is it about?</h3>
                    <ul className="note-choices" aria-labelledby={`${id}-which`}>
                      {about.found.map((one) => (
                        <Choice key={`${one.kind}:${one.id}`} name={one.name} says={subjectDetail(one)} onChoose={() => { choose(one); }} />
                      ))}
                    </ul>
                    {about.more && <p className="note-hint">More fit than are listed here.</p>}
                  </>
                )}
                {subject === null && about !== null && about.found.length === 0 && (
                  <p>{newEnquiry ? "No match for a name in it, and it reads like a new enquiry." : "No match yet for a name in it."}</p>
                )}
                {newEnquiry && (
                  <p className="note-about__new">
                    <button type="button" className="note-quiet" onClick={toNewEnquiry}>This is a new enquiry</button>
                    <span className="note-hint">Your words go with you to Log a call. Nothing is kept until you log it.</span>
                  </p>
                )}
                {(subject === null ? about !== null || opening.status === "failed" || unread : unread && !changing) && (
                  <NoteFinder venueId={venueId} label={about !== null && about.found.length > 0 ? "Or find somebody else" : "Find who or what it is about"} onChoose={choose} />
                )}
                {subject === null && !looking && about === null && !written && (
                  <p className="note-hint">Whoever you name in it is looked up as you write.</p>
                )}
                <p className="vv-sr-only" role="status">{aboutSaid}</p>
              </div>

              <fieldset className="note-sort" onKeyDown={(event) => {
                // Enter on one of these says nothing about keeping the note: a form would send itself.
                if (event.key === "Enter") event.preventDefault();
              }}>
                <legend>Was it a call?</legend>
                <div>
                  {SORTS.map((one) => (
                    <label key={one.sort}>
                      <input type="radio" name={`${id}-sort`} checked={sort === one.sort} onChange={() => { write((current) => ({ ...current, sort: one.sort })); }} />
                      <span>{one.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            </fieldset>

            {justKept.length > 0 && (
              <KeptJustNow kept={justKept} taking={wayBack} onEnd={(end) => {
                if (!here.current) {
                  addToast(end.away, end.taken ? "success" : "error", { person, stay: !end.taken });
                  return;
                }
                // Said at the foot of the box: the list it was pressed in may have gone with it.
                setOutcome(end.taken ? null : { tone: end.first ? "look" : "failed", says: end.says });
                setSaid(!end.taken ? "" : end.words ? `${end.says} Its words are here again, to go where they belong or to be discarded.` : end.says);
                // Another press can be made where this one was.
                if (!end.taken && !end.over) return;
                if (end.taken && end.words) {
                  // What was discarded before cannot be put over them.
                  setLetGo(null);
                  setChanging(true);
                }
                wordsRef.current?.focus();
              }} />
            )}
          </div>

          <div className="note-box__foot">
            <div role="alert">{shown !== null && <p className={shown.tone === "look" ? "note-look" : "note-problem"}>{shown.says}</p>}</div>
            <p className="note-look" role="status">{said}</p>
            {inTouch !== null && <p className="note-look">{inTouch}</p>}
            <div className="note-actions">
              <button ref={keepRef} type="submit" className="note-cta" aria-disabled={busy} aria-busy={busy}>
                {busy && <ActivityIndicator size={18} />}
                {note.sending ? "Keeping it…" : held !== null ? "Looking up who it is about…" : subject === null ? "Keep"
                  : `Keep ${differs ? "this as another note " : ""}on ${placeWords(subject)}`}
              </button>
              {written && !note.sending && <button type="button" className="note-quiet" onClick={discard}>Discard</button>}
              {letGo !== null && wayBack === null && (
                <button type="button" className="note-quiet" onClick={() => { keepWords(person, "note", venueId, letGo); setLetGo(null); wordsRef.current?.focus(); }}>Undo discard</button>
              )}
            </div>
            {letGo?.earlier === "unanswered" && <p className="note-hint">What you discarded may be on the record already: no answer came when it was sent.</p>}
            <p className="note-hint">Written down now, in your name. Only the venue’s team and Venviewer’s administrators read it, and nothing is sent.</p>
          </div>
        </form>
      </div>
    </div>
  );
}
