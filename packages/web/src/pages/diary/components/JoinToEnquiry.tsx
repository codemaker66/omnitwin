import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from "react";
import {
  JOIN_SEARCH_MAX,
  type Booking,
  type BookingReadiness,
  type BookingSeen,
  type CalendarBookingEntry,
  type JoinOption,
  type JoinOptions,
} from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { changedSinceSeen, updateBookingAsSeen } from "../../../api/diary.js";
import { openEnquiryEvent } from "../../../api/join-booking.js";
import { ActivityStatus } from "../../../components/shared/Activity.js";
import { leavesUnknown } from "../../../lib/may-have-landed.js";
import { BOARD_COPY } from "../board-copy.js";
import { useJoinOptions } from "../hooks/useJoinOptions.js";
import { JOIN_COPY as COPY, optionLine, twoDates } from "../lib/join-words.js";
import "./JoinToEnquiry.css";

// ---------------------------------------------------------------------------
// Whose a booking is, said by a person (T-1116). A hold drawn on the board has
// an event of its own, so nobody can say what is on record for it. One press
// opens the venue's open enquiries and accepted proposals, those of the same
// day first, and one more moves the booking to that one's event, through the
// same change as every other edit, with what was seen of it. It says what it
// did, and Undo puts it back by the same way.
//
// Nothing is joined by itself, or because a name is the same. Where the dates
// differ, both are said before the press.
// ---------------------------------------------------------------------------

export interface JoinToEnquiryProps {
  readonly booking: CalendarBookingEntry;
  /** Nobody can say what is on record, because no proposal is joined to it. */
  readonly offered: boolean;
  /** The enquiry it is joined to already, which has no proposal yet. */
  readonly enquiry: BookingReadiness["enquiry"];
  /** The booking as the Diary gave it back: the drawer and the board take it. */
  readonly onStands: (now: Booking) => void;
  /** What nobody could say, or was refused, once the drawer has gone. */
  readonly onSaidAfterClosing: (message: string) => void;
}

/** A join that was made, and the event the booking had before it. */
interface Joined {
  readonly option: JoinOption;
  readonly now: Booking;
  readonly before: string | null;
}

/** One press, sent again under the same id until the Diary says what became of it. */
interface Press {
  readonly option: JoinOption;
  /** The join it takes back; null for a join. */
  readonly undoes: Joined | null;
  readonly before: string | null;
  readonly seen: BookingSeen;
  readonly commandId: string;
}

type Step =
  | { readonly at: "closed" | "choosing" }
  | { readonly at: "sending" | "unheard"; readonly press: Press }
  | { readonly at: "joined"; readonly joined: Joined };

function standing({ state, spaceId, eventId, startsAt, endsAt }: Pick<Booking, "state" | "spaceId" | "eventId" | "startsAt" | "endsAt">): BookingSeen {
  return { state, spaceId, eventId, startsAt, endsAt };
}

/** Where a press takes the booking. An enquiry with no event is opened as one first; asked again, it is the same one. */
async function eventOfPress({ option, undoes }: Press): Promise<string | null> {
  if (undoes !== null) return undoes.before;
  return option.eventId ?? (await openEnquiryEvent(option.id)).eventId;
}

export function JoinToEnquiry({ booking, offered, enquiry, onStands, onSaidAfterClosing }: JoinToEnquiryProps): ReactElement | null {
  const [step, setStep] = useState<Step>({ at: "closed" });
  /** What became of the last press, where the step does not say it. */
  const [said, setSaid] = useState<{ readonly words: string; readonly refused: boolean } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const pressRef = useRef<HTMLButtonElement>(null);
  const goneRef = useRef(false);
  const leftRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    leftRef.current = () => { if (step.at === "unheard") onSaidAfterClosing(BOARD_COPY.drawer.unheard.left(booking.title)); };
  });
  useEffect(() => {
    goneRef.current = false;
    return () => { goneRef.current = true; leftRef.current(); };
  }, []);
  // The button that was pressed goes with its step: whoever pressed it stays here, and hears what came of it.
  const movedRef = useRef(false);
  useEffect(() => {
    if (!movedRef.current) return;
    movedRef.current = false;
    (step.at === "closed" ? pressRef.current ?? boxRef.current : boxRef.current)?.focus();
  }, [step]);
  const go = (next: Step, words: string | null = null, refused = false): void => {
    movedRef.current = true;
    setStep(next);
    setSaid(words === null ? null : { words, refused });
  };

  async function send(press: Press, askedAgain: boolean): Promise<void> {
    const { undoes } = press;
    const backTo: Step = undoes === null ? { at: "choosing" } : { at: "joined", joined: undoes };
    const not = undoes === null ? COPY.notJoined : COPY.notUndone;
    go({ at: "sending", press });
    let eventId: string | null = null;
    try {
      eventId = await eventOfPress(press);
      const now = await updateBookingAsSeen(booking.id, { eventId, seen: press.seen }, undefined, press.commandId);
      if (goneRef.current) return;
      onStands(now);
      // A press sent again is answered with the booking as it stands by then.
      if (now.eventId !== eventId || now.status !== "active") go({ at: "closed" }, `${not} ${COPY.changedSince}`, true);
      else if (undoes === null) go({ at: "joined", joined: { option: press.option, now, before: press.before } });
      else go({ at: "closed" }, COPY.undone);
    } catch (failure) {
      if (leavesUnknown(failure, askedAgain)) {
        if (goneRef.current) onSaidAfterClosing(BOARD_COPY.drawer.unheard.left(booking.title));
        else go({ at: "unheard", press });
        return;
      }
      const since = await changedSinceSeen(failure, booking.id, press.seen, { eventId }).catch(() => null);
      const why = since !== null ? COPY.changedSince : failure instanceof ApiError ? failure.message : "";
      if (goneRef.current) {
        onSaidAfterClosing(BOARD_COPY.drawer.unheard.refusedAfter(booking.title, why));
        return;
      }
      if (since !== null) onStands(since.booking);
      go(since === null ? backTo : { at: "closed" }, `${not} ${why}`.trim(), true);
    }
  }

  const join = (option: JoinOption): void => {
    void send({ option, undoes: null, before: booking.eventId, seen: standing(booking), commandId: crypto.randomUUID() }, false);
  };
  const undo = (joined: Joined): void => {
    void send({ option: joined.option, undoes: joined, before: joined.before, seen: standing(joined.now), commandId: crypto.randomUUID() }, false);
  };

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    // The list steps back before the drawer does, and a press on its way keeps both.
    if (event.key !== "Escape" || (step.at !== "choosing" && step.at !== "sending")) return;
    event.preventDefault();
    event.stopPropagation();
    if (step.at === "choosing") go({ at: "closed" });
  }

  if (!offered && step.at === "closed" && said === null) return null;
  const waits = offered && enquiry !== undefined ? <p className="diary-confirm-line">{COPY.waits(enquiry.name)}</p> : null;
  return (
    <div ref={boxRef} className="diary-join" role="group" aria-label={COPY.question} tabIndex={-1} onKeyDown={onKeyDown}>
      {/* Both stay mounted, so that what became of a press is read out. */}
      <p className="diary-drawer-error" role="alert">
        {step.at === "unheard" ? step.press.undoes === null ? COPY.unheardJoin : COPY.unheardUndo : said?.refused === true ? said.words : null}
      </p>
      <p className="diary-confirm-line" role="status">
        {step.at === "joined" ? COPY.joined(step.joined.option) : said?.refused === false ? said.words : null}
      </p>
      {step.at === "closed" ? <>
        {waits}
        {/* One made from an enquiry is that enquiry's already. */}
        {offered && enquiry?.own !== true ? (
          <button ref={pressRef} type="button" className="diary-button" onClick={() => { go({ at: "choosing" }); }}>
            {enquiry === undefined ? COPY.press : COPY.pressAnother}
          </button>
        ) : null}
      </> : null}
      {step.at === "choosing" ? <Choose bookingId={booking.id} onChoose={join} onLeave={() => { go({ at: "closed" }); }} /> : null}
      {step.at === "sending" ? <ActivityStatus>{step.press.undoes === null ? COPY.joining(step.press.option) : COPY.undoing}</ActivityStatus> : null}
      {step.at === "unheard" ? (
        <button type="button" className="diary-button" onClick={() => { void send(step.press, true); }}>{COPY.ask}</button>
      ) : null}
      {step.at === "joined" ? <>
        {waits}
        <button type="button" className="diary-button" onClick={() => { undo(step.joined); }}>{COPY.undo}</button>
      </> : null}
    </div>
  );
}

/** The list of the same day, and the search over the others. */
function Choose({ bookingId, onChoose, onLeave }: {
  readonly bookingId: string;
  readonly onChoose: (option: JoinOption) => void;
  readonly onLeave: () => void;
}): ReactElement {
  const ids = useId();
  const [search, setSearch] = useState("");
  const day = useJoinOptions(bookingId, null);
  const others = useJoinOptions(bookingId, search);
  const result = others.found;
  return (
    <>
      <h4 className="diary-join-question">{COPY.question}</h4>
      <p className="diary-confirm-line">{COPY.consequence}</p>
      {day.state === "failed" ? <Unread readAgain={day.readAgain} /> : day.found === null ? <ActivityStatus>{COPY.reading}</ActivityStatus>
        : day.found.answer.options.length === 0 ? <p className="diary-confirm-line" role="status">{COPY.noneThatDay(day.found.answer)}</p>
          : <Options label={COPY.sameDay(day.found.answer)} answer={day.found.answer} onChoose={onChoose}
              listDay={day.found.answer.from === day.found.answer.to ? day.found.answer.from : null} />}
      <div className="diary-field diary-join-search">
        <label htmlFor={`${ids}-search`}>{COPY.search}</label>
        <input id={`${ids}-search`} type="search" autoComplete="off" maxLength={JOIN_SEARCH_MAX} value={search} aria-describedby={`${ids}-hint`}
          onChange={(event) => { setSearch(event.target.value); }} />
        <span id={`${ids}-hint`}>{COPY.searchHint}</span>
      </div>
      {others.state === "reading" ? <ActivityStatus>{COPY.searching}</ActivityStatus> : null}
      {others.state === "failed" ? <Unread readAgain={others.readAgain} /> : null}
      <p className="diary-confirm-line" role="status">
        {others.state !== "read" || result === null ? null
          : result.answer.options.length === 0 ? COPY.noneFound(result.search ?? "") : COPY.found(result.answer.options.length)}
      </p>
      {others.state === "read" && result !== null && result.answer.options.length > 0
        ? <Options label={COPY.foundFor(result.search ?? "")} answer={result.answer} onChoose={onChoose} /> : null}
      <button type="button" className="diary-button" onClick={onLeave}>{COPY.leave}</button>
    </>
  );
}

function Unread({ readAgain }: { readonly readAgain: () => void }): ReactElement {
  return (
    <div className="diary-unheard">
      <p className="diary-drawer-error" role="alert">{COPY.unread}</p>
      <button type="button" className="diary-button" onClick={readAgain}>{COPY.readAgain}</button>
    </div>
  );
}

function Options({ label, answer, onChoose, listDay = null }: {
  readonly label: string;
  readonly answer: JoinOptions;
  readonly onChoose: (option: JoinOption) => void;
  /** The one day that the label says all of these are for. */
  readonly listDay?: string | null;
}): ReactElement {
  const id = useId();
  return (
    <>
      <p id={id} className="diary-join-label">{label}</p>
      <ul className="diary-join-list" aria-labelledby={id}>
        {answer.options.map((option) => {
          const differ = twoDates(option, answer);
          return (
            <li key={`${option.kind} ${option.id}`}>
              <button type="button" className="diary-join-option" onClick={() => { onChoose(option); }}>
                <span className="diary-join-name">{option.name ?? "No name given"}</span>
                <span>{optionLine(option, listDay)}</span>
                {differ === null ? null : <span className="diary-join-dates">{differ}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {answer.more ? <p className="diary-confirm-line">{COPY.more}</p> : null}
    </>
  );
}
